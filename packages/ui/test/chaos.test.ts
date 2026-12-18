import { work } from "@todos/domain/List.ts"
import { CommandIdReused } from "@alchemy.run/domain/Command"
import { assert, it } from "@effect/vitest"
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Schema,
  Scope,
  Stream,
  SubscriptionRef
} from "effect"
import { TestClock } from "effect/testing"
import { Query, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { AppRoute } from "../src/logic.ts"
import { ChaosApplication, State } from "../src/chaos.ts"
import {
  lostReplyPlan,
  parseRecording,
  quietPlan,
  samplePlan,
  scenarios
} from "../src/chaos-plan.ts"
import type { Action, Recording } from "../src/chaos-plan.ts"
import { Chaos, ChaosWorldLayer } from "../src/chaos-world.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { allTodos } from "@todos/domain/TodoList.view.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { TodosUi } from "../src/data.ts"

const recording = (...actions: Array<unknown>) =>
  JSON.stringify({
    version: 1,
    steps: actions.map((action) => ({ at: 0, action }))
  })

// InMemory uses its installed MixedScheduler for background progress notifications.
// Wait boundedly for that boundary while keeping domain time under TestClock.
const until = (ready: () => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 200; i++) {
      yield* TestHost.settle

      if (ready()) {
        return
      }

      yield* Clock.Clock.defaultValue().sleep(Duration.millis(5))
    }

    assert.fail("sandbox did not settle within one second")
  })

const draft = HtmlLocator.role("textbox", { name: "New todo" })

const readPanel = Schema.decodeUnknownSync(
  Schema.Struct({ model: Schema.Struct({ state: State, text: Schema.String }) })
)

const panel = (play: { root: { log: () => ReadonlyArray<{ _tag: string; path?: string }> } }) => {
  const entry = [...play.root.log()]
    .reverse()
    .find(
      (row) =>
        (row._tag === "Update" || row._tag === "Mounted") && row.path?.endsWith("/ChaosPanel[]")
    )

  assert.isDefined(entry)

  return readPanel(entry).model
}

// This pinned HtmlPlay does not toggle native details. Model just that
// browser-owned property; all actions still use visible production controls.
const openDetails = (
  play: { root: { all: (locator: Locator.Locator) => ReadonlyArray<TestHost.TestNode> } },
  name: string
) =>
  Effect.sync(() => {
    const node = play.root
      .all(Locator.tag("details"))
      .find(
        (node) =>
          node._tag === "Element" &&
          node.children.some(
            (child) =>
              child._tag === "Element" && child.tag === "summary" && Locator.textOf(child) === name
          )
      )

    if (node?._tag !== "Element") {
      return assert.fail("missing disclosure: " + name)
    }

    node.props.open = true
  })

it.effect(
  "mounted sandbox recovers the exact lost-reply intent with one real added event, then resets",
  () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ChaosApplication, {})
      yield* play
        .expect(Locator.text("The real Todos UI in disposable memory.", { exact: false }))
        .toExist()
      yield* play.type(draft, "sandbox milk")
      yield* play.submit(draft)
      yield* until(() =>
        panel(play).state.trace.some((row) => row.text.includes("no successful reply"))
      )
      const retry = HtmlLocator.role("button", { name: "retry add: sandbox milk" })
      yield* play.expect(retry).toExist()
      yield* play.expect(HtmlLocator.role("checkbox", { name: "sandbox milk" })).toHaveCount(1)
      yield* play.click(HtmlLocator.role("button", { name: "Inspect saved state" }))
      yield* play.expect(Locator.text("1 committed event · 1 saved todo")).toExist()
      const first = panel(play).state.evidence!
      assert.strictEqual(first.history.filter((row) => row.change === "added").length, 1)
      yield* play.type(draft, "preserved draft")
      yield* play.click(retry)
      yield* until(() =>
        panel(play).state.trace.some((row) => row.text.includes("received receipt"))
      )
      yield* play.expect(retry).toHaveCount(0)
      yield* play.expect(HtmlLocator.role("dialog", { name: "added sandbox milk" })).toHaveCount(1)
      yield* play.expect(draft).toHaveValue("preserved draft")
      yield* openDetails(play, "Seed, recording and replay")
      yield* play.click(HtmlLocator.role("button", { name: "export recording" }))
      const recorded = yield* parseRecording(panel(play).text)
      const calls = recorded.steps.flatMap(({ action }) => (action._tag === "Call" ? [action] : []))
      assert.strictEqual(calls.length, 2)
      assert.isDefined(calls[0])
      assert.isDefined(calls[1])
      assert.deepStrictEqual(calls[1].call, calls[0].call)
      const receipts = panel(play).state.trace.filter((row) => row.side === "backend")
      assert.strictEqual(receipts.length, 2)
      assert.isTrue(receipts.every((row) => row.text.endsWith("version 1")))
      assert.isTrue(receipts.every((row) => row.text.includes("returned receipt")))
      yield* play.click(HtmlLocator.role("button", { name: "Inspect saved state" }))
      assert.deepStrictEqual(panel(play).state.evidence, first)
      yield* play.click(HtmlLocator.role("button", { name: "Reset sandbox" }))
      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
      yield* play.expect(draft).toHaveValue("")
      yield* play.click(HtmlLocator.role("button", { name: "Inspect saved state" }))
      yield* play.expect(Locator.text("0 committed events · 0 saved todos")).toExist()
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

