import { assert, it } from "@effect/vitest"
import {
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Schema,
  Scope,
  SubscriptionRef
} from "effect"
import { AtomRegistry } from "effect/reactivity"
import type { MessageLog } from "effect/ui"
import { Component, Router } from "effect/ui"
import { Html } from "effect/ui/html"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { TestClock } from "effect/testing"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { ChaosAtomsLayer } from "../src/chaos-atoms.ts"
import { Chaos, ChaosWorldLayer } from "../src/chaos-world.ts"
import { AtomDemoReaders } from "../src/atom-example.ts"
import { ChaosApplication } from "../src/chaos.ts"
import { AppRoute } from "../src/logic.ts"
import { quietPlan } from "../src/chaos-plan.ts"

const until = (ready: () => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 200; i++) {
      yield* TestHost.settle

      if (ready()) {
        return
      }

      yield* Clock.Clock.defaultValue().sleep(Duration.millis(5))
    }

    assert.fail("reactive readers did not settle within one second")
  })

const makeWorld = Effect.gen(function* () {
  const scope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))

  const ctx = yield* Layer.buildWithScope(
    ChaosAtomsLayer.pipe(
      Layer.provideMerge(ChaosWorldLayer),
      Layer.provideMerge(AtomRegistry.layer)
    ),
    scope
  )

  return {
    ctx,
    scope,
    world: Context.get(ctx, Chaos),
    registry: Context.get(ctx, AtomRegistry.AtomRegistry)
  }
})

const Readers = Html.component({
  name: "ActualAtomReaders",
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div(
      AtomDemoReaders.controls(h, {}),
      AtomDemoReaders.count(h, {}),
      AtomDemoReaders.held(h, {}),
      AtomDemoReaders.trace(h, {})
    )
})

const observedSecondCommit = Schema.is(
  Schema.Struct({ state: Schema.Struct({ observedCommit: Schema.Literal(2) }) })
)

const shared = (play: { root: { log(): ReadonlyArray<MessageLog.Entry> } }, name: string) =>
  play.root
    .log()
    .filter(
      (row): row is MessageLog.Update =>
        row._tag === "Update" &&
        row.source._tag === "Shared" &&
        row.path.endsWith("/" + name + "[]")
    )

const draft = HtmlLocator.role("textbox", { name: "New todo" })

const add = (world: typeof Chaos.Service, id: string, key = id) =>
  world.client.AddTodo(
    { id: TodoId.make(id), title: id },
    { commandId: key, consistency: "strong" }
  )

