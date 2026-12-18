// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"disableCSSFileLoading":true,"disableJavaScriptFileLoading":true,"disableJavaScriptEvaluation":true,"handleDisabledFileLoadingAsSuccess":true}}
import { expectLesson } from "./learning-assertions.ts"
import { atomsLesson } from "../src/learning/atoms.ts"
import { chaosLesson } from "../src/learning/labs.ts"
import { elementOf } from "./dom.ts"
import { assert, it } from "@effect/vitest"
import { afterEach, beforeEach, vi } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { Context, Effect, Fiber, Layer, Logger, Schema, SubscriptionRef } from "effect"
import { MessageLog, Router } from "effect/ui"
import { AtomRegistry } from "effect/reactivity"
import { BrowserHost, Html } from "effect/ui/html"
import { HtmlLocator } from "effect/ui/html/testing"
import { make as makeInspectorHistory } from "../../../node_modules/@effect/ui-devtools/dist/internal/history.js"
import { AppRoute } from "../src/logic.ts"
import { ChaosApplication, State } from "../src/chaos.ts"
import { Chaos, ChaosWorldLayer } from "../src/chaos-world.ts"
import { AtomDemoReaders } from "../src/atom-example.ts"
import { ChaosReads, ChaosAtomsLayer } from "../src/chaos-atoms.ts"
import { buildWeb } from "../src/build-web.ts"

let requests = 0

beforeEach(() => {
  requests = 0
  document.body.innerHTML = '<div id="cases"></div>'
  window.history.replaceState(null, "", "/cases?chaos=1")
  vi.stubGlobal("fetch", () => {
    requests++
    throw new Error("sandbox attempted fetch")
  })
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor() {
        requests++
        throw new Error("sandbox attempted WebSocket")
      }
    }
  )
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      constructor() {
        requests++
        throw new Error("sandbox attempted XHR")
      }
    }
  )
})

afterEach(() => vi.unstubAllGlobals())

const readPanel = Schema.decodeUnknownSync(
  Schema.Struct({ model: Schema.Struct({ state: State }) })
)

const wait = (check: () => void) => Effect.promise(() => vi.waitFor(check))

const role = (root: HTMLElement, role: Parameters<typeof HtmlLocator.role>[0], name: string) =>
  HtmlLocator.getByRole(root, role, { name })

const add = (root: HTMLElement, title: string) => {
  const input = elementOf(role(root, "textbox", "New todo"), HTMLInputElement)
  HtmlLocator.type(input, title)
  HtmlLocator.submit(input.closest("form")!)
}

it.live(
  "runs the actual cases browser bundle as a mounted, network-free sandbox with working retry and reset",
  () =>
    Effect.gen(function* () {
      const directory = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "chaos-browser-")))
      yield* Effect.addFinalizer(() =>
        Effect.promise(() => rm(directory, { recursive: true, force: true }))
      )
      yield* Effect.promise(() => buildWeb(directory))
      // Node 24 loads the emitted ESM natively, without Vite transforming the bundle again.
      const built = createRequire(import.meta.url)(join(directory, "cases.js"))
      yield* Effect.addFinalizer(() => Fiber.interrupt(built.runningCases))
      const root = document.getElementById("cases")!
      yield* wait(() => assert.exists(role(root, "textbox", "New todo")))
      assert.strictEqual(
        root
          .querySelector('nav[aria-label="App navigation"] a[aria-current="page"]')
          ?.textContent?.trim(),
        "Chaos"
      )
      assert.strictEqual(document.title, "Chaos · effect todos")
      expectLesson(root, chaosLesson)
      const longTitle = "x".repeat(80)
      add(root, longTitle)
      yield* wait(() => assert.exists(role(root, "button", "retry add: " + longTitle)))
      assert.strictEqual(HtmlLocator.queryAllByRole(root, "checkbox").length, 1)
      assert.strictEqual(
        role(root, "button", "retry add: " + longTitle).textContent,
        "retry add: " + longTitle
      )
      assert.isTrue(role(root, "button", "retry add: " + longTitle).classList.contains("retry-add"))
      HtmlLocator.click(role(root, "button", "Inspect saved state"))
      yield* wait(() => assert.include(root.textContent, "1 committed event · 1 saved todo"))
      HtmlLocator.click(role(root, "button", "retry add: " + longTitle))
      yield* wait(() => assert.exists(role(root, "dialog", "added " + longTitle)))
      HtmlLocator.click(role(root, "button", "Reset sandbox"))
      yield* wait(() => assert.strictEqual(HtmlLocator.queryAllByRole(root, "checkbox").length, 0))
      HtmlLocator.click(role(root, "button", "Inspect saved state"))
      yield* wait(() => assert.include(root.textContent, "0 committed events · 0 saved todos"))
      assert.strictEqual(requests, 0)
    }).pipe(Effect.scoped)
)