const world = Effect.gen(function* () {
  const scope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
  const context = yield* Layer.buildWithScope(ChaosWorldLayer, scope)

  return { lab: Context.get(context, Chaos), scope }
})

const saved = (lab: typeof Chaos.Service) => lab.original.TodoList.get(allTodos)

const add = (lab: typeof Chaos.Service, id: string, title = id, commandId = "command-" + id) =>
  lab.client.AddTodo({ id: TodoId.make(id), title }, { commandId, consistency: "strong" })

const status = (lab: typeof Chaos.Service) => SubscriptionRef.get(lab.state)

it.effect(
  "lost requests and lost replies look uncertain but have different real backend evidence",
  () =>
    Effect.gen(function* () {
      for (const name of ["lost request", "lost reply"] as const) {
        const { lab } = yield* world
        yield* lab.plan(scenarios[name].plan)
        const outcome = yield* add(lab, name).pipe(Effect.exit)
        assert.isTrue(Exit.isFailure(outcome))
        yield* lab.inspect
        assert.strictEqual((yield* status(lab)).evidence!.events, name === "lost request" ? 0 : 1)
        yield* add(lab, name)
        yield* lab.inspect
        assert.strictEqual((yield* status(lab)).evidence!.events, 1)
        assert.strictEqual((yield* saved(lab))!.todos.length, 1)
      }
    }).pipe(Effect.scoped)
)

it.effect(
  "one-shot holds are atomic and independently settle requests and replies out of order",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world
      yield* lab.plan({
        latency: 0,
        rules: [
          { target: "AddTodo", fault: "hold-request" },
          { target: "AddTodo", fault: "hold-reply" }
        ]
      })
      const first = yield* add(lab, "first").pipe(Effect.forkScoped)
      const second = yield* add(lab, "second").pipe(Effect.forkScoped)
      yield* Effect.sleep("1 millis").pipe(
        Effect.provideService(Clock.Clock, Clock.Clock.defaultValue())
      )
      // Await the real commit behind the reply hold without advancing domain time.
      yield* SubscriptionRef.changes(lab.state).pipe(
        Stream.filter((s) => s.pending.length === 2),
        Stream.take(1),
        Stream.runDrain
      )
      assert.deepStrictEqual(
        (yield* saved(lab))!.todos.map((todo) => todo.title),
        ["second"]
      )
      const held = (yield* status(lab)).pending
      assert.isDefined(held[0])
      assert.isDefined(held[1])
      assert.deepStrictEqual(
        held.map((p) => p.stage),
        ["request", "reply"]
      )
      yield* lab.settle(held[1].id, false)
      yield* lab.settle(held[1].id, false)
      yield* parseRecording(yield* lab.export)
      assert.isTrue(Exit.isFailure(yield* Fiber.await(second)))
      yield* lab.settle(held[0].id, true)
      assert.strictEqual((yield* Fiber.join(first)).version, 1)
      assert.deepStrictEqual(
        new Set((yield* saved(lab))!.todos.map((todo) => todo.title)),
        new Set(["first", "second"])
      )
      assert.deepStrictEqual((yield* status(lab)).plan.rules, [])
      assert.deepStrictEqual((yield* status(lab)).pending, [])
    }).pipe(Effect.scoped)
)

