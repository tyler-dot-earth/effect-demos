// A real adapter and domain; only the response boundary is faulty.
import { NewCommandId } from "@alchemy.run/domain/EffectUI"
import { CommandIdReused } from "@alchemy.run/domain/Command"
import { assert, it } from "@effect/vitest"
import { OpenTuiPlay } from "@effect/ui-opentui/testing"
import { Console, Deferred, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Component, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, Story, TestHost } from "effect/ui/testing"
import { allTodos } from "@todos/domain/TodoList.view.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { TodosUi } from "../src/data.ts"
import { AppRoute, TodoMessage } from "../src/logic.ts"
import { WebTodosView } from "../src/web.ts"
import { TuiTodosView } from "../src/tui.ts"
import { propsAs, sam, UiInMemory } from "./in-memory.ts"
import { input, list, listShowing } from "./tui-locators.ts"

type Client = (typeof TodosApi.Client)["Service"]

type Input = Parameters<Client["AddTodo"]>[0]

type Options = Parameters<Client["AddTodo"]>[1]

type Receipt = Effect.Success<ReturnType<Client["AddTodo"]>>

const draft = HtmlLocator.role("textbox", { name: "New todo" })
const retry = HtmlLocator.role("button", { name: "retry add: buy milk" })

// Drain the installed UI scheduler while the in-memory platform's live
// progress notification arrives. Completion is an observed UI state, not a delay.
const until = (ready: () => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 200; i++) {
      yield* TestHost.settle

      if (ready()) {
        return
      }

      yield* TestClock.withLive(Effect.sleep("5 millis"))
    }

    assert.fail("the new Add did not become visible and settle within 200 paced drains")
  })

