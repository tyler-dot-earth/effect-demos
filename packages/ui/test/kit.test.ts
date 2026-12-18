import { TodoId } from "@todos/domain/Todo.id.ts"
import { TodoIdTaken } from "@todos/domain/AddTodo.command.ts"
import { Unauthorized } from "@todos/domain/Session.middleware.ts"
import { TodosUi } from "../src/data.ts"
import { fakeServer, showing, milk, bread } from "../src/fake-server.ts"
import { assert, it } from "@effect/vitest"
import { Deferred, Effect, Layer } from "effect"
import { Component, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, Story, TestHost } from "effect/ui/testing"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { AppRoute, TodoEvent, TodoLogic, TodoMessage } from "../src/logic.ts"
import { WebTodos, WebTodosShell, WebTodosView } from "../src/web.ts"
import { propsAs, sam, UiInMemory } from "./in-memory.ts"

const draft = HtmlLocator.role("textbox", { name: "New todo" })
const toast = HtmlLocator.role("dialog", { name: "added buy milk" })

it.effect("announces a confirmed Add only after its successful reply", () =>
  Effect.gen(function* () {
    const committed = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()

    type Client = (typeof TodosApi.Client)["Service"]

    const client = Layer.effect(
      TodosApi.Client,
      Effect.map(TodosApi.Client, (client) => ({
        ...client,
        AddTodo: (
          input: Parameters<Client["AddTodo"]>[0],
          options?: Parameters<Client["AddTodo"]>[1]
        ) =>
          client
            .AddTodo(input, options)
            .pipe(
              Effect.tap(() =>
                Deferred.succeed(committed, undefined).pipe(Effect.andThen(Deferred.await(release)))
              )
            )
      }))
    ).pipe(Layer.provideMerge(UiInMemory("web")))

    const play = yield* HtmlPlay.make(WebTodos.pipe(Component.provide(client)), propsAs(sam))
    yield* play.type(draft, "buy milk")
    yield* play.submit(draft)
    yield* Deferred.await(committed)
    yield* play.expect(toast).toHaveCount(0)
    yield* Deferred.succeed(release, undefined)
    yield* play.expect(toast).toHaveCount(1)
    yield* play.click(HtmlLocator.role("button", { name: "dismiss added buy milk" }))
    yield* play.expect(Locator.attr("data-ending-style", "")).toExist()
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

type AddSuccess = typeof TodosUi.AddTodo.success.Type

type AddFailure = typeof TodosUi.AddTodo.error.Type

const success = (id: string): AddSuccess => ({
  commandId: "command:" + id,
  reply: undefined,
  receipt: { stream: "Todo/" + id, version: 1 },
  commits: []
})

for (const flush of ["first", "last", { seed: 17 }] as const) {
  it.effect("toasts each recovered intent once under " + JSON.stringify(flush), () =>
    Effect.gen(function* () {
      const first = yield* Deferred.make<AddSuccess, AddFailure>()
      const second = yield* Deferred.make<AddSuccess, AddFailure>()
      const calls: Array<Parameters<typeof TodosUi.AddTodo.make>[0]> = []

      const layer = Layer.merge(
        fakeServer(),
        TodosUi.AddTodo.toLayer((args) => {
          calls.push(args)

          return args.input.title === "first"
            ? Deferred.await(first)
            : args.commandId === undefined
              ? Effect.fail({ _tag: "Unknown", commandId: "second-command" } as const)
              : Deferred.await(second)
        })
      )

      const play = yield* HtmlPlay.make(WebTodosShell.pipe(Component.provide(layer)), propsAs(sam))

      for (const value of ["first", "second"]) {
        yield* play.type(draft, value)
        yield* play.submit(draft)
      }

      yield* play.type(draft, "edited draft")
      yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(0)
      const retry = HtmlLocator.role("button", { name: "retry add: second" })
      yield* play.expect(retry).toExist()
      yield* play.click(retry)
      yield* play.expect(retry).toHaveCount(0)
      assert.strictEqual(calls.length, 3)
      assert.deepStrictEqual(calls[2], { input: calls[1].input, commandId: "second-command" })
      yield* Deferred.succeed(first, success("first"))
      yield* play.expect(HtmlLocator.role("dialog", { name: "added first" })).toHaveCount(1)
      yield* play.expect(HtmlLocator.role("dialog", { name: "added second" })).toHaveCount(0)
      yield* Deferred.succeed(second, success("second"))
      yield* play.expect(HtmlLocator.role("dialog", { name: "added second" })).toHaveCount(1)
      yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(2)
      yield* play.expect(draft).toHaveValue("edited draft")
      const replay = Story.fromLog(WebTodosView, play.root.log())
      assert.isUndefined(replay.divergence)
      assert.deepStrictEqual(replay.model.adds, [])
    }).pipe(
      Effect.scoped,
      Effect.provide([TestHost.layer({ flush }), Router.memory({ routes: AppRoute })])
    )
  )
}

for (const failure of [
  { _tag: "Rejected", commandId: "final", rejection: new TodoIdTaken() },
  { _tag: "Denied", commandId: "final", error: new Unauthorized() },
  { _tag: "TimedOut", commandId: "saved", receipt: { stream: "Todo/first", version: 1 } }
] as const) {
  it.effect("keeps " + failure._tag + " inline without a success toast", () =>
    Effect.gen(function* () {
      const layer = Layer.merge(
        fakeServer(),
        TodosUi.AddTodo.toLayer(() => Effect.fail(failure))
      )

      const play = yield* HtmlPlay.make(WebTodosShell.pipe(Component.provide(layer)), propsAs(sam))
      yield* play.type(draft, "first")
      yield* play.submit(draft)

      const text =
        failure._tag === "Rejected"
          ? "first: that todo already exists"
          : failure._tag === "Denied"
            ? "first: the server doesn't know who you are"
            : "first: saved; the list was slow to catch up"

      yield* play.expect(Locator.text(text)).toExist()
      yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(0)
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
  )
}

it("emits one confirmation per intent, even if a success is delivered twice", () => {
  const id = TodoId.make("once")
  const s = Story.start(TodoLogic, { route: AppRoute.Todos(), me: sam })
  s.keepPending("todos")
    .send(TodoMessage.ChangedDraft({ value: "first" }))
    .send(TodoMessage.RequestedAdd({ id }))
  assert.deepStrictEqual(s.current.emitted, [])
  s.resolve(TodosUi.AddTodo, success("first"))
    .emitted(TodoEvent.Added({ id, title: "first" }))
    .send(TodoMessage.SucceededAdd({ id }))
  assert.deepStrictEqual(s.current.emitted, [])
  assert.deepStrictEqual(s.model.adds, [])
})

it.effect("labels and focuses kit checkboxes and keeps Enter inert", () =>
  Effect.gen(function* () {
    const requests: Array<{ id: TodoId; done: boolean }> = []

    const layer = Layer.merge(
      fakeServer({ todos: showing(milk, bread) }),
      TodosUi.MarkTodo.toLayer(({ input }) => {
        requests.push(input)

        return Effect.succeed(success("mark"))
      })
    )

    const play = yield* HtmlPlay.make(WebTodosView.pipe(Component.provide(layer)), propsAs(sam))
    const checkbox = HtmlLocator.role("checkbox", { name: "buy milk" })
    yield* play.expect(checkbox).toHaveCount(1)
    yield* play.expect(checkbox).toBeChecked(false)
    yield* play.expect(HtmlLocator.role("checkbox", { name: "get bread" })).toBeDisabled()
    yield* play.focus(checkbox)
    yield* play.expect(checkbox).toBeFocused()
    yield* play.keydown(checkbox, "Enter")
    assert.deepStrictEqual(requests, [])
    yield* play.click(Locator.and(Locator.tag("label"), Locator.text("○buy milk")))
    assert.deepStrictEqual(requests, [{ id: milk.id, done: true }])
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)