it.effect("mounted reversed replies preserve the edited draft and unrelated unresolved Add", () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.make(ChaosApplication, {})
    yield* openDetails(play, "Try another delivery scenario")
    yield* play.click(HtmlLocator.role("button", { name: "reversed replies" }))

    for (const title of ["first", "second"]) {
      yield* play.type(draft, title)
      yield* play.submit(draft)
    }

    yield* until(() => panel(play).state.pending.length === 2)
    const [first, second] = panel(play).state.pending
    assert.isDefined(first)
    assert.isDefined(second)
    yield* play.type(draft, "edited draft")
    yield* play.click(HtmlLocator.role("button", { name: "release " + second.id }))
    yield* play.expect(Locator.text("second: adding…")).toHaveCount(0)
    yield* play.expect(Locator.text("first: adding…")).toExist()
    yield* play.click(HtmlLocator.role("button", { name: "drop " + first.id }))
    const retry = HtmlLocator.role("button", { name: "retry add: first" })
    yield* play.expect(retry).toExist()
    // Hold the retry too, so repeated in-flight retry cannot create another request.
    yield* openDetails(play, "Network and one-shot faults")
    yield* openDetails(play, "Arm a fault for the next Add")
    yield* play.click(HtmlLocator.role("button", { name: "AddTodo hold-reply" }))
    yield* play.click(retry)
    yield* until(() => panel(play).state.pending.length === 1)
    yield* play.expect(retry).toHaveCount(0)
    assert.strictEqual(
      panel(play).state.trace.filter((r) => r.side === "client" && r.text.includes(" AddTodo "))
        .length,
      3
    )
    const retryRequest = panel(play).state.pending[0]
    assert.isDefined(retryRequest)
    yield* play.click(HtmlLocator.role("button", { name: "release " + retryRequest.id }))
    yield* play.expect(draft).toHaveValue("edited draft")
    yield* play.click(HtmlLocator.role("button", { name: "Inspect saved state" }))
    assert.strictEqual(panel(play).state.evidence!.events, 2)
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect(
  "optimistic rollback is labeled simulated and never changes backend ownership or done",
  () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ChaosApplication, {})
      yield* openDetails(play, "Try another delivery scenario")
      yield* play.click(HtmlLocator.role("button", { name: "optimistic rollback" }))
      yield* play.type(draft, "rollback")
      yield* play.submit(draft)
      yield* TestClock.adjust("600 millis")
      yield* until(() => panel(play).state.trace.some((r) => r.text.includes("received receipt")))
      const checkbox = HtmlLocator.role("checkbox", { name: "rollback" })
      yield* play.click(checkbox)
      yield* play.expect(checkbox).toBeChecked(true)
      yield* TestClock.adjust("600 millis")
      yield* play.expect(checkbox).toBeChecked(false)
      yield* play.expect(Locator.text("that one isn't yours")).toExist()
      assert.isTrue(panel(play).state.trace.some((r) => r.text.includes("SIMULATED refusal")))
      yield* play.click(HtmlLocator.role("button", { name: "Inspect saved state" }))
      assert.strictEqual(panel(play).state.evidence!.events, 1)
      assert.strictEqual(panel(play).state.evidence?.todos[0]?.done, false)
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect("duplicate delivery has two genuine version-one receipts and one saved event", () =>
  Effect.gen(function* () {
    const { lab } = yield* world
    yield* lab.plan(scenarios["duplicate delivery"].plan)
    yield* add(lab, "duplicate")
    yield* lab.inspect
    assert.strictEqual((yield* status(lab)).evidence!.events, 1)
    const receipts = (yield* status(lab)).trace.filter((r) => r.side === "backend")
    assert.strictEqual(receipts.length, 2)
    assert.isTrue(receipts.every((r) => r.text.endsWith("version 1")))
  }).pipe(Effect.scoped)
)

it.effect(
  "paused delivery retains the latest snapshot without inventing a committed timeout, then offline reconnects",
  () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ChaosApplication, {})
      yield* openDetails(play, "Network and one-shot faults")
      yield* play.click(HtmlLocator.role("button", { name: "clear armed rules" }))
      yield* play.click(HtmlLocator.role("switch", { name: "pause list delivery" }))
      yield* play.type(draft, "slow view")
      yield* play.submit(draft)
      yield* until(() => panel(play).state.trace.some((r) => r.text.includes("received receipt")))
      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
      yield* play
        .expect(Locator.text("saved; the list was slow to catch up", { exact: false }))
        .toHaveCount(0)
      yield* play.click(HtmlLocator.role("button", { name: "Inspect saved state" }))
      assert.strictEqual(panel(play).state.evidence!.todos.length, 1)
      yield* play.click(HtmlLocator.role("switch", { name: "pause list delivery" }))
      yield* play.expect(HtmlLocator.role("checkbox", { name: "slow view" })).toExist()
      yield* play.click(HtmlLocator.role("switch", { name: "offline" }))
      yield* play.expect(Locator.text("can't reach the server. retrying…")).toExist()
      yield* play.click(HtmlLocator.role("switch", { name: "offline" }))
      yield* TestClock.adjust("2 seconds")
      yield* play.expect(Locator.text("can't reach the server. retrying…")).toHaveCount(0)
      yield* play.expect(HtmlLocator.role("checkbox", { name: "slow view" })).toExist()
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect("fresh worlds isolate data and dispose detached scheduled ClearTodo work", () =>
  Effect.gen(function* () {
    const one = yield* world
    const two = yield* world
    yield* one.lab.plan(quietPlan)
    yield* add(one.lab, "disposable")
    yield* one.lab.client.MarkTodo(
      { id: TodoId.make("disposable"), done: true },
      { commandId: "tick", consistency: "strong" }
    )
    assert.strictEqual((yield* saved(one.lab))?.todos[0]?.done, true)
    assert.deepStrictEqual((yield* saved(two.lab))?.todos ?? [], [])
    // Positive control uses the identical production policy in a world left open.
    yield* two.lab.plan(quietPlan)
    yield* add(two.lab, "positive-control")
    yield* two.lab.client.MarkTodo(
      { id: TodoId.make("positive-control"), done: true },
      { commandId: "tick-control", consistency: "strong" }
    )
    const clock = yield* TestClock.testClockWith(Effect.succeed)

    // No other ten-second sleeps exist here: both real ClearTodo timers are armed.
    for (
      let i = 0;
      i < 200 && clock.stateUnsafe().sleeps.filter(([at]) => at === 10_000).length < 2;
      i++
    ) {
      yield* TestClock.withLive(Effect.sleep("5 millis"))
    }

    assert.strictEqual(clock.stateUnsafe().sleeps.filter(([at]) => at === 10_000).length, 2)
    yield* Scope.close(one.scope, Exit.void)
    assert.strictEqual(clock.stateUnsafe().sleeps.filter(([at]) => at === 10_000).length, 1)
    assert.isTrue(one.lab.counts.disposed)
    assert.strictEqual(one.lab.counts.activeWatches, 0)
    yield* TestClock.adjust("11 seconds")
    // Read the platform's immutable commit count, not a disposed RPC client.
    assert.strictEqual(one.lab.counts.events, 2)
    yield* two.lab.inspect
    assert.strictEqual(two.lab.counts.events, 3)
    assert.deepStrictEqual((yield* saved(two.lab))?.todos ?? [], [])
    assert.strictEqual(
      (yield* two.lab.original.RecentHistory({})).entries.filter(
        (entry) => entry.change === "cleared"
      ).length,
      1
    )
  }).pipe(Effect.scoped)
)

it.effect(
  "Reset cancels held requests, pending latency and finite jitter without reviving old state",
  () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ChaosApplication, {})
      yield* openDetails(play, "Network and one-shot faults")
      yield* play.click(HtmlLocator.role("button", { name: "clear armed rules" }))
      yield* play.type(draft, "scheduled before Reset")
      yield* play.submit(draft)
      yield* until(() =>
        panel(play).state.trace.some((row) => row.text.includes("received receipt"))
      )
      yield* play.click(HtmlLocator.role("checkbox", { name: "scheduled before Reset" }))
      const control = yield* world
      yield* control.lab.plan(quietPlan)
      yield* add(control.lab, "Reset timer control")
      yield* control.lab.client.MarkTodo(
        { id: TodoId.make("Reset timer control"), done: true },
        { commandId: "reset-control-tick", consistency: "strong" }
      )
      const clock = yield* TestClock.testClockWith(Effect.succeed)

      for (
        let i = 0;
        i < 200 && clock.stateUnsafe().sleeps.filter(([at]) => at === 10_000).length < 2;
        i++
      ) {
        yield* TestClock.withLive(Effect.sleep("5 millis"))
      }

      assert.strictEqual(clock.stateUnsafe().sleeps.filter(([at]) => at === 10_000).length, 2)
      yield* openDetails(play, "Arm a fault for the next Add")
      yield* play.click(HtmlLocator.role("button", { name: "AddTodo hold-request" }))
      yield* play.type(draft, "never executed")
      yield* play.submit(draft)
      yield* until(() => panel(play).state.pending.length === 1)
      yield* play.type(HtmlLocator.role("spinbutton", { name: "Steady latency ms" }), "1500")
      yield* play.type(draft, "delayed call")
      yield* play.submit(draft)
      assert.isTrue(panel(play).state.trace.some((row) => row.text.includes("latency 1500ms")))
      assert.strictEqual(panel(play).state.trace.filter((row) => row.side === "backend").length, 2)
      yield* play.click(HtmlLocator.role("button", { name: "3 jittered outages" }))
      yield* play.click(HtmlLocator.role("button", { name: "Reset sandbox" }))
      assert.strictEqual(clock.stateUnsafe().sleeps.filter(([at]) => at === 10_000).length, 1)
      yield* TestClock.adjust("15 seconds")
      assert.strictEqual(control.lab.counts.events, 3)
      assert.strictEqual(
        (yield* control.lab.original.RecentHistory({})).entries.filter(
          (entry) => entry.change === "cleared"
        ).length,
        1
      )
      yield* openDetails(play, "Network and one-shot faults")
      yield* play.expect(Locator.text("Armed: AddTodo drop-reply")).toExist()
      assert.strictEqual(panel(play).state.pending.length, 0)
      assert.isFalse(panel(play).state.offline)
      assert.isFalse(panel(play).state.intermittent)
      yield* play.click(HtmlLocator.role("button", { name: "Inspect saved state" }))
      assert.strictEqual(panel(play).state.evidence!.events, 0)
      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(0)
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect(
  "schema sampling repeats with an explicit seed and imported concrete actions replay held out-of-order delivery",
  () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* samplePlan(17), yield* samplePlan(17))
      const { lab } = yield* world
      yield* lab.plan(scenarios["reversed replies"].plan)
      const first = yield* add(lab, "replay-first").pipe(Effect.forkScoped)
      const second = yield* add(lab, "replay-second").pipe(Effect.forkScoped)
      yield* SubscriptionRef.changes(lab.state).pipe(
        Stream.filter((s) => s.pending.length === 2),
        Stream.take(1),
        Stream.runDrain
      )
      const held = (yield* status(lab)).pending
      assert.isDefined(held[0])
      assert.isDefined(held[1])
      yield* lab.settle(held[1].id, true)
      yield* Fiber.join(second)
      yield* lab.settle(held[0].id, false)
      yield* Fiber.await(first)
      const recording = yield* parseRecording(yield* lab.export)
      assert.strictEqual(recording.steps.filter(({ action }) => action._tag === "Call").length, 2)
      const next = yield* world
      yield* next.lab.replay(recording)
      yield* SubscriptionRef.changes(next.lab.state).pipe(
        Stream.filter((s) => s.pending.length === 0),
        Stream.take(1),
        Stream.runDrain
      )
      yield* next.lab.inspect
      assert.deepStrictEqual((yield* saved(next.lab))!.todos, (yield* saved(lab))!.todos)
      assert.strictEqual((yield* status(next.lab)).evidence!.events, 2)

      const originalReceipts = (yield* status(lab)).trace
        .filter((r) => r.side === "backend")
        .map((r) => r.text)

      const replayReceipts = (yield* status(next.lab)).trace
        .filter((r) => r.side === "backend")
        .map((r) => r.text)

      assert.deepStrictEqual(replayReceipts, originalReceipts)
      assert.deepStrictEqual(JSON.parse(yield* next.lab.export), recording)
    }).pipe(Effect.scoped)
)