it.effect(
  "actual UiAtom readers mount with the world's current values and share one ref subscription",
  () =>
    Effect.gen(function* () {
      const one = yield* makeWorld

      const play = yield* HtmlPlay.make(
        Readers.pipe(Component.provide(Layer.succeedContext(one.ctx))),
        {}
      )

      yield* play.expect(Locator.text("Armed: drop-reply")).toExist()
      yield* play.expect(Locator.text("0 held deliveries")).toExist()
      assert.strictEqual(one.world.state.pubsub.subscribers.size, 1)
      assert.isAbove(one.registry.getNodes().size, 0)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect(
  "trace churn and its local filter do not notify plan, held-list or derived-count readers",
  () =>
    Effect.gen(function* () {
      const one = yield* makeWorld

      const play = yield* HtmlPlay.make(
        Readers.pipe(Component.provide(Layer.succeedContext(one.ctx))),
        {}
      )

      yield* one.world.plan(quietPlan)
      yield* until(() => shared(play, "AtomDemoControls").length > 0)

      const before = ["AtomDemoControls", "AtomDemoHeld", "AtomDemoCount"].map(
        (name) => shared(play, name).length
      )

      const traces = shared(play, "AtomDemoTrace").length

      for (let i = 0; i < 20; i++) {
        yield* one.world.tracePlan
      }

      yield* until(() => {
        const updates = shared(play, "AtomDemoTrace")
        const trace = updates.at(-1)?.shared?.trace

        return updates.length > traces && Array.isArray(trace) && trace.length === 21
      })
      assert.deepStrictEqual(
        ["AtomDemoControls", "AtomDemoHeld", "AtomDemoCount"].map(
          (name) => shared(play, name).length
        ),
        before
      )
      const state = yield* SubscriptionRef.get(one.world.state)
      assert.isFalse(state.paused)
      assert.deepStrictEqual(state.plan, quietPlan)
      assert.isTrue(state.trace.slice(1).every((row) => row.text.startsWith("current plan ")))
      yield* play.click(HtmlLocator.role("button", { name: "trace backend" }))
      yield* play
        .expect(
          Locator.tag("code").pipe(Locator.and(Locator.text("current plan ", { exact: false })))
        )
        .toHaveCount(0)
      assert.deepStrictEqual(
        ["AtomDemoControls", "AtomDemoHeld", "AtomDemoCount"].map(
          (name) => shared(play, name).length
        ),
        before
      )

      const traceModel = play.root
        .log()
        .findLast((row) => row._tag === "Update" && row.path.endsWith("/AtomDemoTrace[]"))

      if (traceModel?._tag !== "Update") {
        assert.fail("No trace update")
      }

      assert.deepStrictEqual(traceModel.model, { filter: "backend" })
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect(
  "held rows and their derived count react to real pending requests and independent releases",
  () =>
    Effect.gen(function* () {
      const one = yield* makeWorld

      const play = yield* HtmlPlay.make(
        Readers.pipe(Component.provide(Layer.succeedContext(one.ctx))),
        {}
      )

      yield* one.world.plan({
        latency: 0,
        rules: [
          { target: "AddTodo", fault: "hold-request" },
          { target: "AddTodo", fault: "hold-request" }
        ]
      })
      const first = yield* add(one.world, "atom first").pipe(Effect.forkIn(one.scope))
      const second = yield* add(one.world, "atom second").pipe(Effect.forkIn(one.scope))
      yield* until(() => shared(play, "AtomDemoCount").at(-1)?.shared?.count === 2)
      yield* play.expect(Locator.text("2 held deliveries")).toExist()
      const held = (yield* SubscriptionRef.get(one.world.state)).pending
      assert.isDefined(held[0])
      assert.isDefined(held[1])
      yield* play.click(HtmlLocator.role("button", { name: "release " + held[1].id }))
      yield* Fiber.join(second)
      yield* until(() => shared(play, "AtomDemoCount").at(-1)?.shared?.count === 1)
      yield* play.expect(HtmlLocator.role("button", { name: "release " + held[0].id })).toExist()
      yield* play.click(HtmlLocator.role("button", { name: "release " + held[0].id }))
      yield* Fiber.join(first)
      yield* until(() => shared(play, "AtomDemoCount").at(-1)?.shared?.count === 0)
      assert.strictEqual(one.world.counts.events, 2)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect(
  "two registries using the same atom definitions keep worlds and notifications separate",
  () =>
    Effect.gen(function* () {
      const one = yield* makeWorld
      const two = yield* makeWorld
      assert.notStrictEqual(one.registry, two.registry)

      const first = yield* HtmlPlay.make(
        Readers.pipe(Component.provide(Layer.succeedContext(one.ctx))),
        {}
      )

      const second = yield* HtmlPlay.make(
        Readers.pipe(Component.provide(Layer.succeedContext(two.ctx))),
        {}
      )

      yield* one.world.plan(quietPlan)
      yield* until(() => shared(first, "AtomDemoControls").length > 0)
      yield* first.expect(Locator.text("Armed: none")).toExist()
      yield* second.expect(Locator.text("Armed: drop-reply")).toExist()
      assert.strictEqual(shared(second, "AtomDemoControls").length, 0)
      assert.strictEqual(shared(second, "AtomDemoTrace").length, 0)
      assert.strictEqual(one.world.state.pubsub.subscribers.size, 1)
      assert.strictEqual(two.world.state.pubsub.subscribers.size, 1)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect("closing the world disposes registry nodes and the bridge subscription", () =>
  Effect.gen(function* () {
    const one = yield* makeWorld
    const ui = yield* Scope.make()
    yield* HtmlPlay.make(Readers.pipe(Component.provide(Layer.succeedContext(one.ctx))), {}).pipe(
      Effect.provideService(Scope.Scope, ui)
    )
    assert.strictEqual(one.world.state.pubsub.subscribers.size, 1)
    yield* Scope.close(ui, Exit.void)
    yield* Scope.close(one.scope, Exit.void)
    yield* until(() => one.world.state.pubsub.subscribers.size === 0)
    assert.strictEqual(one.registry.getNodes().size, 0)
    assert.isTrue(one.world.counts.disposed)
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect(
  "freshness ignores duplicate receipts and failures but observes a committed lost reply without hidden reads",
  () =>
    Effect.gen(function* () {
      const one = yield* makeWorld
      yield* one.world.plan(quietPlan)
      let reads = 0
      const get = one.world.original.TodoList.get
      const history = one.world.original.RecentHistory
      Object.assign(one.world.original.TodoList, {
        get: (...args: Parameters<typeof get>) => {
          reads++

          return get(...args)
        }
      })
      Object.assign(one.world.original, {
        RecentHistory: Object.assign((...args: Parameters<typeof history>) => {
          reads++

          return history(...args)
        }, history)
      })
      const receipt = yield* add(one.world, "same add", "stable")
      yield* until(() => SubscriptionRef.getUnsafe(one.world.state).observedCommit === 1)
      assert.strictEqual(reads, 0)
      yield* one.world.inspect
      const inspected = SubscriptionRef.getUnsafe(one.world.state)
      assert.strictEqual(reads, 4)
      assert.strictEqual(inspected.inspectedAtCommit, 1)
      assert.deepStrictEqual(yield* add(one.world, "same add", "stable"), receipt)
      yield* one.world.plan({ latency: 0, rules: [{ target: "MarkTodo", fault: "refuse" }] })
      yield* one.world.client
        .MarkTodo({ id: TodoId.make("same add"), done: true })
        .pipe(Effect.exit)
      const current = SubscriptionRef.getUnsafe(one.world.state)
      assert.strictEqual(current.observedCommit, current.inspectedAtCommit)
      assert.strictEqual(current.evidence, inspected.evidence)
      assert.strictEqual(reads, 4)
      yield* one.world.plan({ latency: 0, rules: [{ target: "AddTodo", fault: "drop-reply" }] })
      assert.isTrue(Exit.isFailure(yield* add(one.world, "new committed add").pipe(Effect.exit)))
      yield* until(() => SubscriptionRef.getUnsafe(one.world.state).observedCommit === 2)
      assert.strictEqual(SubscriptionRef.getUnsafe(one.world.state).evidence, inspected.evidence)
      assert.strictEqual(reads, 4)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect(
  "scheduled ClearTodo invalidates inspected evidence through the real projection without a UI command or read",
  () =>
    Effect.gen(function* () {
      const one = yield* makeWorld
      yield* one.world.plan(quietPlan)
      yield* add(one.world, "sweep atom")
      yield* one.world.client.MarkTodo(
        { id: TodoId.make("sweep atom"), done: true },
        { consistency: "strong" }
      )
      yield* until(() => SubscriptionRef.getUnsafe(one.world.state).observedCommit === 2)
      yield* one.world.inspect
      const inspected = SubscriptionRef.getUnsafe(one.world.state)
      assert.strictEqual(inspected.inspectedAtCommit, 2)
      let reads = 0
      const get = one.world.original.TodoList.get
      const history = one.world.original.RecentHistory
      Object.assign(one.world.original.TodoList, {
        get: (...args: Parameters<typeof get>) => {
          reads++

          return get(...args)
        }
      })
      Object.assign(one.world.original, {
        RecentHistory: Object.assign((...args: Parameters<typeof history>) => {
          reads++

          return history(...args)
        }, history)
      })
      const clock = yield* TestClock.testClockWith(Effect.succeed)
      yield* until(() => clock.stateUnsafe().sleeps.some(([at]) => at === 10_000))
      yield* TestClock.adjust("10 seconds")
      yield* until(() => SubscriptionRef.getUnsafe(one.world.state).observedCommit === 3)
      assert.strictEqual(one.world.counts.events, 3)
      assert.strictEqual(SubscriptionRef.getUnsafe(one.world.state).evidence, inspected.evidence)
      assert.strictEqual(reads, 0)
      yield* one.world.inspect
      const refreshed = SubscriptionRef.getUnsafe(one.world.state)
      assert.strictEqual(reads, 4)
      assert.strictEqual(refreshed.inspectedAtCommit, 3)
      assert.deepStrictEqual(refreshed.evidence!.todos, [])
      assert.strictEqual(
        refreshed.evidence!.history.filter((row) => row.change === "cleared").length,
        1
      )
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect(
  "the existing chaos inspector UI shows a commit hint without asserting snapshot data differs",
  () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ChaosApplication, {})
      yield* play.type(draft, "visible freshness")
      yield* play.submit(draft)
      const retry = HtmlLocator.role("button", { name: "retry add: visible freshness" })
      yield* until(() =>
        play.root
          .log()
          .some(
            (row) =>
              row._tag === "Update" && JSON.stringify(row.message).includes("no successful reply")
          )
      )
      yield* play.click(HtmlLocator.role("button", { name: "Inspect saved state" }))
      yield* play
        .expect(Locator.text("No newer commits observed since inspection began."))
        .toExist()
      yield* play.click(retry)
      yield* until(() =>
        play.root
          .log()
          .some(
            (row) =>
              row._tag === "Update" && JSON.stringify(row.message).includes("received receipt")
          )
      )
      yield* play
        .expect(Locator.text("No newer commits observed since inspection began."))
        .toExist()
      yield* play.type(draft, "later add")
      yield* play.submit(draft)
      yield* until(() =>
        play.root.log().some((row) => row._tag === "Update" && observedSecondCommit(row.model))
      )
      yield* play
        .expect(Locator.text("Newer commits observed. Inspect again for current evidence."))
        .toExist()
      yield* play.expect(Locator.text("1 committed event · 1 saved todo")).toExist()
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)
