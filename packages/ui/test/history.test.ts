// Exercise the controls against the real query runtime, with deterministic reads.
import { OpenTuiPlay } from "@effect/ui-opentui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Data, Deferred, Effect, Layer, Option, Queue, Stream } from "effect"
import { Component } from "effect/ui"
import type { Query } from "effect/ui"
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing"
import { Locator, Story, TestHost } from "effect/ui/testing"
import type { HistoryEntry } from "@todos/domain/HistoryStore.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { TodosUi } from "../src/data.ts"
import { Backend, entry, fakeServer } from "../src/fake-server.ts"
import { HistoryLogic, HistoryMessage, RetryHistory } from "../src/logic.ts"
import { WebHistory } from "../src/web.ts"
import { TuiHistory } from "../src/tui.ts"
import { list, listShowing } from "./tui-locators.ts"

const Failure = Data.taggedEnum<typeof TodosUi.RecentHistory.error.Type>()
const row = entry("1", "added", "2026-01-01T12:00:00Z")
const retry = HtmlLocator.role("button", { name: "try history again" })

type HistoryPage = { readonly entries: ReadonlyArray<HistoryEntry>; readonly cursor: string | null }

type HistoryInput = Parameters<(typeof TodosApi.Client)["Service"]["RecentHistory"]>[0]

type Read = (
  args: { readonly input: HistoryInput },
  cursor: Option.Option<string>
) => Effect.Effect<HistoryPage, typeof TodosUi.RecentHistory.error.Type, Query.Cache>

const backend = (read: Read) => Layer.merge(fakeServer(), TodosUi.RecentHistory.toLayer(read))