it.effect(
  "records concrete jitter delays and finite offline/restore order independently of steady latency",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world
      yield* lab.plan({ latency: 700, rules: [] })
      yield* lab.intermittent
      yield* lab.intermittent
      yield* TestClock.adjust("6 seconds")
      const recording = yield* parseRecording(yield* lab.export)

      const delays = recording.steps.flatMap(({ action }) =>
        action._tag === "Jitter" ? [action.delay] : []
      )

      assert.strictEqual(delays.length, 3)
      assert.isTrue(delays.every((n) => n >= 800 && n <= 1200))
      assert.deepStrictEqual(
        recording.steps.flatMap(({ action }) =>
          action._tag === "Network" ? [action.offline] : []
        ),
        [true, false, true, false, true, false]
      )
      assert.strictEqual((yield* status(lab)).plan.latency, 700)
      assert.isFalse((yield* status(lab)).intermittent)
      assert.isFalse((yield* status(lab)).offline)
    }).pipe(Effect.scoped)
)

it.effect("reports typed recording failures before replay", () =>
  Effect.gen(function* () {
    const call = {
      _tag: "Call",
      id: "one",
      fault: "pass",
      delay: 0,
      call: {
        target: "AddTodo",
        input: { id: "one", title: "Test" },
        commandId: "one",
        consistency: "strong"
      }
    }

    yield* parseRecording(recording(call))

    for (const [text, tag] of [
      ["not JSON", "InvalidRecording"],
      ["界".repeat(22_000), "RecordingTooLarge"],
      [recording(call, call), "InvalidCallIdentity"],
      [recording({ _tag: "Settle", id: "missing", deliver: true }), "InvalidSettlement"]
    ] as const) {
      const error = yield* parseRecording(text).pipe(Effect.flip)
      assert.strictEqual(error._tag, tag)
      assert.isAbove(error.message.length, 0)
    }
  })
)