it.live(
  "real inspector frozen paint reconstructs distinct sandbox states without faults, subscriptions or writes",
  () =>
    Effect.gen(function* () {
      const history = makeInspectorHistory(1000)
      const entries: Array<MessageLog.Entry> = []
      let controlled: BrowserHost.Controllable | undefined
      const root = document.getElementById("cases")!
      yield* BrowserHost.mountEffect(ChaosApplication, {}, root).pipe(
        Effect.provideService(MessageLog.MessageLog, {
          enabled: true,
          record: (entry) => {
            entries.push(entry)
            history.record(entry)
          }
        }),
        Effect.provideService(BrowserHost.Controllables, {
          register: (value) => {
            controlled = value

            return () => {}
          }
        })
      )
      yield* wait(() => assert.exists(role(root, "textbox", "New todo")))

      const initial = entries.find(
        (e) => e._tag === "Mounted" && e.path.endsWith("/TodoApp[]")
      )!.seq

      add(root, "frozen first")
      yield* wait(() => assert.exists(role(root, "button", "retry add: frozen first")))

      const first = entries.at(-1)!.seq

      elementOf(
        Array.from(root.querySelectorAll("details")).find(
          (node) => node.querySelector("summary")?.textContent === "Try another delivery scenario"
        ),
        HTMLDetailsElement
      ).open = true
      HtmlLocator.click(role(root, "button", "reversed replies"))
      // Wait for the plan's observed state before the next action.
      yield* wait(() => assert.include(root.textContent, "AddTodo hold-reply → AddTodo hold-reply"))
      add(root, "frozen second")
      yield* wait(() => assert.include(root.textContent, "holding reply"))
      const second = entries.at(-1)!.seq

      const panelState = () => {
        const e = [...entries]
          .reverse()
          .find(
            (e) => (e._tag === "Update" || e._tag === "Mounted") && e.path.endsWith("/ChaosPanel[]")
          )!

        return readPanel(e).model.state
      }

      const before = JSON.stringify(panelState())
      const count = entries.length

      for (const [seq, expected] of [
        [initial, 0],
        [first, 1],
        [second, 2],
        [first, 1]
      ] as const) {
        const frame = history.at(controlled!.session, seq)!
        assert.isFunction(frame)
        const painted = yield* controlled!.pause(frame)
        assert.deepStrictEqual(painted.fallbacks, [])
        assert.deepStrictEqual(painted.fellBack, [])
        const frozen = elementOf(root.nextElementSibling, HTMLElement)
        assert.strictEqual(frozen.querySelectorAll('[role="checkbox"]').length, expected)
        // Even synthetic events on the frozen copy cannot trigger controls or writes.
        const reset = frozen.querySelector("button")!
        assert.strictEqual(reset.textContent, "Reset")
        reset.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))

        const input = elementOf(
          frozen.querySelector('input[placeholder="what needs doing?"]'),
          HTMLInputElement
        )

        input.value = "must not execute"
        input.dispatchEvent(new Event("input", { bubbles: true }))
        input
          .closest("form")!
          .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
        yield* Effect.sleep("1 millis")
        assert.strictEqual(entries.length, count)
        assert.strictEqual(JSON.stringify(panelState()), before)
      }

      yield* controlled!.resume
      assert.strictEqual(HtmlLocator.queryAllByRole(root, "checkbox").length, 2)
      const pending = panelState().pending[0]
      assert.isDefined(pending)
      HtmlLocator.click(role(root, "button", "release " + pending.id))
      yield* wait(() => assert.exists(role(root, "dialog", "added frozen second")))
      assert.strictEqual(
        panelState().trace.filter((row) => row.side === "client" && row.text.includes(" AddTodo "))
          .length,
        2
      )
      assert.strictEqual(requests, 0)
    }).pipe(Effect.scoped, Effect.provide(Router.memory({ routes: AppRoute })))
)