describe("history reads", () => {
  it.effect("web retries the failed read and distinguishes an empty success", () =>
    Effect.gen(function* () {
      let reads = 0

      const layer = backend(() =>
        ++reads === 1
          ? Effect.fail(Failure.Unknown())
          : Effect.succeed({ entries: [], cursor: null })
      )

      const play = yield* HtmlPlay.make(WebHistory.pipe(Component.provide(layer)), {})
      yield* play.expect(HtmlLocator.role("alert")).toHaveText("couldn't load history")
      yield* play.expect(Locator.text("nothing yet. add a todo.")).toHaveCount(0)
      yield* play.click(retry)
      assert.strictEqual(reads, 2)
      yield* play.expect(retry).toHaveCount(0)
      yield* play.expect(Locator.text("nothing yet. add a todo.")).toExist()
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
  )

  it.effect("terminal Enter retries the failed read and recovers rows", () =>
    Effect.gen(function* () {
      let reads = 0

      const layer = backend(() =>
        ++reads === 1
          ? Effect.fail(Failure.Unknown())
          : Effect.succeed({ entries: [row], cursor: null })
      )

      const play = yield* OpenTuiPlay.make(TuiHistory.pipe(Component.provide(layer)), {})
      yield* play.expect(listShowing("couldn't load history")).toExist()
      yield* play.fire(list, "itemSelected", { index: 0 })
      assert.strictEqual(reads, 2)
      yield* play.expect(listShowing("sam added buy milk")).toExist()
      yield* play.expect(listShowing("couldn't load history")).toHaveCount(0)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
  )

  it.effect("web shows loading while the first read is pending", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        WebHistory.pipe(Component.provide(backend(() => Effect.never))),
        {}
      )

      yield* play.expect(Locator.text("loading history…")).toExist()
      yield* play.expect(retry).toHaveCount(0)
      yield* play.expect(Locator.text("nothing yet. add a todo.")).toHaveCount(0)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
  )

  it.effect("terminal shows loading and an empty success separately", () =>
    Effect.gen(function* () {
      const pending = yield* OpenTuiPlay.make(
        TuiHistory.pipe(Component.provide(backend(() => Effect.never))),
        {}
      )

      yield* pending.expect(listShowing("loading history…")).toExist()
      const empty = yield* OpenTuiPlay.make(TuiHistory.pipe(Component.provide(fakeServer())), {})
      yield* empty.expect(listShowing("nothing yet. add a todo.")).toExist()
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
  )

  it.effect("older failure preserves rows and retries the same cursor", () =>
    Effect.gen(function* () {
      const cursors: Array<string | null> = []

      const layer = backend((_, cursor) => {
        const at = Option.getOrNull(cursor)
        cursors.push(at)

        return cursors.length === 2
          ? Effect.fail(Failure.Unknown())
          : Effect.succeed(
              at === null
                ? { entries: [row], cursor: "next" }
                : { entries: [entry("0", "added", "2026-01-01T11:00:00Z")], cursor: null }
            )
      })

      const play = yield* HtmlPlay.make(WebHistory.pipe(Component.provide(layer)), {})
      yield* play.click(HtmlLocator.role("button", { name: "older" }))
      yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(1)
      yield* play.click(HtmlLocator.role("button", { name: "couldn't load older. try again" }))
      assert.deepStrictEqual(cursors, [null, "next", "next"])
      yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(2)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
  )
})

describe("retained history", () => {
  for (const renderer of ["web", "terminal"] as const) {
    it.effect(`${renderer} keeps both pages through refresh failure and retry`, () =>
      Effect.gen(function* () {
        const gate = yield* Deferred.make<HistoryPage, typeof TodosUi.RecentHistory.error.Type>()
        let refresh: Effect.Effect<void> = Effect.void
        let attempt = 0
        const cursors: Array<string | null> = []

        const layer = backend((_, cursor) =>
          Effect.gen(function* () {
            const context = yield* Effect.context<Query.Cache>()
            refresh = TodosUi.RecentHistory.invalidate({ input: {} }).pipe(Effect.provide(context))
            const at = Option.getOrNull(cursor)
            cursors.push(at)

            if (++attempt === 3) {
              return yield* Deferred.await(gate)
            }

            return at === null
              ? { entries: [row], cursor: "next" }
              : { entries: [entry("0", "added", "2026-01-01T11:00:00Z")], cursor: null }
          })
        )

        if (renderer === "web") {
          const play = yield* HtmlPlay.make(WebHistory.pipe(Component.provide(layer)), {})
          yield* play.click(HtmlLocator.role("button", { name: "older" }))
          yield* refresh
          yield* play.expect(Locator.text("refreshing history…")).toExist()
          yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(2)
          yield* Deferred.fail(gate, Failure.Unknown())
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("couldn't refresh history. showing the last result")
          yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(2)
          yield* play.click(retry)
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0)
          yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(2)
        } else {
          const play = yield* OpenTuiPlay.make(TuiHistory.pipe(Component.provide(layer)), {})
          yield* play.fire(list, "itemSelected", { index: 1 })
          yield* refresh
          yield* play.expect(listShowing("refreshing history…")).toExist()
          yield* Deferred.fail(gate, Failure.Unknown())
          yield* play.expect(listShowing("couldn't refresh history")).toExist()
          yield* play.expect(listShowing("sam added buy milk")).toExist()
          yield* play.fire(list, "itemSelected", { index: 2 })
          yield* play.expect(listShowing("couldn't refresh history")).toHaveCount(0)
          assert.strictEqual(
            play.root.entry(TodosUi.RecentHistory, { input: {} })?.stored._tag,
            "Success"
          )
        }

        assert.deepStrictEqual(cursors, [null, "next", null, null, "next"])
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
    )
  }

  it.effect("terminal retries an older page without refetching the first", () =>
    Effect.gen(function* () {
      const cursors: Array<string | null> = []

      const layer = backend((_, cursor) => {
        const at = Option.getOrNull(cursor)
        cursors.push(at)

        return cursors.length === 2
          ? Effect.fail(Failure.Unknown())
          : Effect.succeed(
              at === null
                ? { entries: [row], cursor: "next" }
                : { entries: [entry("0", "added", "2026-01-01T11:00:00Z")], cursor: null }
            )
      })

      const play = yield* OpenTuiPlay.make(TuiHistory.pipe(Component.provide(layer)), {})
      yield* play.fire(list, "itemSelected", { index: 1 })
      yield* play.expect(listShowing("couldn't load older")).toExist()
      yield* play.expect(listShowing("sam added buy milk")).toExist()
      yield* play.fire(list, "itemSelected", { index: 1 })
      assert.deepStrictEqual(cursors, [null, "next", "next"])
      yield* play.expect(listShowing("couldn't load older")).toHaveCount(0)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
  )
})

it.effect("a scene exposes read failure and issues the retry command", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(WebHistory, {})
    scene
      .loadFailed("history", Failure.Unknown())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("couldn't load history")
      .click(retry)
      .expectExact(RetryHistory)
      .resolve(RetryHistory, Component.noop)
      .loaded("history", [{ entries: [], cursor: null }])
      .expect(Locator.text("nothing yet. add a todo."))
      .toExist()
  })
)

it.effect("the history story keeps its feed while issuing a read retry", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(HistoryLogic, {})
    story
      .loadFailed("history", Failure.Unknown())
      .send(HistoryMessage.RequestedRetry())
      .expectExact(RetryHistory)
    assert.deepStrictEqual(story.subscriptions, ["historyChanges::all"])
    story.resolve(RetryHistory, Component.noop)
  })
)

describe("the installed Domain adapter", () => {
  for (const renderer of ["web", "terminal"] as const) {
    it.effect(`${renderer} retries RecentHistory without restarting HistoryFeed`, () =>
      Effect.gen(function* () {
        const signals = yield* Queue.unbounded<{ readonly state: null; readonly cursor: number }>()
        let watches = 0

        const calls: Array<{
          input: HistoryInput
          after: string | undefined
          take: number | undefined
        }> = []

        type Client = (typeof TodosApi.Client)["Service"]

        const clientLayer = Layer.effect(
          TodosApi.Client,
          Effect.map(TodosApi.Client, (client) => ({
            ...client,
            RecentHistory: Object.assign(
              (input: HistoryInput, options?: Parameters<Client["RecentHistory"]>[1]) => {
                calls.push({ input, after: options?.after, take: options?.take })

                return calls.length === 1
                  ? Effect.die("raw transport details")
                  : Effect.succeed({ entries: calls.length === 2 ? [row] : [], cursor: null })
              },
              { pages: client.RecentHistory.pages, entries: client.RecentHistory.entries }
            ),
            HistoryFeed: {
              ...client.HistoryFeed,
              watch: () =>
                Stream.suspend(() => {
                  watches++

                  return Stream.fromQueue(signals)
                })
            }
          }))
        ).pipe(Layer.provide(Backend))

        const layer = TodosUi.layer.pipe(Layer.provideMerge(clientLayer))

        if (renderer === "web") {
          const play = yield* HtmlPlay.make(WebHistory.pipe(Component.provide(layer)), {})
          yield* play.expect(Locator.text("raw transport details")).toHaveCount(0)
          yield* play.click(retry)
          yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(1)
          yield* Queue.offer(signals, { state: null, cursor: 1 })
          yield* play.expect(Locator.text("nothing yet. add a todo.")).toExist()
        } else {
          const play = yield* OpenTuiPlay.make(TuiHistory.pipe(Component.provide(layer)), {})
          yield* play.expect(listShowing("raw transport details")).toHaveCount(0)
          yield* play.fire(list, "itemSelected", { index: 0 })
          yield* play.expect(listShowing("sam added buy milk")).toExist()
          yield* Queue.offer(signals, { state: null, cursor: 1 })
          yield* play.expect(listShowing("nothing yet. add a todo.")).toExist()
        }

        assert.strictEqual(watches, 1)
        assert.deepStrictEqual(
          calls,
          Array.from({ length: 3 }, () => ({ input: {}, after: undefined, take: 20 }))
        )
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
    )
  }
})

describe("retry in flight", () => {
  for (const renderer of ["web", "terminal"] as const) {
    it.effect(`${renderer} shows loading during retry and ignores another request`, () =>
      Effect.gen(function* () {
        const gate = yield* Deferred.make<HistoryPage>()
        let reads = 0

        const layer = backend(() =>
          ++reads === 1 ? Effect.fail(Failure.Unknown()) : Deferred.await(gate)
        )

        if (renderer === "web") {
          const play = yield* HtmlPlay.make(WebHistory.pipe(Component.provide(layer)), {})
          yield* play.click(retry)
          yield* play.expect(Locator.text("loading history…")).toExist()
          yield* play.expect(retry).toHaveCount(0)
          play.root.send(HistoryMessage.RequestedRetry())
          yield* play.expect(Locator.text("loading history…")).toExist()
          assert.strictEqual(reads, 2)
          yield* Deferred.succeed(gate, { entries: [row], cursor: null })
          yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(1)
        } else {
          const play = yield* OpenTuiPlay.make(TuiHistory.pipe(Component.provide(layer)), {})
          yield* play.fire(list, "itemSelected", { index: 0 })
          yield* play.expect(listShowing("loading history…")).toExist()
          yield* play.fire(list, "itemSelected", { index: 0 })
          yield* play.expectIgnored()
          assert.strictEqual(reads, 2)
          yield* Deferred.succeed(gate, { entries: [row], cursor: null })
          yield* play.expect(listShowing("sam added buy milk")).toExist()
        }
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
    )
  }
})

it.effect("an empty retained result still reports a refresh failure", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(WebHistory, {})
    scene
      .loaded("history", [{ entries: [], cursor: null }])
      .expect(Locator.text("nothing yet. add a todo."))
      .toExist()
      .loadFailed("history", Failure.Unknown())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("couldn't refresh history. showing the last result")
      .expect(Locator.text("nothing yet. add a todo."))
      .toBeAbsent()
      .click(retry)
      .expectExact(RetryHistory)
      .resolve(RetryHistory, Component.noop)
  })
)

it.effect("terminal status rows are inert and keep the older action at its own row", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<HistoryPage>()
    let reads = 0

    const layer = backend(() =>
      ++reads === 1 ? Effect.succeed({ entries: [], cursor: "next" }) : Deferred.await(gate)
    )

    const play = yield* OpenTuiPlay.make(TuiHistory.pipe(Component.provide(layer)), {})
    yield* play.fire(list, "itemSelected", { index: 0 })
    yield* play.expectIgnored()
    assert.strictEqual(reads, 1)
    yield* play.fire(list, "itemSelected", { index: 1 })
    yield* play.expect(listShowing("loading older…")).toExist()
    yield* play.fire(list, "itemSelected", { index: 1 })
    yield* play.expectIgnored()
    assert.strictEqual(reads, 2)
    yield* Deferred.succeed(gate, { entries: [row], cursor: null })
    yield* play.expect(listShowing("sam added buy milk")).toExist()
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)