it.effect("rejects malformed, unbounded or unsafe replay data without executing it", () =>
  Effect.gen(function* () {
    for (const text of [
      "not JSON",
      "x".repeat(65_537),
      "界".repeat(22_000),
      JSON.stringify({ version: 2, steps: [] }),
      JSON.stringify({
        version: 1,
        steps: Array.from({ length: 129 }, () => ({
          at: 0,
          action: { _tag: "Pause", paused: true }
        }))
      }),
      JSON.stringify({
        version: 1,
        steps: [
          { at: 1, action: { _tag: "Pause", paused: true } },
          { at: 0, action: { _tag: "Pause", paused: false } }
        ]
      }),
      JSON.stringify({
        version: 1,
        steps: [{ at: 0, action: { _tag: "Settle", id: "missing", deliver: true } }]
      }),
      JSON.stringify({
        version: 1,
        steps: [{ at: 0, action: { _tag: "fetch", url: "https://invalid.example" } }]
      })
    ]) {
      assert.isTrue(Exit.isFailure(yield* parseRecording(text).pipe(Effect.exit)))
    }

    assert.deepStrictEqual(yield* parseRecording('{"version":1,"steps":[]}'), {
      version: 1,
      steps: []
    })
  }).pipe(Effect.scoped)
)

it.effect("closing a world cancels an actual in-flight latency sleep before execution", () =>
  Effect.gen(function* () {
    const { lab, scope } = yield* world
    yield* lab.plan({ latency: 1500, rules: [] })
    const pending = yield* add(lab, "delayed").pipe(Effect.forkIn(scope))
    yield* SubscriptionRef.changes(lab.state).pipe(
      Stream.filter((s) => s.trace.some((row) => row.text.includes("latency 1500ms"))),
      Stream.take(1),
      Stream.runDrain
    )
    assert.strictEqual(lab.counts.events, 0)
    yield* Scope.close(scope, Exit.void)
    assert.isTrue(Exit.isFailure(yield* Fiber.await(pending)))
    yield* TestClock.adjust("2 seconds")
    assert.strictEqual(lab.counts.events, 0)
  }).pipe(Effect.scoped)
)

it.effect(
  "mounted export/import resets the world and replays concrete calls without inventing UI intents",
  () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ChaosApplication, {})
      yield* play.type(draft, "copied")
      yield* play.submit(draft)
      yield* until(() =>
        panel(play).state.trace.some((r) => r.text.includes("no successful reply"))
      )
      yield* play.click(HtmlLocator.role("button", { name: "retry add: copied" }))
      yield* until(() => panel(play).state.trace.some((r) => r.text.includes("received receipt")))
      yield* openDetails(play, "Seed, recording and replay")
      yield* play.click(HtmlLocator.role("button", { name: "export recording" }))
      const recording = yield* parseRecording(panel(play).text)
      yield* play.click(HtmlLocator.role("button", { name: "reset and replay recording" }))
      yield* until(
        () =>
          panel(play).state.trace.some((r) => r.text.includes("received receipt")) &&
          !panel(play).state.replaying
      )
      yield* play.expect(HtmlLocator.role("checkbox", { name: "copied" })).toHaveCount(1)
      yield* play.expect(HtmlLocator.role("button", { name: "retry add: copied" })).toHaveCount(0)
      yield* play.expect(HtmlLocator.role("dialog", { name: "added copied" })).toHaveCount(0)
      yield* play.expect(draft).toHaveValue("")
      yield* play.click(HtmlLocator.role("button", { name: "Inspect saved state" }))
      assert.strictEqual(panel(play).state.evidence!.events, 1)
      yield* openDetails(play, "Seed, recording and replay")
      yield* play.click(HtmlLocator.role("button", { name: "export recording" }))
      assert.deepStrictEqual(yield* parseRecording(panel(play).text), recording)
      yield* play.type(draft, "fresh after replay")
      yield* play.submit(draft)
      yield* until(
        () =>
          panel(play).state.trace.filter((row) => row.text.includes("received receipt")).length ===
          2
      )
      yield* openDetails(play, "Seed, recording and replay")
      yield* play.click(HtmlLocator.role("button", { name: "export recording" }))
      const extended = yield* parseRecording(panel(play).text)
      const calls = extended.steps.flatMap(({ action }) => (action._tag === "Call" ? [action] : []))
      assert.strictEqual(calls.length, 3)
      assert.isDefined(calls[1])
      assert.isDefined(calls[2])
      assert.strictEqual(calls[2].id, "request-3")
      assert.strictEqual(new Set(calls.map((call) => call.id)).size, 3)
      assert.notStrictEqual(calls[2].call.commandId, calls[1].call.commandId)
      assert.notStrictEqual(calls[2].call.input.id, calls[1].call.input.id)
      const fresh = calls[2].call

      if (fresh.target !== "AddTodo") {
        return assert.fail("expected AddTodo")
      }

      assert.strictEqual(fresh.input.title, "fresh after replay")
      yield* play.type(HtmlLocator.role("spinbutton", { name: "Scenario seed" }), "17")
      yield* play.click(HtmlLocator.role("button", { name: "sample Add plan" }))
      const expected = yield* samplePlan(17)
      assert.deepStrictEqual(panel(play).state.plan, expected)
      yield* openDetails(play, "Network and one-shot faults")
      yield* play
        .expect(HtmlLocator.role("spinbutton", { name: "Steady latency ms" }))
        .toHaveValue(String(expected.latency))
    }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect("bounds the trace and complete recording prefix during a long interaction sequence", () =>
  Effect.gen(function* () {
    const { lab } = yield* world

    for (let i = 0; i < 140; i++) {
      yield* lab.pause(i % 2 === 0)
    }

    assert.strictEqual((yield* status(lab)).trace.length, 80)
    assert.isTrue((yield* status(lab)).recordingFull)
    assert.strictEqual((yield* parseRecording(yield* lab.export)).steps.length, 128)
  }).pipe(Effect.scoped)
)