const FrozenAtomReader = Html.component({
  name: "FrozenAtomReader",
  model: Schema.Null,
  message: Schema.Never,
  reads: { controls: ChaosReads.Controls }
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div(
      h.p("atom plan " + (h.reads.controls?.plan.rules[0]?.fault ?? "pending")),
      AtomDemoReaders.controls(h, {})
    )
})

it.live(
  "mount-level registry paints current Atom values for saved A and B frames, then resumes without effects",
  () => {
    const logs: Array<string> = []

    return Effect.gen(function* () {
      const history = makeInspectorHistory(1000)
      const entries: Array<MessageLog.Entry> = []
      let controlled: BrowserHost.Controllable | undefined
      const root = document.getElementById("cases")!

      const context = yield* Layer.build(
        ChaosAtomsLayer.pipe(
          Layer.provideMerge(ChaosWorldLayer),
          Layer.provideMerge(AtomRegistry.layer)
        )
      )

      const registry = Context.get(context, AtomRegistry.AtomRegistry)
      const world = Context.get(context, Chaos)
      yield* BrowserHost.mountEffect(FrozenAtomReader, {}, root).pipe(
        Effect.provideContext(context),
        Effect.provideService(MessageLog.MessageLog, {
          enabled: true,
          record: (entry) => {
            entries.push(entry)
            history.record(entry)
          }
        }),
        Effect.provideService(BrowserHost.Controllables, {
          register: (value) => {
            controlled = value

            return () => {}
          }
        })
      )
      yield* wait(() => assert.include(root.textContent, "atom plan drop-reply", logs.join("\n")))
      assert.isFalse(logs.some((line) => line.includes("failed in shared")))
      const frameA = history.at(controlled!.session, entries.at(-1)!.seq)!
      HtmlLocator.click(role(root, "button", "hold next Add"))
      yield* wait(() => assert.include(root.textContent, "atom plan hold-request", logs.join("\n")))
      const frameB = history.at(controlled!.session, entries.at(-1)!.seq)!
      const beforePaint = entries.length
      const stateBeforePaint = JSON.stringify(SubscriptionRef.getUnsafe(world.state))
      const subscribers = world.state.pubsub.subscribers.size
      const nodes = registry.getNodes().size

      for (const frame of [frameA, frameB, frameA]) {
        const painted = yield* controlled!.pause(frame)
        assert.deepStrictEqual(painted.fallbacks, [])
        // Observation of this pinned mount-level registry, not a general paint claim.
        assert.include(root.nextElementSibling!.textContent, "atom plan hold-request")
        assert.notInclude(root.nextElementSibling!.textContent, "atom plan drop-reply")
        root
          .nextElementSibling!.querySelector("button")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }))
        yield* Effect.sleep("1 millis")
        assert.strictEqual(entries.length, beforePaint)
        assert.strictEqual(JSON.stringify(SubscriptionRef.getUnsafe(world.state)), stateBeforePaint)
        assert.strictEqual(world.state.pubsub.subscribers.size, subscribers)
        assert.strictEqual(registry.getNodes().size, nodes)
        assert.strictEqual(world.counts.events, 0)
      }

      yield* controlled!.resume
      assert.include(root.textContent, "atom plan hold-request")
      assert.isFalse(logs.some((line) => line.includes("failed in shared")))
      assert.strictEqual(requests, 0)
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Logger.layer([
          Logger.make(({ message }) => {
            logs.push(String(message))
          })
        ])
      )
    )
  }
)

