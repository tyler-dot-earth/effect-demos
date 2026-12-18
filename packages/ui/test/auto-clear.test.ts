// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"disableCSSFileLoading":true,"disableJavaScriptFileLoading":true,"handleDisabledFileLoadingAsSuccess":true}}
import { assert, it } from "@effect/vitest"
import { afterEach, beforeEach, vi } from "vitest"
import { Deferred, Effect, Layer, Stream, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { Component, MessageLog, Router } from "effect/ui"
import { BrowserHost } from "effect/ui/html"
import { HtmlLocator } from "effect/ui/html/testing"
import { make as makeInspectorHistory } from "../../../node_modules/@effect/ui-devtools/dist/internal/history.js"
import { NotYours } from "@todos/domain/NotYours.rejection.ts"
import { TodosUi } from "../src/data.ts"
import { AppRoute, TodoMessage } from "../src/logic.ts"
import { fakeServer, listOf, milk, bread, eggs, propsAs, sam, showing } from "../src/fake-server.ts"
import { WebTodosView } from "../src/web.ts"

// Substitute only the native animation boundary, not the observer or UI lifecycle.
const calls: Array<{
  node: HTMLElement
  frames: Array<Keyframe>
  options: KeyframeAnimationOptions
  animation: {
    currentTime: number
    finished: Promise<void>
    cancel: Animation["cancel"]
    effect: Pick<AnimationEffect, "updateTiming">
  }
}> = []

const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate")
let media: MediaQueryList
let reducedMotion = false

beforeEach(() => {
  calls.length = 0
  reducedMotion = false
  media = window.matchMedia("(prefers-reduced-motion: reduce)")
  vi.spyOn(media, "matches", "get").mockImplementation(() => reducedMotion)
  vi.spyOn(window, "matchMedia").mockReturnValue(media)
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value(this: HTMLElement, frames: Array<Keyframe>, options: KeyframeAnimationOptions) {
      const animation = {
        currentTime: 0,
        finished: Promise.resolve(),
        cancel: vi.fn<Animation["cancel"]>(),
        effect: { updateTiming: vi.fn<AnimationEffect["updateTiming"]>() }
      }

      calls.push({ node: this, frames, options, animation })

      return animation
    }
  })
})

afterEach(() => {
  vi.restoreAllMocks()

  if (originalAnimate) {
    Object.defineProperty(HTMLElement.prototype, "animate", originalAnimate)
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "animate")
  }
})

const wait = (check: () => void) => Effect.promise(() => vi.waitFor(check))

const element = (container: Element, id: string) =>
  Array.from(container.querySelectorAll<HTMLElement>("[data-clear-id]")).find(
    (node) => node.dataset.clearId === id
  )

const animationFor = (node: HTMLElement) => calls.findLast((call) => call.node === node)!

it.effect(
  "anchors checks independently, survives row remounts, and paints without live effects",
  () =>
    Effect.gen(function* () {
      document.body.innerHTML = '<div id="countdowns"></div>'
      const container = document.getElementById("countdowns")!
      const other = { ...bread, owner: sam }
      const rows = yield* SubscriptionRef.make([milk, other, eggs])

      const backend = fakeServer({
        todos: SubscriptionRef.changes(rows).pipe(Stream.map((todos) => listOf(...todos)))
      })

      const history = makeInspectorHistory(1000)
      const log = MessageLog.makeMemory()
      let controlled: BrowserHost.Controllable | undefined

      const mounted = yield* BrowserHost.mountEffect(
        WebTodosView.pipe(Component.provide(backend)),
        propsAs(sam),
        container
      ).pipe(
        Effect.provideService(MessageLog.MessageLog, {
          enabled: true,
          record: (entry) => {
            log.record(entry)
            history.record(entry)
          }
        }),
        Effect.provideService(BrowserHost.Controllables, {
          register: (value) => {
            controlled = value

            return () => {
              controlled = undefined
            }
          }
        })
      )

      yield* wait(() => {
        assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 3)
        assert.strictEqual(element(container, eggs.id)?.dataset.clearState, "unknown")
        assert.isUndefined(element(container, milk.id))
      })
      yield* SubscriptionRef.set(rows, [{ ...milk, done: true }, other, eggs])
      yield* wait(() =>
        assert.strictEqual(element(container, milk.id)?.dataset.clearState, "observed")
      )
      const original = element(container, milk.id)!
      assert.deepStrictEqual(animationFor(original).frames, [
        { transform: "scaleX(1)" },
        { transform: "scaleX(0)" }
      ])
      assert.strictEqual(animationFor(original).options.fill, "both")
      assert.strictEqual(animationFor(original).options.duration, 10_000)
      assert.strictEqual(animationFor(original).animation.currentTime, 0)
      assert.strictEqual(original.getAttribute("aria-hidden"), "true")
      const checkbox = HtmlLocator.getByRole(container, "checkbox", { name: milk.title })
      const hint = document.getElementById(checkbox.getAttribute("aria-describedby")!)!
      assert.include(hint.textContent, "10 seconds")
      assert.include(hint.textContent, "estimate")
      assert.isFalse(hint.hasAttribute("aria-live"))

      yield* TestClock.adjust("4 seconds")
      yield* SubscriptionRef.set(rows, [
        { ...milk, title: "milk renamed", done: true },
        { ...other, done: true },
        eggs
      ])
      yield* wait(() =>
        assert.strictEqual(element(container, other.id)?.dataset.clearState, "observed")
      )
      assert.strictEqual(element(container, milk.id), original)
      assert.strictEqual(calls.filter((call) => call.node === original).length, 1)

      mounted.send(TodoMessage.ChosePage({ page: "History" }))
      yield* wait(() => assert.strictEqual(container.querySelectorAll("[data-clear-id]").length, 0))
      yield* TestClock.adjust("3 seconds")
      mounted.send(TodoMessage.ChosePage({ page: "Todos" }))
      yield* wait(() =>
        assert.strictEqual(element(container, milk.id)?.dataset.clearState, "observed")
      )
      assert.strictEqual(animationFor(element(container, milk.id)!).animation.currentTime, 7000)
      assert.strictEqual(animationFor(element(container, other.id)!).animation.currentTime, 3000)

      yield* SubscriptionRef.set(rows, [milk, { ...other, done: true }, eggs])
      yield* wait(() => assert.isUndefined(element(container, milk.id)))
      yield* TestClock.adjust("1 second")
      yield* SubscriptionRef.set(rows, [{ ...milk, done: true }, { ...other, done: true }, eggs])
      yield* wait(() =>
        assert.strictEqual(element(container, milk.id)?.dataset.clearState, "observed")
      )
      assert.strictEqual(animationFor(element(container, milk.id)!).animation.currentTime, 0)

      const before = log.entries().length
      const animations = calls.length
      yield* TestClock.adjust("12 seconds")
      assert.strictEqual(log.entries().length, before)
      assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 3)

      const painted = yield* controlled!.pause(
        history.at(controlled!.session, log.entries().at(-1)!.seq)!
      )

      assert.deepStrictEqual(painted.fallbacks, [])
      assert.isFalse(painted.skipped.includes(controlled!.path))
      const copy = container.nextElementSibling!
      assert.strictEqual(
        copy.querySelector(".todos-view")?.getAttribute("data-clear-replay"),
        "true"
      )
      assert.isTrue(
        Array.from(copy.querySelectorAll<HTMLElement>("[data-clear-id]")).every(
          (bar) => bar.dataset.clearState === "unknown"
        )
      )
      assert.strictEqual(calls.length, animations)
      assert.strictEqual(log.entries().length, before)
      yield* controlled!.resume
      assert.strictEqual(calls.length, animations)
    }).pipe(Effect.scoped, Effect.provide(Router.memory({ routes: AppRoute })))
)

