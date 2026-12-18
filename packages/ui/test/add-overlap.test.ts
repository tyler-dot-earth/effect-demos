import { OpenTuiPlay } from "@effect/ui-opentui/testing"
import { assert, it } from "@effect/vitest"
import { Deferred, Effect, Layer } from "effect"
import { Component, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, Story, TestHost } from "effect/ui/testing"
import { TodoIdTaken } from "@todos/domain/AddTodo.command.ts"
import { Unauthorized } from "@todos/domain/Session.middleware.ts"
import { TodosUi } from "../src/data.ts"
import { AppRoute } from "../src/logic.ts"
import { fakeServer } from "../src/fake-server.ts"
import { WebTodosView } from "../src/web.ts"
import { TuiTodosView } from "../src/tui.ts"
import { sam } from "./in-memory.ts"
import { input, listShowing } from "./tui-locators.ts"

type Success = typeof TodosUi.AddTodo.success.Type

type Failure = typeof TodosUi.AddTodo.error.Type

const draft = HtmlLocator.role("textbox", { name: "New todo" })

for (const renderer of ["web", "terminal"] as const) {
  for (const flush of ["first", "last", { seed: 17 }] as const) {
    it.effect(renderer + " isolates overlapping add results under " + JSON.stringify(flush), () =>
      Effect.gen(function* () {
        const first = yield* Deferred.make<Success, Failure>()
        const second = yield* Deferred.make<Success, Failure>()

        const layer = Layer.mergeAll(
          fakeServer(),
          TodosUi.AddTodo.toLayer(({ input }) =>
            Deferred.await(input.title === "first" ? first : second)
          )
        )

        const props = { route: AppRoute.Todos(), me: sam }

        const web =
          renderer === "web"
            ? yield* HtmlPlay.make(WebTodosView.pipe(Component.provide(layer)), props)
            : undefined

        const tui =
          renderer === "terminal"
            ? yield* OpenTuiPlay.make(TuiTodosView.pipe(Component.provide(layer)), props)
            : undefined

        const play = web ?? tui!

        for (const title of ["first", "second"]) {
          if (web) {
            yield* web.type(draft, title)
            yield* web.submit(draft)
          } else {
            yield* tui!.type(title)
            yield* tui!.fire(input, "enter", { value: title })
          }
        }

        if (web) {
          yield* web.type(draft, "edited")
        } else {
          yield* tui!.type("edited")
        }

        yield* Deferred.fail(second, { _tag: "Unknown", commandId: "second-command" })

        if (web) {
          yield* web.expect(HtmlLocator.role("button", { name: "retry add: second" })).toExist()
        } else {
          yield* tui!.expect(listShowing("retry add: second")).toExist()
        }

        yield* Deferred.succeed(first, {
          commandId: "first-command",
          reply: undefined,
          receipt: { stream: "Todo/first", version: 1 },
          commits: []
        })
        yield* play.expect(Locator.text("first: adding…")).toHaveCount(0)

        if (web) {
          yield* web.expect(HtmlLocator.role("button", { name: "retry add: second" })).toExist()
        } else {
          yield* tui!.expect(listShowing("retry add: second")).toExist()
        }

        const replay = web
          ? Story.fromLog(WebTodosView, play.root.log())
          : Story.fromLog(TuiTodosView, play.root.log())

        assert.isUndefined(replay.divergence)
        assert.strictEqual(replay.model.form.values.title, "edited")
        assert.strictEqual(replay.model.adds.length, 1)
        assert.strictEqual(replay.model.adds[0]?.input.title, "second")
        assert.deepStrictEqual(replay.model.adds[0]?.state, {
          _tag: "Unknown",
          commandId: "second-command"
        })
      }).pipe(
        Effect.scoped,
        Effect.provide([TestHost.layer({ flush }), Router.memory({ routes: AppRoute })])
      )
    )
  }

  for (const failure of [
    { _tag: "Rejected", commandId: "final", rejection: new TodoIdTaken() },
    { _tag: "Denied", commandId: "final", error: new Unauthorized() },
    { _tag: "TimedOut", commandId: "committed", receipt: { stream: "Todo/lag", version: 1 } }
  ] as const) {
    it.effect(renderer + " gives no retry for " + failure._tag, () =>
      Effect.gen(function* () {
        let sends = 0

        const layer = Layer.mergeAll(
          fakeServer(),
          TodosUi.AddTodo.toLayer(() => {
            sends++

            return Effect.fail(failure)
          })
        )

        const props = { route: AppRoute.Todos(), me: sam }

        const web =
          renderer === "web"
            ? yield* HtmlPlay.make(WebTodosView.pipe(Component.provide(layer)), props)
            : undefined

        const tui =
          renderer === "terminal"
            ? yield* OpenTuiPlay.make(TuiTodosView.pipe(Component.provide(layer)), props)
            : undefined

        if (web) {
          yield* web.type(draft, "first")
          yield* web.submit(draft)
          yield* web.expect(HtmlLocator.role("button", { name: "retry add: first" })).toHaveCount(0)
        } else {
          yield* tui!.type("first")
          yield* tui!.fire(input, "enter", { value: "first" })
          yield* tui!.expect(listShowing("retry add: first")).toHaveCount(0)
        }

        const play = web ?? tui!

        const text =
          failure._tag === "Rejected"
            ? "first: that todo already exists"
            : failure._tag === "Denied"
              ? "first: the server doesn't know who you are"
              : "first: saved; the list was slow to catch up"

        yield* play.expect(Locator.text(text)).toExist()
        assert.strictEqual(sends, 1)
      }).pipe(
        Effect.scoped,
        Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })])
      )
    )
  }
}