it.effect(
  "the byte cap preserves a complete importable prefix instead of skipping a large action",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world

      const rules = Array.from({ length: 16 }, () => ({
        target: "AddTodo" as const,
        fault: "hold-reply" as const
      }))

      for (let i = 0; i < 100 && !(yield* status(lab)).recordingFull; i++) {
        yield* lab.plan({ latency: i, rules })
      }

      assert.isTrue((yield* status(lab)).recordingFull)
      const before = yield* parseRecording(yield* lab.export)
      assert.isBelow(before.steps.length, 128)
      yield* lab.pause(true)
      assert.deepStrictEqual(yield* parseRecording(yield* lab.export), before)
    }).pipe(Effect.scoped)
)

it.effect("offline before an armed Mark refusal reports the actual no-answer defect", () =>
  Effect.gen(function* () {
    const { lab } = yield* world
    yield* lab.plan({ latency: 0, rules: [{ target: "MarkTodo", fault: "refuse" }] })
    yield* lab.network(true)

    const exit = yield* lab.client
      .MarkTodo({ id: TodoId.make("offline-mark"), done: true })
      .pipe(Effect.exit)

    if (Exit.isSuccess(exit)) {
      return assert.fail("expected offline failure")
    }

    assert.isTrue(Cause.hasDies(exit.cause))
    assert.strictEqual(Cause.squash(exit.cause), "sandbox offline before execution")
    const trace = (yield* status(lab)).trace
    assert.strictEqual(
      trace.filter((row) => row.side === "client").at(-1)!.text,
      "request-1 no successful reply"
    )
    assert.isFalse(trace.some((row) => row.text.includes("SIMULATED refusal")))
    assert.strictEqual(lab.counts.events, 0)
  }).pipe(Effect.scoped)
)

it.effect(
  "overlapping latency and offline failures remain Unknown while a fired refusal stays Rejected",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world

      const adapter = TodosUi.layer.pipe(
        Layer.provide(Layer.succeed(TodosApi.Client, lab.client)),
        Layer.provide(Query.layer())
      )

      const mark = (id: string) =>
        TodosUi.MarkTodo.make({ input: { id: TodoId.make(id), done: true } }).effect.pipe(
          Effect.flip,
          Effect.provide(adapter)
        )

      yield* lab.plan({
        latency: 100,
        rules: [
          { target: "MarkTodo", fault: "refuse" },
          { target: "MarkTodo", fault: "refuse" }
        ]
      })
      const first = yield* mark("first").pipe(Effect.forkScoped)
      const second = yield* mark("second").pipe(Effect.forkScoped)
      yield* SubscriptionRef.changes(lab.state).pipe(
        Stream.filter((s) => s.trace.filter((r) => r.text.includes("latency 100ms")).length === 2),
        Stream.take(1),
        Stream.runDrain
      )
      yield* lab.network(true)
      yield* TestClock.adjust("100 millis")
      assert.strictEqual((yield* Fiber.join(first))._tag, "Unknown")
      assert.strictEqual((yield* Fiber.join(second))._tag, "Unknown")
      assert.isFalse(
        (yield* status(lab)).trace.some(
          (row) => row.text.includes("simulated refusal") || row.text.includes("SIMULATED")
        )
      )
      yield* lab.network(false)
      yield* lab.plan({ latency: 0, rules: [{ target: "MarkTodo", fault: "refuse" }] })
      const refused = yield* mark("simulated")

      if (refused._tag !== "Rejected") {
        return assert.fail("expected typed rejection")
      }

      assert.strictEqual(refused.rejection._tag, "NotYours")
      assert.include((yield* status(lab)).trace.at(-1)!.text, "received simulated refusal")
      yield* lab.plan(quietPlan)
      const real = yield* mark("missing")

      if (real._tag !== "Rejected") {
        return assert.fail("expected real typed rejection")
      }

      assert.strictEqual(real.rejection._tag, "TodoNotFound")
      assert.include((yield* status(lab)).trace.at(-1)!.text, "received typed failure TodoNotFound")
      assert.strictEqual(lab.counts.events, 0)
    }).pipe(Effect.scoped)
)