for (const renderer of ["web", "terminal"] as const) {
  for (const flush of ["first", "last", { seed: 17 }] as const) {
    it.effect(
      renderer + " recovers a committed add with a lost reply under " + JSON.stringify(flush),
      () =>
        Effect.gen(function* () {
          const gate = yield* Deferred.make<void>()
          const lost = yield* Deferred.make<void>()
          const calls: Array<{ input: Input; options: Options }> = []
          const receipts: Array<Receipt> = []
          let original: Client | undefined
          let ids = 0

          const boundary = Layer.effect(
            TodosApi.Client,
            Effect.map(TodosApi.Client, (client) => {
              original = client

              return {
                ...client,
                AddTodo: (input: Input, options?: Options) =>
                  Effect.gen(function* () {
                    calls.push({ input, options })
                    const receipt = yield* client.AddTodo(input, options)
                    receipts.push(receipt)

                    if (calls.length === 1) {
                      yield* Deferred.succeed(lost, undefined)

                      return yield* Effect.die("response dropped after commit")
                    }

                    if (calls.length === 2) {
                      yield* Deferred.await(gate)
                    }

                    return receipt
                  })
              }
            })
          ).pipe(Layer.provideMerge(UiInMemory(renderer === "web" ? "web" : "terminal")))

          const layer = TodosUi.layer.pipe(
            Layer.provideMerge(boundary),
            Layer.provide(
              Layer.succeed(
                NewCommandId,
                Effect.sync(() => "add-command:" + ids++)
              )
            )
          )

          const webPlay =
            renderer === "web"
              ? yield* HtmlPlay.make(WebTodosView.pipe(Component.provide(layer)), propsAs(sam))
              : undefined

          const tuiPlay =
            renderer === "terminal"
              ? yield* OpenTuiPlay.make(TuiTodosView.pipe(Component.provide(layer)), propsAs(sam))
              : undefined

          const play = webPlay ?? tuiPlay!

          if (renderer === "web") {
            const web = webPlay!
            yield* web.type(draft, " buy milk ")
            yield* web.submit(draft)
            // A passive Deferred does not flush TestHost's chosen scheduler.
            yield* until(
              () => play.root.model()?.adds[0]?.state._tag === "Unknown" && receipts.length === 1
            )
            yield* Deferred.await(lost)
            yield* web.expect(retry).toExist()
            yield* web.type(draft, "edited draft")
            yield* web.click(retry)
            yield* web.expect(retry).toHaveCount(0)
          } else {
            const tui = tuiPlay!
            yield* tui.type(" buy milk ")
            yield* tui.fire(input, "enter", { value: " buy milk " })
            // A passive Deferred does not flush TestHost's chosen scheduler.
            yield* until(
              () => play.root.model()?.adds[0]?.state._tag === "Unknown" && receipts.length === 1
            )
            yield* Deferred.await(lost)
            yield* tui.expect(listShowing("retry add: buy milk")).toExist()
            yield* tui.type("edited draft")
            yield* tui.pressKey("tab")
            // The committed todo is row 0; its explicit retry is row 1.
            yield* tui.fire(list, "itemSelected", { index: 1 })
            yield* tui.expect(listShowing("retrying add: buy milk")).toExist()
            yield* tui.fire(list, "itemSelected", { index: 1 })
            yield* tui.expectIgnored()
          }

          yield* until(() => calls.length === 2 && receipts.length === 2)
          const first = calls[0]
          assert.isDefined(first)
          play.root.send(TodoMessage.RequestedRetryAdd({ id: first.input.id }))
          yield* play.expect(Locator.text("buy milk: retrying add…")).toExist()
          assert.strictEqual(calls.length, 2)
          assert.deepStrictEqual(calls[1], first)
          assert.strictEqual(first.options?.commandId, "add-command:0")
          assert.deepStrictEqual(receipts[1], receipts[0])
          assert.strictEqual(receipts[0]?.version, 1)
          yield* Deferred.succeed(gate, undefined)
          yield* play.expect(Locator.text("buy milk: retrying add…")).toHaveCount(0)

          const client = original!
          const saved = yield* client.TodoList.get(allTodos)
          assert.deepStrictEqual(
            saved?.todos.map((todo) => todo.title),
            ["buy milk"]
          )
          const history = yield* client.RecentHistory({})
          assert.strictEqual(history.entries.length, 1)
          assert.strictEqual(history.entries[0]?.change, "added")
          assert.strictEqual(history.entries[0]?.todoId, first.input.id)

          const reused = yield* client
            .AddTodo(
              { ...first.input, title: "changed input" },
              { commandId: first.options!.commandId! }
            )
            .pipe(Effect.flip)

          assert.instanceOf(reused, CommandIdReused)
          assert.strictEqual((yield* client.RecentHistory({})).entries.length, 1)
          assert.deepStrictEqual(
            (yield* client.TodoList.get(allTodos))?.todos.map((t) => t.title),
            ["buy milk"]
          )

          // A pure replay of the mounted timeline retains the edited draft and settles only its own intent.
          const replay =
            renderer === "web"
              ? Story.fromLog(WebTodosView, play.root.log())
              : Story.fromLog(TuiTodosView, play.root.log())

          assert.isUndefined(replay.divergence)
          assert.strictEqual(replay.model.form.values.title, "edited draft")
          assert.deepStrictEqual(replay.model.adds, [])

          // A new deliberate submit gets both a fresh todo id and a fresh command id.
          if (renderer === "web") {
            const web = webPlay!
            yield* web.submit(draft)
            yield* until(
              () =>
                web.root.all(HtmlLocator.role("checkbox")).length === 2 &&
                web.root.model()?.adds.length === 0
            )
            yield* web.expect(HtmlLocator.role("checkbox")).toHaveCount(2)
          } else {
            const tui = tuiPlay!
            yield* tui.pressKey("tab")
            yield* tui.fire(input, "enter", { value: "edited draft" })
            yield* until(
              () =>
                tui.root.query(listShowing("edited draft")) !== undefined &&
                tui.root.model()?.adds.length === 0
            )
            yield* tui.expect(listShowing("edited draft")).toExist()
          }

          assert.strictEqual(calls.length, 3)
          assert.isDefined(calls[2])
          assert.notStrictEqual(calls[2].input.id, first.input.id)
          assert.strictEqual(calls[2]?.options?.commandId, "add-command:1")
          assert.deepStrictEqual(
            (yield* client.TodoList.get(allTodos))?.todos.map((t) => t.title),
            ["buy milk", "edited draft"]
          )
          assert.strictEqual((yield* client.RecentHistory({})).entries.length, 2)
          yield* Console.log(
            renderer,
            JSON.stringify(flush),
            "one added event, one todo, receipt version 1; replay matched"
          )
        }).pipe(
          Effect.scoped,
          Effect.provide([TestHost.layer({ flush }), Router.memory({ routes: AppRoute })])
        )
    )
  }
}