it.live("the actual atoms=1 bundle mounts, releases a real hold and resets with no network", () =>
  Effect.gen(function* () {
    window.history.replaceState(null, "", "/cases?atoms=1")
    const directory = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "atom-entry-")))
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => rm(directory, { recursive: true, force: true }))
    )
    yield* Effect.promise(() => buildWeb(directory))
    const built = createRequire(import.meta.url)(join(directory, "cases.js"))
    yield* Effect.addFinalizer(() => Fiber.interrupt(built.runningCases))
    const root = document.getElementById("cases")!
    yield* wait(() => assert.include(root.textContent, "Armed: drop-reply"))
    assert.include(root.textContent, "By default, the first Add loses its reply.")
    assert.strictEqual(document.title, "Atoms · effect todos")
    expectLesson(root, atomsLesson)
    HtmlLocator.click(role(root, "button", "hold next Add"))
    yield* wait(() => assert.include(root.textContent, "Armed: hold-request"))
    add(root, "actual Atom entry")
    yield* wait(() => assert.include(root.textContent, "1 held delivery"))
    assert.strictEqual(HtmlLocator.queryAllByRole(root, "checkbox").length, 0)
    assert.include(root.textContent, "Future Adds use normal delivery.")
    assert.include(root.textContent, "Release a held delivery to let it continue.")
    const release = root.querySelector('[aria-label="Atom held deliveries"] button')!
    HtmlLocator.click(release)
    yield* wait(() =>
      assert.strictEqual(
        HtmlLocator.queryAllByRole(root, "checkbox", { name: "actual Atom entry" }).length,
        1
      )
    )
    elementOf(root.querySelector(".atom-trace"), HTMLDetailsElement).open = true
    HtmlLocator.click(role(root, "button", "log current plan (trace only)"))
    yield* wait(() =>
      assert.include(
        root.querySelector('[aria-label="Atom boundary trace"]')!.textContent,
        "current plan "
      )
    )
    HtmlLocator.click(role(root, "button", "trace backend"))
    yield* wait(() =>
      assert.notInclude(
        root.querySelector('[aria-label="Atom boundary trace"]')!.textContent,
        "current plan "
      )
    )
    HtmlLocator.click(role(root, "button", "hold next Add"))
    yield* wait(() => assert.include(root.textContent, "Armed: hold-request"))
    add(root, "discard this held Atom request")
    yield* wait(() => assert.include(root.textContent, "1 held delivery"))
    HtmlLocator.click(role(root, "button", "Reset Atom sandbox"))
    yield* wait(() => {
      assert.include(root.textContent, "Armed: drop-reply")
      assert.include(root.textContent, "0 held deliveries")
      assert.strictEqual(HtmlLocator.queryAllByRole(root, "checkbox").length, 0)
      assert.strictEqual(elementOf(role(root, "textbox", "New todo"), HTMLInputElement).value, "")
      assert.strictEqual(
        root.querySelector('.atom-trace button[aria-pressed="true"]')!.textContent,
        "trace all"
      )
    })
    add(root, "fresh Atom world")
    yield* wait(() => assert.exists(role(root, "button", "retry add: fresh Atom world")))
    assert.strictEqual(HtmlLocator.queryAllByRole(root, "checkbox").length, 1)
    assert.strictEqual(requests, 0)
  }).pipe(Effect.scoped)
)