it.effect(
  "interrupting an armed refusal during latency reports cancellation without injection",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world
      yield* lab.plan({ latency: 500, rules: [{ target: "MarkTodo", fault: "refuse" }] })

      const pending = yield* lab.client
        .MarkTodo({ id: TodoId.make("cancel"), done: true })
        .pipe(Effect.forkScoped)

      yield* SubscriptionRef.changes(lab.state).pipe(
        Stream.filter((s) => s.trace.some((row) => row.text.includes("latency 500ms"))),
        Stream.take(1),
        Stream.runDrain
      )
      yield* Fiber.interrupt(pending)
      assert.include((yield* status(lab)).trace.at(-1)!.text, "canceled")
      assert.isFalse(
        (yield* status(lab)).trace.some(
          (row) => row.text.includes("simulated refusal") || row.text.includes("SIMULATED")
        )
      )
    }).pipe(Effect.scoped)
)

const replayCall = (
  id: string,
  title: string,
  fault: Extract<Action, { _tag: "Call" }>["fault"] = "pass",
  delay = 0
) => ({
  at: 0,
  action: {
    _tag: "Call" as const,
    id,
    call: {
      target: "AddTodo" as const,
      input: { id: TodoId.make(title), title },
      commandId: "recorded-" + title,
      consistency: "strong" as const
    },
    fault,
    delay
  }
})

