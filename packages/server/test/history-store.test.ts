import { home, work } from "@todos/domain/List.ts"
// One set of expectations for history storage, run against both stores: the
// memory one tests use, and the D1 one the Worker uses (over a local D1 binding
// with the real migrations applied). If they ever disagree, this says so.
import { D1 } from "@alchemy.run/cloudflare"
import { assert, describe, it } from "@effect/vitest"
import { RuntimeContext } from "alchemy/RuntimeContext"
import { DateTime, Effect, Layer } from "effect"
import { readdirSync, readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { Miniflare } from "miniflare"
import { HistoryStore, HistoryStoreMemory } from "@todos/domain/HistoryStore.ts"
import type { HistoryEntry } from "@todos/domain/HistoryStore.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { historyStoreOver } from "../src/history-d1.ts"
import { sam } from "@todos/domain/testing.ts"

// The stack owns the database, so its migrations sit next to alchemy.run.ts.
const migrations = new URL("../../../migrations/", import.meta.url)

// Let SQLite parse statement boundaries, including comments and multiline DDL.
const migrationStatements = () => {
  const parser = new DatabaseSync(":memory:")
  const statements: Array<string> = []

  try {
    for (const file of readdirSync(migrations)
      .filter((name) => name.endsWith(".sql"))
      .sort()) {
      let sql = readFileSync(new URL(file, migrations), "utf8").trim()

      while (sql) {
        const statement = parser.prepare(sql)
        statement.run()
        statements.push(statement.sourceSQL)
        sql = sql.slice(statement.sourceSQL.length).trim()
      }
    }

    return statements
  } finally {
    parser.close()
  }
}

// Run the same prepared statements and batches against disposable local D1.
const localHistory = Effect.gen(function* () {
  const worker = yield* Effect.acquireRelease(
    Effect.sync(
      () =>
        new Miniflare({
          cf: false,
          telemetry: { enabled: false },
          workers: [
            {
              config: {
                name: "history",
                compatibilityDate: "2026-12-08",
                manifest: {
                  mainModule: "history.mjs",
                  modules: { "history.mjs": { type: "esm", contents: "export default {}" } }
                },
                env: { HISTORY: { type: "d1", id: "history" } }
              }
            }
          ]
        })
    ),
    (worker) => Effect.promise(() => worker.dispose())
  )

  const db = yield* Effect.promise(() => worker.getD1Database("HISTORY"))
  yield* Effect.promise(() => db.batch(migrationStatements().map((sql) => db.prepare(sql))))
  const raw = Effect.succeed(db)

  return historyStoreOver({
    raw,
    prepare: (sql) => new D1.PreparedStatement(sql, [], raw),
    exec: (sql) => Effect.promise(() => db.exec(sql)),
    batch: (statements) =>
      Effect.promise(() => db.batch(statements.map((statement) => statement._build(db))))
  })
})

const stores = {
  memory: HistoryStoreMemory,
  d1: Layer.effect(HistoryStore, localHistory)
}

const entry = (id: string, change: HistoryEntry["change"], at: number): HistoryEntry => ({
  id,
  todoId: TodoId.make("milk"),
  change,
  title: "buy milk",
  by: sam,
  at: DateTime.makeUnsafe(at)
})

// The first page, as the old "most recent" read.
const newest = (history: HistoryStore["Service"], take: number) =>
  Effect.map(history.page({ after: undefined, take }), (page) => page.entries)

for (const [name, store] of Object.entries(stores)) {
  const run = <A>(
    body: (history: HistoryStore["Service"]) => Effect.Effect<A, never, RuntimeContext>
  ) =>
    Effect.gen(function* () {
      return yield* body(yield* HistoryStore)
    }).pipe(Effect.provide([store, RuntimeContext.phantom]))

  describe(`history in ${name}`, () => {
    it.effect(
      "the same move event has one row per list and list cursors cannot cross partitions",
      () =>
        run((history) =>
          Effect.gen(function* () {
            const one = entry("move:2", "moved out", 2000)
            const other = { ...one, change: "moved in" as const }
            yield* history.save([entry("add:1", "added", 1000), one], home)
            yield* history.save([other, entry("later:3", "ticked off", 3000)], work)
            yield* history.save([one], home)
            yield* history.save([other], work)
            const a = yield* history.page({ after: undefined, take: 1 }, home)
            const b = yield* history.page({ after: undefined, take: 10 }, work)
            assert.deepStrictEqual(
              a.entries.map((row) => row.change),
              ["moved out"]
            )
            assert.deepStrictEqual(
              b.entries.map((row) => row.change),
              ["ticked off", "moved in"]
            )
            assert.deepStrictEqual(yield* history.page({ after: a.cursor!, take: 10 }, work), {
              entries: [],
              cursor: null
            })
            assert.deepStrictEqual(
              (yield* history.page({ after: a.cursor!, take: 10 }, home)).entries.map(
                (row) => row.change
              ),
              ["added"]
            )
          })
        )
    )

    it.effect("saving the same change twice keeps one", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([entry("milk:1", "added", 1000)])
          yield* history.save([entry("milk:1", "added", 1000), entry("milk:2", "ticked off", 2000)])
          assert.deepStrictEqual(
            (yield* newest(history, 10)).map((each) => each.id),
            ["milk:2", "milk:1"]
          )
        })
      )
    )

    it.effect("newest first by time, not by when it was saved", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([entry("milk:2", "ticked off", 2000)])
          yield* history.save([entry("milk:1", "added", 1000), entry("milk:3", "unticked", 3000)])
          assert.deepStrictEqual(
            (yield* newest(history, 10)).map((each) => each.id),
            ["milk:3", "milk:2", "milk:1"]
          )
        })
      )
    )

    it.effect("at the same moment, the one saved last comes first", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([entry("milk:1", "added", 1000), entry("milk:2", "ticked off", 1000)])
          assert.deepStrictEqual(
            (yield* newest(history, 10)).map((each) => each.id),
            ["milk:2", "milk:1"]
          )
        })
      )
    )

    it.effect("gives back at most the limit, and what it saved", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([])
          yield* history.save([1, 2, 3].map((seq) => entry(`milk:${seq}`, "added", seq * 1000)))
          const recent = yield* newest(history, 2)
          assert.deepStrictEqual(recent, [
            entry("milk:3", "added", 3000),
            entry("milk:2", "added", 2000)
          ])
        })
      )
    )

    it.effect("pages run on from where the last one ended, and the last has no cursor", () =>
      run((history) =>
        Effect.gen(function* () {
          // Two at the same moment, so a page boundary falls between them.
          yield* history.save(
            [1, 2, 2, 3, 4].map((at, i) => entry(`milk:${i + 1}`, "added", at * 1000))
          )
          const first = yield* history.page({ after: undefined, take: 2 })
          assert.deepStrictEqual(
            first.entries.map((each) => each.id),
            ["milk:5", "milk:4"]
          )
          assert.isNotNull(first.cursor)
          const second = yield* history.page({ after: first.cursor ?? undefined, take: 2 })
          assert.deepStrictEqual(
            second.entries.map((each) => each.id),
            ["milk:3", "milk:2"]
          )
          const last = yield* history.page({ after: second.cursor ?? undefined, take: 2 })
          assert.deepStrictEqual(last, { entries: [entry("milk:1", "added", 1000)], cursor: null })
        })
      )
    )

    it.effect("a change saved while you page doesn't move the next page", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([1, 2, 3].map((seq) => entry(`milk:${seq}`, "added", seq * 1000)))
          const first = yield* history.page({ after: undefined, take: 1 })
          // Newer than everything: it belongs before the first page, not in the next.
          yield* history.save([entry("milk:4", "added", 4000)])
          const next = yield* history.page({ after: first.cursor ?? undefined, take: 1 })
          assert.deepStrictEqual(
            next.entries.map((each) => each.id),
            ["milk:2"]
          )
        })
      )
    )

    it.effect("a page that fits exactly says there's no more", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([1, 2].map((seq) => entry(`milk:${seq}`, "added", seq * 1000)))
          assert.isNull((yield* history.page({ after: undefined, take: 2 })).cursor)
        })
      )
    )

    it.effect("a cursor that isn't one of ours gets an empty page", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([entry("milk:1", "added", 1000)])
          assert.deepStrictEqual(yield* history.page({ after: "nonsense", take: 5 }), {
            entries: [],
            cursor: null
          })
        })
      )
    )
  })
}
