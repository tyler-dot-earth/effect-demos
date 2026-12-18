import { assert, it } from "@effect/vitest"
import { Clock, Context, Deferred, Duration, Effect, Layer } from "effect"
import { Component, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { home, work } from "@todos/domain/List.ts"
import { Unauthorized } from "@todos/domain/Session.middleware.ts"
import { NotYours } from "@todos/domain/NotYours.rejection.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { AppRoute } from "../src/logic.ts"
import { WebTodos } from "../src/web.ts"
import { UiInMemory, propsAs, sam } from "./in-memory.ts"

const until = (ready: () => boolean) =>
  Effect.gen(function* () {
    for (let n = 0; n < 200; n++) {
      yield* TestHost.settle

      if (ready()) {
        return
      }

      yield* Clock.Clock.defaultValue().sleep(Duration.millis(5))
    }

    assert.fail("list action did not settle")
  })

it.effect("a late Home optimistic refusal never patches Work or surfaces its error there", () =>
  Effect.gen(function* () {
    const context = yield* Layer.build(UiInMemory("web"))
    const original = Context.get(context, TodosApi.Client)
    yield* original.AddTodo(
      { id: TodoId.make("home-mark"), title: "Home check" },
      { consistency: "strong" }
    )
    yield* original.AddTodo(
      { id: TodoId.make("work-mark"), title: "Work check", list: work },
      { consistency: "strong" }
    )
    const gate = yield* Deferred.make<void>()

    const boundary = Layer.succeed(TodosApi.Client, {
      ...original,
      MarkTodo: () => Deferred.await(gate).pipe(Effect.andThen(Effect.fail(new NotYours())))
    }).pipe(Layer.provideMerge(Layer.succeedContext(context)))

    const play = yield* HtmlPlay.make(WebTodos.pipe(Component.provide(boundary)), propsAs(sam))
    const home = HtmlLocator.role("checkbox", { name: "Home check" })
    const workCheck = HtmlLocator.role("checkbox", { name: "Work check" })
    yield* play.expect(home).toExist()
    yield* play.click(home)
    yield* play.expect(home).toBeChecked()
    yield* play.click(HtmlLocator.role("button", { name: "Work" }))
    yield* play.expect(home).toHaveCount(0)
    yield* play.expect(workCheck).toBeChecked(false)
    yield* Deferred.succeed(gate, undefined)
    yield* until(() =>
      play.root
        .log()
        .some(
          (entry) =>
            entry._tag === "Update" && JSON.stringify(entry.message).includes("FailedWrite")
        )
    )
    yield* play.expect(workCheck).toBeChecked(false)
    yield* play.expect(Locator.text("that one isn't yours")).toHaveCount(0)
    yield* play.click(HtmlLocator.role("button", { name: "Home" }))
    yield* play.expect(home).toBeChecked(false)
    assert.strictEqual((yield* original.TodoList.get(work))?.todos[0]?.done, false)
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

for (const failure of ["denied", "unknown"] as const) {
  it.effect(
    "a " + failure + " Mark rolls back its optimistic check and shows the actual response",
    () =>
      Effect.gen(function* () {
        const context = yield* Layer.build(UiInMemory("web"))
        const original = Context.get(context, TodosApi.Client)
        const id = TodoId.make("refused-mark")
        yield* original.AddTodo({ id, title: "Keep unchecked" }, { consistency: "strong" })
        const gate = yield* Deferred.make<void>()

        const response =
          failure === "denied"
            ? Effect.fail(new Unauthorized())
            : Effect.die("response lost at the boundary")

        const boundary = Layer.succeed(TodosApi.Client, {
          ...original,
          MarkTodo: () => Deferred.await(gate).pipe(Effect.andThen(response))
        }).pipe(Layer.provideMerge(Layer.succeedContext(context)))

        const play = yield* HtmlPlay.make(WebTodos.pipe(Component.provide(boundary)), propsAs(sam))
        const checkbox = HtmlLocator.role("checkbox", { name: "Keep unchecked" })
        yield* play.expect(checkbox).toBeChecked(false)
        yield* play.click(checkbox)
        yield* play.expect(checkbox).toBeChecked(true)
        yield* Deferred.succeed(gate, undefined)
        yield* play.expect(checkbox).toBeChecked(false)

        const message =
          failure === "denied" ? "the server doesn't know who you are" : "no answer from the server"

        yield* play.expect(Locator.text(message)).toExist()
        yield* play
          .expect(
            Locator.text(
              failure === "denied"
                ? "no answer from the server"
                : "the server doesn't know who you are"
            )
          )
          .toHaveCount(0)
        assert.strictEqual((yield* original.TodoList.get(home))?.todos[0]?.done, false)
        assert.deepStrictEqual(
          (yield* original.RecentHistory({})).entries.map((row) => row.change),
          ["added"]
        )
      }).pipe(
        Effect.scoped,
        Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })])
      )
  )
}
