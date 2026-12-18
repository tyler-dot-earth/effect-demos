import { home, NotListMember } from "@todos/domain/List.ts"
import { guest } from "@todos/domain/Actor.ts"
// The UI, tested with no browser.
import { assert, describe, it } from "@effect/vitest"
import { Data, Effect } from "effect"
import { Component, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, Story, TestHost } from "effect/ui/testing"
import { TodoIdTaken } from "@todos/domain/AddTodo.command.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { TodosUi } from "../src/data.ts"
import { AddForm, AppRoute, TodoLogic, TodoMessage, TodoEvent, pageOf } from "../src/logic.ts"
import { WebTodos } from "../src/web.ts"
import { propsAs, sam, UiInMemory } from "./in-memory.ts"

const id = TodoId.make("milk")
const AddFailure = Data.taggedEnum<typeof TodosUi.AddTodo.error.Type>()

describe("shared UI logic", () => {
  // A Story drives `update` alone: Commands are data the test inspects.
  // `keepPending` says the todo list is still loading, on purpose.
  it.effect("adds the trimmed draft, and says so if the domain refuses", () =>
    Effect.gen(function* () {
      const story = yield* Story.make(TodoLogic, { route: AppRoute.Todos(), me: sam })
      story
        .keepPending("todos")
        .send(TodoMessage.ChangedDraft({ value: "  buy milk " }))
        .send(TodoMessage.RequestedAdd({ id }))
        .expectExact(TodosUi.AddTodo)
      assert.deepStrictEqual(story.pending[0]?.command.args, { input: { id, title: "buy milk" } })
      assert.strictEqual(story.model.form.values.title, "")

      // The domain's own rejection, kept as data for the view to put in words.
      story.fail(
        TodosUi.AddTodo,
        AddFailure.Rejected({ commandId: "test", rejection: new TodoIdTaken() })
      )
      assert.deepStrictEqual(
        story.model.adds[0]?.state,
        AddFailure.Rejected({ commandId: "test", rejection: new TodoIdTaken() })
      )
    })
  )

  it.effect("sends nothing for a title the domain wouldn't take, and says why", () =>
    Effect.gen(function* () {
      const story = yield* Story.make(TodoLogic, { route: AppRoute.Todos(), me: sam })
      story.keepPending("todos").send(TodoMessage.RequestedAdd({ id }))
      assert.strictEqual(story.pending.length, 0)
      assert.deepStrictEqual(AddForm.validate(story.model.form).fields.title._tag, "Invalid")

      story.send(TodoMessage.ChangedDraft({ value: "   " })).send(TodoMessage.RequestedAdd({ id }))
      assert.strictEqual(story.pending.length, 0)

      story
        .send(TodoMessage.ChangedDraft({ value: "a".repeat(81) }))
        .send(TodoMessage.RequestedAdd({ id }))
      assert.strictEqual(story.pending.length, 0)
      const title = AddForm.validate(story.model.form).fields.title
      assert.deepStrictEqual(title._tag === "Invalid" && title.errors, ["keep it to 80 characters"])
    })
  )
})

describe("pages", () => {
  // Picking a page only asks the Router; the page changes when the Router says
  // it moved. A back button or a typed URL takes the same path.
  it.effect("picking a page asks the Router, and the route it reports is the page", () =>
    Effect.gen(function* () {
      const story = yield* Story.make(TodoLogic, { route: AppRoute.Todos(), me: sam })
      story
        .keepPending("todos")
        .send(TodoMessage.ChosePage({ page: "History" }))
        .expectExact(Router.PatchSearch)
        .resolve(Router.PatchSearch, "navigated")
      assert.strictEqual(pageOf(story.model.route), "Todos")

      story.send(
        TodoMessage.ChangedRoute({ route: AppRoute.Todos({ search: { tab: "history" } }) })
      )
      assert.strictEqual(pageOf(story.model.route), "History")
    })
  )
})

describe("web view", () => {
  const draft = HtmlLocator.role("textbox", { name: "New todo" })
  const checkbox = HtmlLocator.role("checkbox")

  // A Play runs the component for real, against the model in memory.
  it.effect("adds, ticks, and removes a todo", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        WebTodos.pipe(Component.provide(UiInMemory("web"))),
        propsAs(sam)
      )

      yield* play.expect(Locator.text("watching now: 1 web")).toExist()

      yield* play.type(draft, "buy milk")
      yield* play.submit(draft)
      yield* play.expect(checkbox).toHaveCount(1)

      yield* play.click(checkbox)
      yield* play.expect(checkbox).toBeChecked()

      yield* play.click(HtmlLocator.role("button", { name: "remove buy milk" }))
      yield* play.expect(checkbox).toHaveCount(0)

      yield* play.click(HtmlLocator.role("tab", { name: "history" }))
      yield* play.expect(Locator.text("sam removed buy milk")).toExist()
      yield* play.expect(Locator.text("sam added buy milk")).toExist()
      yield* play.expect(draft).toHaveCount(0)
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
  )
})

it.effect(
  "a denied new Add retains text and pending Home retries retain their exact original payload",
  () =>
    Effect.gen(function* () {
      const story = yield* Story.make(TodoLogic, { route: AppRoute.Todos(), me: guest })
      story
        .keepPending("todos")
        .send(TodoMessage.ChangedDraft({ value: "Home intent" }))
        .send(TodoMessage.RequestedAdd({ id }))
        .fail(TodosUi.AddTodo, AddFailure.Unknown({ commandId: "home-command" }))
        .send(TodoMessage.ChangedRoute({ route: AppRoute.Todos({ search: { list: "work" } }) }))
        .keepPending("todos")
        .send(TodoMessage.ChangedDraft({ value: "keep this draft" }))
        .send(TodoMessage.RequestedAdd({ id: TodoId.make("denied-new") }))
      assert.strictEqual(story.pending.length, 0)
      assert.strictEqual(story.model.form.values.title, "keep this draft")
      assert.instanceOf(story.model.error, NotListMember)
      assert.strictEqual(story.model.adds.length, 1)
      story.send(TodoMessage.RequestedRetryAdd({ id })).expectExact(TodosUi.AddTodo)
      assert.isDefined(story.pending[0])
      assert.deepStrictEqual(story.pending[0].command.args, {
        input: { id, title: "Home intent" },
        commandId: "home-command"
      })
      story.keepPending(TodosUi.AddTodo)
      assert.strictEqual(story.model.form.values.title, "keep this draft")
      story.send(TodoMessage.FailedWrite({ list: home, problem: new TodoIdTaken() }))
      assert.instanceOf(story.model.error, NotListMember)
      story
        .resolve(TodosUi.AddTodo, {
          commandId: "home-command",
          reply: undefined,
          receipt: { stream: "Todo/milk", version: 1 },
          commits: []
        })
        .emitted(TodoEvent.Added({ id, title: "Home intent" }))
      assert.strictEqual(story.model.form.values.title, "keep this draft")
      assert.instanceOf(story.model.error, NotListMember)
    })
)
