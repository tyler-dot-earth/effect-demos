import { make as makeInMemory } from "@alchemy.run/domain/InMemory"
import { HistoryStore, HistoryStoreMemory } from "@todos/domain/HistoryStore.ts"
import { Todos } from "@todos/domain/Todos.model.ts"
import { TodosHandlers } from "@todos/domain/Todos.handlers.ts"
import { NotifierNowhere } from "@todos/domain/notifier.ts"
import { sendAs, SessionLive } from "@todos/domain/session.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { Presence } from "@todos/presence/client.ts"
import { assert, it } from "@effect/vitest"
import { Clock, DateTime, Deferred, Effect, Layer, Queue, Stream, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { Schema } from "effect"
import { Component, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import type { HistoryEntry } from "@todos/domain/HistoryStore.ts"
import { TodosUi } from "../src/data.ts"
import { AppRoute } from "../src/logic.ts"
import { WebTodos, WebTodosShell } from "../src/web.ts"
import { fakeServer, listOf, milk, bread, propsAs, sam, serverDown } from "../src/fake-server.ts"

type Client = (typeof TodosApi.Client)["Service"]

const checked = { ...milk, done: true }
const other = { ...bread, done: true }

const cleared = (todo = checked, change: HistoryEntry["change"] = "cleared"): HistoryEntry => ({
  id: "history:" + todo.id,
  todoId: todo.id,
  title: todo.title,
  change,
  by: change === "cleared" ? null : sam,
  at: DateTime.makeUnsafe("2026-01-01T00:00:00Z")
})

const setup = (
  todos: Required<NonNullable<Parameters<typeof fakeServer>[0]>>["todos"],
  read: () => ReturnType<Client["RecentHistory"]>
) => {
  let calls = 0

  const boundary = Layer.effect(
    TodosApi.Client,
    Effect.map(TodosApi.Client, (client) => ({
      ...client,
      RecentHistory: Object.assign(
        (
          _input: Parameters<Client["RecentHistory"]>[0],
          options?: Parameters<Client["RecentHistory"]>[1]
        ) => {
          calls++
          assert.strictEqual(options?.take, 100)

          return read()
        },
        client.RecentHistory
      )
    }))
  ).pipe(Layer.provideMerge(fakeServer({ todos })))

  return { calls: () => calls, layer: boundary }
}

const toast = (title: string) => HtmlLocator.role("dialog", { name: "swept away " + title })
const page = (...entries: Array<HistoryEntry>) => Effect.succeed({ entries, cursor: null })

it.effect("confirms a live checked disappearance before posting the existing kit toast once", () =>
  Effect.gen(function* () {
    const rows = yield* SubscriptionRef.make([checked])
    const gate = yield* Deferred.make<Effect.Success<ReturnType<Client["RecentHistory"]>>>()

    const backend = setup(
      SubscriptionRef.changes(rows).pipe(Stream.map((todos) => listOf(...todos))),
      () => Deferred.await(gate)
    )

    const play = yield* HtmlPlay.make(
      WebTodosShell.pipe(Component.provide(backend.layer)),
      propsAs(sam)
    )

    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(1)
    assert.strictEqual(backend.calls(), 0)
    yield* TestClock.adjust("11 seconds") // Estimate completion alone is no evidence.
    yield* play.expect(toast(milk.title)).toHaveCount(0)
    yield* SubscriptionRef.set(rows, [])
    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
    assert.strictEqual(backend.calls(), 1)
    yield* play.expect(toast(milk.title)).toHaveCount(0)
    yield* Deferred.succeed(gate, { entries: [cleared()], cursor: null })
    yield* play.expect(toast(milk.title)).toHaveCount(1)
    yield* SubscriptionRef.set(rows, [checked])
    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(1)
    yield* SubscriptionRef.set(rows, [])
    yield* play.expect(toast(milk.title)).toHaveCount(1)
    assert.strictEqual(backend.calls(), 1)
    yield* play.click(HtmlLocator.role("button", { name: "dismiss swept away " + milk.title }))
    yield* play.expect(Locator.attr("data-ending-style", "")).toExist()
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

for (const [name, row, entries] of [
  ["manual deletion of a checked row", checked, [cleared(checked, "removed")]],
  ["manual deletion of an unchecked row", milk, [cleared()]],
  ["no confirming entry", checked, []],
  ["an entry for another todo", checked, [cleared(other)]]
] as const) {
  it.effect("does not announce " + name, () =>
    Effect.gen(function* () {
      const rows = yield* SubscriptionRef.make([row])

      const backend = setup(
        SubscriptionRef.changes(rows).pipe(Stream.map((todos) => listOf(...todos))),
        () => page(...entries)
      )

      const play = yield* HtmlPlay.make(
        WebTodosShell.pipe(Component.provide(backend.layer)),
        propsAs(sam)
      )

      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(1)
      yield* SubscriptionRef.set(rows, [])
      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
      yield* play.expect(toast(milk.title)).toHaveCount(0)
      assert.strictEqual(backend.calls(), row.done ? 1 : 0)
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
  )
}

it.effect("coalesces overlapping clears into one notice and ignores the superseded read", () =>
  Effect.gen(function* () {
    const rows = yield* SubscriptionRef.make([checked, other])
    const first = yield* Deferred.make<Effect.Success<ReturnType<Client["RecentHistory"]>>>()
    const second = yield* Deferred.make<Effect.Success<ReturnType<Client["RecentHistory"]>>>()
    let attempt = 0

    const backend = setup(
      SubscriptionRef.changes(rows).pipe(Stream.map((todos) => listOf(...todos))),
      () => Deferred.await(++attempt === 1 ? first : second)
    )

    const play = yield* HtmlPlay.make(
      WebTodosShell.pipe(Component.provide(backend.layer)),
      propsAs(sam)
    )

    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(2)
    yield* SubscriptionRef.set(rows, [other])
    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(1)
    yield* SubscriptionRef.set(rows, [])
    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
    assert.strictEqual(backend.calls(), 2)
    yield* Deferred.succeed(second, { entries: [cleared(), cleared(other)], cursor: null })
    yield* play.expect(toast(milk.title + ", " + bread.title)).toHaveCount(1)
    yield* Deferred.succeed(first, { entries: [cleared()], cursor: null })
    yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(1)
    yield* TestClock.adjust("5 seconds")
    yield* play.expect(Locator.attr("data-ending-style", "")).toExist()
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

for (const name of ["failed confirmation", "timed-out confirmation"] as const) {
  it.effect("makes no guess after " + name, () =>
    Effect.gen(function* () {
      const rows = yield* SubscriptionRef.make([checked])

      const backend = setup(
        SubscriptionRef.changes(rows).pipe(Stream.map((todos) => listOf(...todos))),
        () => (name === "failed confirmation" ? Effect.die("offline failure") : Effect.never)
      )

      const play = yield* HtmlPlay.make(
        WebTodosShell.pipe(Component.provide(backend.layer)),
        propsAs(sam)
      )

      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(1)
      yield* SubscriptionRef.set(rows, [])
      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
      yield* TestClock.adjust("2 seconds")
      yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(0)
      assert.strictEqual(backend.calls(), 1)
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
  )
}

it.effect(
  "scheduled ClearTodo reaches the toast through the real watch and delayed History projection",
  () =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock
      const memory = makeInMemory({ now: () => clock.currentTimeMillisUnsafe() })
      const blocked = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()

      const historyStore = Layer.effect(
        HistoryStore,
        Effect.map(HistoryStore, (store) => ({
          ...store,
          save: (entries: Parameters<HistoryStore["Service"]["save"]>[0]) =>
            Effect.gen(function* () {
              if (entries.some((entry) => entry.change === "cleared")) {
                yield* Deferred.succeed(blocked, undefined)
                yield* Deferred.await(release)
              }

              yield* store.save(entries)
            })
        }))
      ).pipe(Layer.provide(HistoryStoreMemory))

      const world = Todos.layer(TodosHandlers.pipe(Layer.provide(historyStore))).pipe(
        Layer.provide(Layer.merge(memory.layer, NotifierNowhere)),
        Layer.provideMerge(SessionLive)
      )

      const base = TodosApi.layerClientInProcess.pipe(
        Layer.provide(Layer.merge(world, sendAs(sam)))
      )

      let client: Client | undefined
      let watches = 0
      let started = 0
      let ended = 0
      const reads: Array<ReadonlyArray<HistoryEntry>> = []

      const boundary = Layer.effect(
        TodosApi.Client,
        Effect.map(TodosApi.Client, (original) => {
          client = original

          return {
            ...original,
            TodoList: {
              ...original.TodoList,
              watch: (...args: Parameters<Client["TodoList"]["watch"]>) =>
                Stream.suspend(() => {
                  watches++

                  return original.TodoList.watch(...args)
                })
            },
            HistoryFeed: {
              ...original.HistoryFeed,
              watch: (...args: Parameters<Client["HistoryFeed"]["watch"]>) =>
                Stream.suspend(() => {
                  started++

                  return original.HistoryFeed.watch(...args).pipe(
                    Stream.ensuring(
                      Effect.sync(() => {
                        ended++
                      })
                    )
                  )
                })
            },
            RecentHistory: Object.assign(
              (...args: Parameters<Client["RecentHistory"]>) =>
                original.RecentHistory(...args).pipe(
                  Effect.tap((page) =>
                    Effect.sync(() => {
                      reads.push(page.entries)
                    })
                  )
                ),
              original.RecentHistory
            )
          }
        })
      ).pipe(Layer.provideMerge(base))

      const backend = Layer.merge(boundary, Layer.succeed(Presence, { watching: Stream.never }))
      const play = yield* HtmlPlay.make(WebTodos.pipe(Component.provide(backend)), propsAs(sam))
      yield* client!.AddTodo({ id: milk.id, title: milk.title }, { consistency: "strong" })
      yield* memory.control.drain
      yield* play.expect(HtmlLocator.role("checkbox", { name: milk.title })).toBeChecked(false)
      yield* client!.MarkTodo({ id: milk.id, done: true }, { consistency: "strong" })
      yield* memory.control.drain
      yield* play.expect(HtmlLocator.role("checkbox", { name: milk.title })).toBeChecked(true)
      assert.strictEqual(started, 0)
      yield* TestClock.adjust("9 seconds")
      yield* play.expect(toast(milk.title)).toHaveCount(0)
      yield* TestClock.adjust("1 second")
      yield* Deferred.await(blocked)
      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
      assert.isAbove(reads.length, 0)
      assert.isDefined(reads[0])
      assert.isFalse(reads[0].some((entry) => entry.change === "cleared"))
      yield* play.expect(toast(milk.title)).toHaveCount(0)
      yield* Deferred.succeed(release, undefined)
      yield* play.expect(toast(milk.title)).toHaveCount(1)
      assert.strictEqual(
        reads.at(-1)!.filter((entry) => entry.change === "cleared" && entry.todoId === milk.id)
          .length,
        1
      )
      assert.isAtMost(reads.length, 4)
      assert.strictEqual(watches, 1)
      assert.strictEqual(started, 1)
      assert.strictEqual(ended, 1)
      assert.deepStrictEqual(memory.control.failures, [])
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect("bounds historical deduplication and pending IDs in inspector snapshots", () =>
  Effect.gen(function* () {
    const many = Array.from({ length: 160 }, (_, index) => ({
      ...checked,
      id: TodoId.make("bounded-" + index)
    }))

    const rows = yield* SubscriptionRef.make(many)

    const backend = setup(
      SubscriptionRef.changes(rows).pipe(Stream.map((todos) => listOf(...todos))),
      () => page()
    )

    const play = yield* HtmlPlay.make(
      WebTodosShell.pipe(Component.provide(backend.layer)),
      propsAs(sam)
    )

    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(160)
    yield* SubscriptionRef.set(rows, [])
    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)

    const decodeFeedback = Schema.decodeUnknownSync(
      Schema.Struct({ seen: Schema.Array(TodoId), pending: Schema.Array(TodoId) })
    )

    const models = play.root
      .log()
      .flatMap((entry) =>
        (entry._tag === "Mounted" || entry._tag === "Update") &&
        entry.path.endsWith("/WebFeedback[]")
          ? [decodeFeedback(entry.model)]
          : []
      )

    assert.isAbove(models.length, 0)
    assert.isTrue(models.every((model) => model.seen.length <= 128 && model.pending.length <= 100))
    assert.strictEqual(models.at(-1)!.seen.length, 128)
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect(
  "route changes, untick/rollback transitions and remount do not request confirmation",
  () =>
    Effect.gen(function* () {
      const rows = yield* SubscriptionRef.make([checked])

      const backend = setup(
        SubscriptionRef.changes(rows).pipe(Stream.map((todos) => listOf(...todos))),
        () => page(cleared())
      )

      const screen = WebTodosShell.pipe(Component.provide(backend.layer))
      const play = yield* HtmlPlay.make(screen, propsAs(sam))
      yield* play.expect(HtmlLocator.role("checkbox")).toBeChecked(true)
      yield* play.click(HtmlLocator.role("tab", { name: "history" }))
      yield* play.expect(Locator.text("nothing yet. add a todo.")).toExist()
      yield* play.click(HtmlLocator.role("tab", { name: "todos" }))
      yield* play.expect(HtmlLocator.role("checkbox")).toBeChecked(true)
      yield* SubscriptionRef.set(rows, [milk])
      yield* play.expect(HtmlLocator.role("checkbox")).toBeChecked(false)
      yield* SubscriptionRef.set(rows, [checked])
      yield* play.expect(HtmlLocator.role("checkbox")).toBeChecked(true)
      yield* SubscriptionRef.set(rows, [milk])
      yield* play.expect(HtmlLocator.role("checkbox")).toBeChecked(false)
      yield* SubscriptionRef.set(rows, [])
      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
      const remounted = yield* HtmlPlay.make(screen, propsAs(sam))
      yield* remounted.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
      yield* remounted.expect(HtmlLocator.role("dialog")).toHaveCount(0)
      assert.strictEqual(backend.calls(), 0)
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect("query failure cancels pending confirmation and recovery starts a new baseline", () =>
  Effect.gen(function* () {
    const frames = yield* Queue.unbounded<ReturnType<typeof listOf> | null>()
    yield* Queue.offer(frames, listOf(checked))
    const gate = yield* Deferred.make<Effect.Success<ReturnType<Client["RecentHistory"]>>>()

    const todos = Stream.fromQueue(frames).pipe(
      Stream.flatMap((frame) => (frame === null ? serverDown : Stream.succeed(frame)))
    )

    const backend = setup(todos, () => Deferred.await(gate))

    const play = yield* HtmlPlay.make(
      WebTodosShell.pipe(Component.provide(backend.layer)),
      propsAs(sam)
    )

    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(1)
    yield* Queue.offer(frames, listOf())
    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
    assert.strictEqual(backend.calls(), 1)
    yield* Queue.offer(frames, null)
    yield* play.expect(Locator.text("can't reach the server. retrying…")).toExist()
    yield* Deferred.succeed(gate, { entries: [cleared()], cursor: null })
    yield* play.expect(toast(milk.title)).toHaveCount(0)
    yield* Queue.offer(frames, listOf())
    yield* TestClock.adjust("2 seconds")
    yield* play.expect(Locator.text("can't reach the server. retrying…")).toHaveCount(0)
    yield* play.expect(toast(milk.title)).toHaveCount(0)
    assert.strictEqual(backend.calls(), 1)
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect("a sweep uses its own toast slot and leaves confirmed Add feedback intact", () =>
  Effect.gen(function* () {
    const rows = yield* SubscriptionRef.make([checked])

    const backend = setup(
      SubscriptionRef.changes(rows).pipe(Stream.map((todos) => listOf(...todos))),
      () => page(cleared())
    )

    const layer = Layer.merge(
      backend.layer,
      TodosUi.AddTodo.toLayer(({ input }) =>
        Effect.succeed({
          commandId: "add",
          reply: undefined,
          receipt: { stream: "Todo/" + input.id, version: 1 },
          commits: []
        })
      )
    )

    const play = yield* HtmlPlay.make(WebTodosShell.pipe(Component.provide(layer)), propsAs(sam))
    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(1)
    yield* play.type(HtmlLocator.role("textbox", { name: "New todo" }), "new todo")
    yield* play.submit(HtmlLocator.role("textbox", { name: "New todo" }))
    yield* play.expect(HtmlLocator.role("dialog", { name: "added new todo" })).toHaveCount(1)
    yield* SubscriptionRef.set(rows, [])
    yield* play.expect(toast(milk.title)).toHaveCount(1)
    yield* play.expect(HtmlLocator.role("dialog", { name: "added new todo" })).toHaveCount(1)
    yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(2)
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)
