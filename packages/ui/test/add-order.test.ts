import { Console, Effect, Schema } from "effect"
import { assert, it } from "@effect/vitest"
import { Story } from "effect/ui/testing"
import type { Component } from "effect/ui"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { TodosUi } from "../src/data.ts"
import { AppRoute, TodoLogic, TodoMessage } from "../src/logic.ts"
import { sam } from "./in-memory.ts"

const ids = { first: TodoId.make("first"), second: TodoId.make("second") }
const addArgs = Schema.decodeUnknownSync(Schema.Struct({ input: Schema.Struct({ id: TodoId }) }))
const props = { route: AppRoute.Todos(), me: sam }

type Model = Component.Model<typeof TodoLogic>

const commandId = (id: string) => "command:" + id

// This oracle describes isolation, rather than reimplementing update.
const isolated = ({ before, after, message }: Story.Transition<Model, typeof TodoMessage.Type>) => {
  if (message._tag !== "ChangedDraft" && message._tag !== "RequestedAdd") {
    assert.deepStrictEqual(
      after.form,
      before.form,
      "only editing or a fresh submit may change the draft"
    )
  }

  if (
    message._tag === "SucceededAdd" ||
    message._tag === "FailedAdd" ||
    message._tag === "RequestedRetryAdd"
  ) {
    assert.deepStrictEqual(
      after.adds.filter((a) => a.input.id !== message.id),
      before.adds.filter((a) => a.input.id !== message.id),
      "another intent must survive this result"
    )
    assert.deepStrictEqual(after.error, before.error, "Add cannot erase another action's problem")

    if (message._tag === "FailedAdd") {
      const prior = before.adds.find((a) => a.input.id === message.id)
      const retained = after.adds.find((a) => a.input.id === message.id)
      assert.isDefined(prior)
      assert.isDefined(retained)
      assert.deepStrictEqual(retained.input, prior.input)
      assert.deepStrictEqual(retained.state, message.failure)
    }
  }
}

it.live("explores overlapping production Adds and preserves drafts and unresolved identities", () =>
  Effect.gen(function* () {
    const result = Story.explore(TodoLogic, props, {
      messages: (model) => {
        const messages = ["first", "second", "edited draft"].map((value) =>
          TodoMessage.ChangedDraft({ value })
        )

        const title = model.form.values.title
        const id = title === "first" || title === "second" ? ids[title] : undefined

        // Each input has distinct arguments, so either run can settle first.
        return [
          ...messages,
          ...(id === undefined ? [] : [TodoMessage.RequestedAdd({ id })]),
          ...model.adds.map((add) => TodoMessage.RequestedRetryAdd({ id: add.input.id }))
        ]
      },
      commands: [
        [
          TodosUi.AddTodo,
          {
            success: ({ input, commandId: retry }) => [
              {
                commandId: retry ?? commandId(input.id),
                reply: undefined,
                receipt: { stream: "Todo/" + input.id, version: 1 },
                commits: []
              }
            ],
            error: ({ input, commandId: retry }) => [
              { _tag: "Unknown" as const, commandId: retry ?? commandId(input.id) }
            ]
          }
        ]
      ],
      transition: isolated,
      invariant: (story) => {
        const ids = story.model.adds.map((a) => a.input.id)
        assert.strictEqual(new Set(ids).size, ids.length)

        for (const add of story.model.adds) {
          const pending = story.pending.filter(
            (p) => addArgs(p.command.args).input.id === add.input.id
          )

          assert.strictEqual(pending.length, add.state._tag === "Sending" ? 1 : 0)

          if (add.state._tag === "Sending") {
            assert.deepStrictEqual(
              pending[0]?.command.args,
              add.state.commandId === null
                ? { input: add.input }
                : { input: add.input, commandId: add.state.commandId }
            )
          }

          if (add.state._tag === "Unknown") {
            assert.strictEqual(add.state.commandId, commandId(add.input.id))
          }
        }

        return true
      },
      depth: 9,
      states: 10_000
    })

    yield* Console.log("Add exploration", { depth: 9, budget: 10_000, ...result })
    assert.isFalse(result.closed)
  })
)