it.effect("removes the optimistic bar on refusal and starts a fresh recheck", () =>
  Effect.gen(function* () {
    document.body.innerHTML = '<div id="rollback"></div>'
    const container = document.getElementById("rollback")!

    type Success = typeof TodosUi.MarkTodo.success.Type

    type Failure = typeof TodosUi.MarkTodo.error.Type

    let gate = yield* Deferred.make<Success, Failure>()

    const backend = Layer.merge(
      fakeServer({ todos: showing(milk) }),
      TodosUi.MarkTodo.toLayer(() => Deferred.await(gate))
    )

    yield* BrowserHost.mountEffect(
      WebTodosView.pipe(Component.provide(backend)),
      propsAs(sam),
      container
    )
    yield* wait(() =>
      assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 1)
    )
    HtmlLocator.click(HtmlLocator.getByRole(container, "checkbox", { name: milk.title }))
    yield* wait(() =>
      assert.strictEqual(element(container, milk.id)?.dataset.clearState, "observed")
    )
    const first = animationFor(element(container, milk.id)!)
    yield* TestClock.adjust("2 seconds")
    yield* Deferred.fail(gate, {
      _tag: "Rejected",
      commandId: "refused",
      rejection: new NotYours()
    })
    yield* wait(() => assert.isUndefined(element(container, milk.id)))
    assert.strictEqual(vi.mocked(first.animation.cancel).mock.calls.length, 1)
    gate = yield* Deferred.make<Success, Failure>()
    yield* TestClock.adjust("1 second")
    HtmlLocator.click(HtmlLocator.getByRole(container, "checkbox", { name: milk.title }))
    yield* wait(() =>
      assert.strictEqual(element(container, milk.id)?.dataset.clearState, "observed")
    )
    assert.strictEqual(animationFor(element(container, milk.id)!).animation.currentTime, 0)
  }).pipe(Effect.scoped, Effect.provide(Router.memory({ routes: AppRoute })))
)

it.effect("steps under reduced motion and updates easing without restarting", () =>
  Effect.gen(function* () {
    document.body.innerHTML = '<div id="motion"></div>'
    const container = document.getElementById("motion")!
    reducedMotion = true
    const rows = yield* SubscriptionRef.make([milk])

    const backend = fakeServer({
      todos: SubscriptionRef.changes(rows).pipe(Stream.map((todos) => listOf(...todos)))
    })

    yield* BrowserHost.mountEffect(
      WebTodosView.pipe(Component.provide(backend)),
      propsAs(sam),
      container
    )
    yield* wait(() =>
      assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 1)
    )
    yield* SubscriptionRef.set(rows, [{ ...milk, done: true }])
    yield* wait(() => assert.strictEqual(calls.length, 1))
    assert.isDefined(calls[0])
    assert.strictEqual(calls[0].options.easing, "steps(10, end)")
    reducedMotion = false
    media.dispatchEvent(new Event("change"))
    assert.deepStrictEqual(vi.mocked(calls[0].animation.effect.updateTiming).mock.calls, [
      [{ easing: "linear" }]
    ])
    assert.strictEqual(calls.length, 1)
  }).pipe(Effect.scoped, Effect.provide(Router.memory({ routes: AppRoute })))
)
