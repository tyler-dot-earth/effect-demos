import { assert, it } from "@effect/vitest"
import { Data, Effect } from "effect"
import { Command, Component } from "effect/ui"
import { Story } from "effect/ui/testing"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { TodoNotFound } from "@todos/domain/TodoNotFound.rejection.ts"
import { TodoIdTaken } from "@todos/domain/AddTodo.command.ts"
import { TodosUi } from "../src/data.ts"
import { AppRoute, TodoEvent, TodoLogic, TodoMessage } from "../src/logic.ts"
import { sam } from "./in-memory.ts"

const a = TodoId.make("first")
const b = TodoId.make("second")
const failure = Data.taggedEnum<typeof TodosUi.AddTodo.error.Type>()
const first = { input: { id: a, title: "first" } }
const second = { input: { id: b, title: "second" } }

const target = (args: typeof first) =>
  TodosUi.AddTodo.make(args).pipe(
    Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop })
  )

const success = {
  commandId: "first-command",
  reply: undefined,
  receipt: { stream: "Todo/first", version: 1 },
  commits: []
}

it.effect(
  "retains the exact uncertain add, suppresses retry in flight, and keeps edited drafts",
  () =>
    Effect.gen(function* () {
      const s = yield* Story.make(TodoLogic, { route: AppRoute.Todos(), me: sam })
      s.keepPending("todos")
        .send(TodoMessage.ChangedDraft({ value: " first " }))
        .send(TodoMessage.RequestedAdd({ id: a }))
        .fail(TodosUi.AddTodo, failure.Unknown({ commandId: "first-command" }))
      s.send(TodoMessage.SucceededWrite({})).send(
        TodoMessage.FailedWrite({ problem: new TodoNotFound() })
      )
      assert.deepStrictEqual(s.model.adds[0]?.input, first.input)
      s.send(TodoMessage.ChangedDraft({ value: "new draft" }))
        .send(TodoMessage.RequestedRetryAdd({ id: a }))
        .keepPending(TodosUi.AddTodo)
        .send(TodoMessage.RequestedRetryAdd({ id: a }))
        .expectExact(TodosUi.AddTodo)
      assert.deepStrictEqual(s.pending[0]?.command.args, { ...first, commandId: "first-command" })
      s.resolve(TodosUi.AddTodo, success).emitted(TodoEvent.Added(first.input))
      assert.deepStrictEqual(s.model.adds, [])
      assert.deepStrictEqual(s.model.error, new TodoNotFound())
      assert.strictEqual(s.model.form.values.title, "new draft")
    })
)

it.effect("a later failure survives the earlier success", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(TodoLogic, { route: AppRoute.Todos(), me: sam })
    s.keepPending("todos")
      .send(TodoMessage.ChangedDraft({ value: "first" }))
      .send(TodoMessage.RequestedAdd({ id: a }))
      .keepPending(TodosUi.AddTodo)
      .send(TodoMessage.ChangedDraft({ value: "second" }))
      .send(TodoMessage.RequestedAdd({ id: b }))
      .fail(
        target(second),
        failure.Rejected({ commandId: "second-command", rejection: new TodoIdTaken() })
      )
      .resolve(TodosUi.AddTodo, success)
      .emitted(TodoEvent.Added(first.input))
    assert.strictEqual(s.model.adds.length, 1)
    assert.strictEqual(s.model.adds[0]?.input.id, b)
    assert.strictEqual(s.model.adds[0]?.state._tag, "Rejected")
  })
)

it("keeps the second pending Add when the first succeeds: the shortest counterexample", () => {
  const s = Story.start(TodoLogic, { route: AppRoute.Todos(), me: sam })
  s.keepPending("todos")
    .send(TodoMessage.ChangedDraft({ value: "first" }))
    .send(TodoMessage.RequestedAdd({ id: a }))
    .keepPending(TodosUi.AddTodo)
    .send(TodoMessage.ChangedDraft({ value: "second" }))
    .send(TodoMessage.RequestedAdd({ id: b }))
    .resolve(TodosUi.AddTodo, success)
    .emitted(TodoEvent.Added(first.input))
  assert.deepStrictEqual(s.model.adds, [
    { input: second.input, state: { _tag: "Sending", commandId: null } }
  ])
  assert.strictEqual(s.pending.length, 1)
})