it.live(
  "Chaos follows Mark rules after Add, keeps inspection explicit and preserves advanced fault controls offline",
  () =>
    Effect.gen(function* () {
      const directory = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "chaos-guidance-")))
      yield* Effect.addFinalizer(() =>
        Effect.promise(() => rm(directory, { recursive: true, force: true }))
      )
      yield* Effect.promise(() => buildWeb(directory))
      const built = createRequire(import.meta.url)(join(directory, "cases.js"))
      yield* Effect.addFinalizer(() => Fiber.interrupt(built.runningCases))
      const root = document.getElementById("cases")!
      yield* wait(() => assert.exists(role(root, "textbox", "New todo")))

      const open = (summary: string) => {
        const details = Array.from(root.querySelectorAll("details")).find(
          (node) => node.firstElementChild?.textContent === summary
        )!

        assert.exists(details)
        details.open = true
      }

      open("Try another delivery scenario")
      HtmlLocator.click(role(root, "button", "optimistic rollback"))
      yield* wait(() =>
        assert.include(
          root.querySelector(".chaos-first-step")!.textContent,
          "Check or uncheck a todo"
        )
      )
      add(root, "try a check")
      yield* wait(() => assert.exists(role(root, "checkbox", "try a check")))
      assert.include(
        root.querySelector(".chaos-first-step")!.textContent,
        "Check or uncheck a todo"
      )
      assert.isNull(root.querySelector('[aria-label="Backend evidence"]'))
      HtmlLocator.click(role(root, "checkbox", "try a check"))
      yield* wait(() =>
        assert.strictEqual(
          role(root, "checkbox", "try a check").getAttribute("aria-checked"),
          "true"
        )
      )
      yield* wait(() => {
        assert.strictEqual(
          role(root, "checkbox", "try a check").getAttribute("aria-checked"),
          "false"
        )
        assert.include(root.textContent, "that one isn't yours")
      })
      open("Network and one-shot faults")
      open("Arm a fault for the next Add")
      HtmlLocator.click(role(root, "button", "AddTodo hold-request"))
      yield* wait(() => assert.include(root.textContent, "Armed: AddTodo hold-request"))
      add(root, "hold this")
      yield* wait(() => assert.exists(root.querySelector('[aria-label="Held deliveries"] button')))
      assert.include(root.querySelector(".chaos-first-step")!.textContent, "A delivery is held")
      assert.isNull(root.querySelector('[aria-label="Backend evidence"]'))

      const drop = Array.from(root.querySelectorAll('[aria-label="Held deliveries"] button')).find(
        (node) => node.textContent?.startsWith("drop ")
      )!

      HtmlLocator.click(drop)
      yield* wait(() =>
        assert.strictEqual(root.querySelectorAll('[aria-label="Held deliveries"] li').length, 0)
      )
      open("Seed, recording and replay")
      assert.exists(role(root, "textbox", "Copy or paste recording JSON"))
      assert.exists(role(root, "button", "sample Add plan"))
      assert.exists(role(root, "button", "reset and replay recording"))
      assert.strictEqual(requests, 0)
    }).pipe(Effect.scoped)
)

it.live(
  "the built sandbox retries a lost Home Add from Work and labels actual evidence for both lists offline",
  () =>
    Effect.gen(function* () {
      window.history.replaceState(null, "", "/cases?chaos=1&as=sam")
      const originalURL = window.location.href
      const directory = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "list-chaos-")))
      yield* Effect.addFinalizer(() =>
        Effect.promise(() => rm(directory, { recursive: true, force: true }))
      )
      yield* Effect.promise(() => buildWeb(directory))
      const built = createRequire(import.meta.url)(join(directory, "cases.js"))
      yield* Effect.addFinalizer(() => Fiber.interrupt(built.runningCases))
      const root = document.getElementById("cases")!
      yield* wait(() => assert.exists(role(root, "textbox", "New todo")))
      add(root, "Home exactly once")
      yield* wait(() => assert.exists(role(root, "button", "retry add: Home exactly once")))
      assert.strictEqual(root.querySelectorAll(".list-picker a, .list-access a").length, 0)
      const identity = root.querySelector(".add-identity")!.textContent
      HtmlLocator.type(role(root, "textbox", "New todo"), "keep this next title")
      HtmlLocator.click(role(root, "button", "Work"))
      yield* wait(() => assert.strictEqual(HtmlLocator.queryAllByRole(root, "checkbox").length, 0))
      assert.strictEqual(root.querySelector(".add-identity")!.textContent, identity)
      assert.include(root.textContent, "Original list: Home")
      HtmlLocator.click(role(root, "button", "retry add: Home exactly once"))
      yield* wait(() => assert.exists(role(root, "dialog", "added Home exactly once")))
      assert.include(root.querySelector(".toasts")!.textContent, "Saved to Home")
      HtmlLocator.click(role(root, "button", "Inspect saved state"))
      yield* wait(() =>
        assert.include(
          root.querySelector(".list-evidence")!.textContent,
          "Home: 1 todo · Work: 0 todos"
        )
      )
      assert.include(root.querySelector(".chaos-saved")!.textContent, "Home exactly once")
      assert.include(root.querySelector(".chaos-saved")!.textContent, "Home")
      assert.strictEqual(
        elementOf(role(root, "textbox", "New todo"), HTMLInputElement).value,
        "keep this next title"
      )
      assert.strictEqual(window.location.href, originalURL)
      assert.strictEqual(requests, 0)
    }).pipe(Effect.scoped)
)
