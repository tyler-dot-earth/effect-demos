import { assert, it } from "@effect/vitest"
import { beforeEach, afterEach, vi } from "vitest"
import { Effect } from "effect"
import { CommandIdReused } from "@alchemy.run/domain/Command"
import { TodoIdTaken } from "@todos/domain/AddTodo.command.ts"
import {
  clientIdentityExamples,
  formatBoundaryExamples,
  httpBoundaryExamples,
  runBoundaryExamples
} from "../src/boundary-lab.ts"

let requests = 0

beforeEach(() => {
  requests = 0

  for (const name of ["fetch", "WebSocket", "XMLHttpRequest"]) {
    function rejectNetwork() {
      requests++
      throw new Error("boundary lab attempted network via " + name)
    }

    vi.stubGlobal(name, rejectNetwork)
  }
})

afterEach(() => vi.unstubAllGlobals())

it.live("real generated HTTP schema, middleware and occupied-ID refusals append no event", () =>
  Effect.gen(function* () {
    const rows = yield* httpBoundaryExamples
    assert.deepStrictEqual(
      rows.map((row) => row.status),
      [400, 401, 200, 409]
    )
    assert.deepStrictEqual(
      rows.map((row) => row.commitsAfter - row.commitsBefore),
      [0, 0, 1, 0]
    )
    assert.deepStrictEqual(
      rows.map((row) => row.historyEntries),
      [0, 0, 1, 1]
    )
    assert.deepStrictEqual(
      rows.map((row) => row.todos),
      [0, 0, 1, 1]
    )
    assert.isDefined(rows[1])
    assert.isDefined(rows[2])
    assert.isDefined(rows[3])
    assert.deepStrictEqual(rows[1].body, { _tag: "Unauthorized" })
    assert.propertyVal(rows[2].body, "version", 1)
    assert.deepStrictEqual(rows[3].body, { _tag: "TodoIdTaken" })
    assert.strictEqual(requests, 0)
  })
)

it.live(
  "two real clients share retry receipts but retain intentional Adds and reject changed or occupied identities",
  () =>
    Effect.gen(function* () {
      const report = yield* clientIdentityExamples
      assert.isTrue(report.independentClients)
      const [same, distinct, changed, occupied] = report.rows
      assert.isDefined(same)
      assert.isDefined(distinct)
      assert.isDefined(changed)
      assert.isDefined(occupied)

      const receipts = same.outcomes.map((result) => {
        if (result._tag !== "Accepted") {
          return assert.fail("expected accepted retry")
        }

        return result.receipt
      })

      assert.lengthOf(receipts, 2)
      assert.isDefined(receipts[0])
      assert.deepStrictEqual(receipts[0], receipts[1])
      assert.strictEqual(receipts[0].version, 1)
      assert.strictEqual(same.evidence.commits, 1)
      assert.strictEqual(same.evidence.history.length, 1)

      const streams = distinct.outcomes.map((result) => {
        if (result._tag !== "Accepted") {
          return assert.fail("expected distinct accepted Add")
        }

        return result.receipt.stream
      })

      assert.sameMembers(streams, ["Todo/new-A", "Todo/new-B"])
      assert.strictEqual(distinct.evidence.commits, 3)
      assert.strictEqual(distinct.evidence.todos.length, 3)
      assert.isTrue(distinct.evidence.todos.every((row) => row.title === "same title"))
      assert.sameMembers(
        distinct.evidence.history.map((entry) => entry.todoId),
        ["same-intent", "new-A", "new-B"]
      )

      for (const row of report.rows) {
        for (const observer of row.observers) {
          assert.sameMembers(
            [...observer],
            row.evidence.todos.map((todo) => todo.id)
          )
        }
      }

      const failure = changed.outcomes[0]
      assert.isDefined(failure)

      if (failure._tag !== "Refused") {
        return assert.fail("expected changed-input refusal")
      }

      assert.instanceOf(failure.error, CommandIdReused)
      const taken = occupied.outcomes[0]
      assert.isDefined(taken)

      if (taken._tag !== "Refused") {
        return assert.fail("expected occupied-ID refusal")
      }

      assert.instanceOf(taken.error, TodoIdTaken)
      assert.strictEqual(changed.evidence.commits, 3)
      assert.strictEqual(occupied.evidence.commits, 3)
      assert.strictEqual(occupied.evidence.history.length, 3)
      assert.strictEqual(requests, 0)
    })
)

it.live(
  "the concise report derives receipts, commit changes and observer agreement from fresh disposable results",
  () =>
    Effect.gen(function* () {
      const report = yield* runBoundaryExamples
      const text = formatBoundaryExamples(report)
      assert.isAtMost(text.split("\n").length, 12)
      assert.include(text, "400 | commits +0")
      assert.include(text, "same receipt yes")
      assert.include(text, "CommandIdReused")
      assert.include(text, "TodoIdTaken")
      assert.include(text, "observers agree on 3")

      // Reordering independent results and observer IDs must not alter the report.
      const reordered = {
        ...report,
        identity: {
          ...report.identity,
          rows: report.identity.rows.map((row) => ({
            ...row,
            outcomes: [...row.outcomes].reverse(),
            observers: row.observers.map((ids) => [...ids].reverse())
          }))
        }
      }

      assert.strictEqual(formatBoundaryExamples(reordered), text)
      const fresh = yield* httpBoundaryExamples
      assert.isDefined(fresh[0])
      assert.isDefined(fresh[2])
      assert.strictEqual(fresh[0].commitsBefore, 0)
      assert.strictEqual(fresh[2].commitsAfter, 1)
      assert.strictEqual(requests, 0)
    })
)