it.effect(
  "same-timestamp playback claims its plan before a later plan and waits for runnable completion",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world

      const recording: Recording = {
        version: 1,
        steps: [
          { at: 0, action: { _tag: "Plan", plan: quietPlan } },
          replayCall("request-1", "first-slot", "pass", 200),
          { at: 0, action: { _tag: "Plan", plan: lostReplyPlan } }
        ]
      }

      const run = yield* lab.replay(recording).pipe(Effect.forkScoped)
      yield* SubscriptionRef.changes(lab.state).pipe(
        Stream.filter((s) => s.trace.some((r) => r.text.includes("latency 200ms"))),
        Stream.take(1),
        Stream.runDrain
      )
      yield* TestHost.settle
      assert.deepStrictEqual((yield* status(lab)).plan.rules, lostReplyPlan.rules)
      assert.isTrue((yield* status(lab)).replaying)
      yield* TestClock.adjust("200 millis")
      yield* Fiber.join(run)
      assert.strictEqual((yield* status(lab)).evidence!.events, 1)
      assert.isTrue((yield* status(lab)).trace.some((r) => r.text.includes("received receipt")))
      const next = yield* add(lab, "new-live").pipe(Effect.exit)
      assert.isTrue(Exit.isFailure(next))
      const exported = yield* parseRecording(yield* lab.export)
      const calls = exported.steps.flatMap(({ action }) => (action._tag === "Call" ? [action] : []))
      assert.deepStrictEqual(
        calls.map((call) => call.id),
        ["request-1", "request-2"]
      )
      assert.isDefined(calls[1])
      assert.strictEqual(calls[1].fault, "drop-reply")
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect(
  "a same-timestamp offline action follows admission instead of suppressing a sent request",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world
      yield* lab.replay({
        version: 1,
        steps: [
          { at: 0, action: { _tag: "Plan", plan: quietPlan } },
          replayCall("request-1", "sent-before-offline"),
          { at: 0, action: { _tag: "Network", offline: true } }
        ]
      })
      assert.strictEqual((yield* status(lab)).evidence!.events, 1)
      assert.strictEqual((yield* saved(lab))?.todos[0]?.title, "sent-before-offline")
      assert.include(
        (yield* status(lab)).trace.filter((row) => row.side === "client").at(-1)!.text,
        "no successful reply"
      )
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect("replay completion and final evidence wait for the actual delayed last receipt", () =>
  Effect.gen(function* () {
    const { lab } = yield* world
    const committed = yield* Deferred.make<void>()
    const deliver = yield* Deferred.make<void>()
    const returned = yield* Deferred.make<void>()
    const original = lab.original.AddTodo
    Object.assign(lab.original, {
      AddTodo: (...args: Parameters<typeof original>) =>
        original(...args).pipe(
          Effect.tap(() => Deferred.succeed(committed, undefined)),
          Effect.tap(() => Deferred.await(deliver))
        )
    })

    const run = yield* lab
      .replay({ version: 1, steps: [replayCall("request-1", "delayed-receipt")] })
      .pipe(
        Effect.tap(() => Deferred.succeed(returned, undefined)),
        Effect.forkScoped
      )

    yield* Deferred.await(committed)
    yield* TestHost.settle
    assert.isFalse(yield* Deferred.isDone(returned))
    assert.isTrue((yield* status(lab)).replaying)
    assert.isNull((yield* status(lab)).evidence)
    yield* Deferred.succeed(deliver, undefined)
    yield* Fiber.join(run)
    assert.isFalse((yield* status(lab)).replaying)
    assert.strictEqual((yield* status(lab)).evidence!.events, 1)
    assert.isTrue((yield* status(lab)).trace.some((r) => r.text.includes("received receipt")))
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect("unresolved replay holds remain interactive while other runnable calls finish", () =>
  Effect.gen(function* () {
    const { lab } = yield* world

    const run = yield* lab
      .replay({
        version: 1,
        steps: [
          replayCall("request-1", "parked", "hold-request"),
          replayCall("request-2", "runnable", "pass", 50)
        ]
      })
      .pipe(Effect.forkScoped)

    yield* SubscriptionRef.changes(lab.state).pipe(
      Stream.filter((s) => s.trace.some((row) => row.text.includes("latency 50ms"))),
      Stream.take(1),
      Stream.runDrain
    )
    yield* TestHost.settle
    yield* TestClock.adjust("50 millis")
    yield* Fiber.join(run)
    const state = yield* status(lab)
    assert.isFalse(state.replaying)
    assert.deepStrictEqual(
      state.pending.map((p) => p.id),
      ["request-1"]
    )
    assert.strictEqual(state.evidence!.events, 1)
    assert.deepStrictEqual(
      state.evidence!.todos.map((row) => row.title),
      ["runnable"]
    )
    yield* lab.settle("request-1", true)
    yield* SubscriptionRef.changes(lab.state).pipe(
      Stream.filter((s) => s.trace.some((r) => r.text === "request-1 received receipt version 1")),
      Stream.take(1),
      Stream.runDrain
    )
    assert.strictEqual((yield* saved(lab))!.todos.length, 2)
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect(
  "final replay evidence includes eventual Mark reactions without advancing future clear time",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world
      const id = TodoId.make("eventual replay")
      yield* lab.replay({
        version: 1,
        steps: [
          replayCall("request-1", id),
          {
            at: 0,
            action: {
              _tag: "Call",
              id: "request-2",
              call: {
                target: "MarkTodo",
                input: { id, done: true },
                commandId: "eventual mark",
                consistency: "eventual"
              },
              fault: "pass",
              delay: 0
            }
          }
        ]
      })
      const evidence = (yield* status(lab)).evidence!
      assert.strictEqual(evidence.events, 2)
      assert.strictEqual(evidence?.todos[0]?.done, true)
      assert.deepStrictEqual(
        evidence.history.map((row) => row.change),
        ["ticked off", "added"]
      )
      const clock = yield* TestClock.testClockWith(Effect.succeed)
      // The detached ClearTodo timer registers after the event is committed.
      yield* until(() => clock.stateUnsafe().sleeps.some(([at]) => at === 10_000))
      assert.strictEqual(clock.currentTimeMillisUnsafe(), 0)
      assert.strictEqual(clock.stateUnsafe().sleeps.filter(([at]) => at === 10_000).length, 1)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
)

it.effect(
  "cross-list retry returns the original receipt with one Home event, and new Work intent is independent",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world
      const id = TodoId.make("original-home")
      const original = { id, title: "Home intent" }
      const options = { commandId: "home-identity", consistency: "strong" as const }
      assert.isTrue(Exit.isFailure(yield* lab.client.AddTodo(original, options).pipe(Effect.exit)))
      const receipt = yield* lab.original.AddTodo(original, options)
      const retried = yield* lab.client.AddTodo(original, options)
      assert.deepStrictEqual(retried, receipt)
      assert.strictEqual(receipt.version, 1)
      assert.instanceOf(
        yield* lab.client.AddTodo({ ...original, list: work }, options).pipe(Effect.flip),
        CommandIdReused
      )
      yield* lab.inspect
      const first = (yield* status(lab)).evidence!
      assert.strictEqual(first.events, 1)
      assert.deepStrictEqual(
        first.todos.map((todo) => todo.id),
        [id]
      )
      assert.deepStrictEqual(first.work.todos, [])
      yield* lab.client.AddTodo(
        { id: TodoId.make("new-work"), title: "Home intent", list: work },
        { commandId: "new-identity", consistency: "strong" }
      )
      yield* lab.inspect
      const next = (yield* status(lab)).evidence!
      assert.strictEqual(next.events, 2)
      assert.strictEqual(next.todos.length, 1)
      assert.strictEqual(next.work.todos.length, 1)
    }).pipe(Effect.scoped)
)

it.effect(
  "offline moves never execute or append an event and can be intentionally sent after restore",
  () =>
    Effect.gen(function* () {
      const { lab } = yield* world
      yield* lab.plan(quietPlan)
      const id = TodoId.make("offline-move")
      yield* lab.client.AddTodo({ id, title: "stay Home" }, { consistency: "strong" })
      yield* lab.network(true)
      assert.isTrue(
        Exit.isFailure(
          yield* lab.client.MoveTodo({ id, to: work }, { consistency: "strong" }).pipe(Effect.exit)
        )
      )
      assert.strictEqual(lab.counts.events, 1)
      assert.strictEqual((yield* lab.original.TodoList.get(allTodos))!.todos.length, 1)
      assert.strictEqual((yield* lab.original.TodoList.get(work))?.todos.length ?? 0, 0)
      yield* lab.network(false)
      yield* lab.client.MoveTodo({ id, to: work }, { consistency: "strong" })
      assert.strictEqual(lab.counts.events, 2)
      const exported = yield* parseRecording(yield* lab.export)
      assert.deepStrictEqual(
        exported.steps
          .filter((step) => step.action._tag === "Call")
          .map((step) => (step.action._tag === "Call" ? step.action.call.target : "")),
        ["AddTodo"]
      )
    }).pipe(Effect.scoped)
)
