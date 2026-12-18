import { Presence } from "@todos/presence/client.ts"
// While the server is gone, the screen asks again every 2 seconds. That timer
// is in the UI, so the model's story clock can't reach it. Effect's TestClock
// can: `it.effect` provides one, and time only moves when the test says so.
import { assert, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Component, Router } from "effect/ui"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { fakeServer, listOf, milk, propsAs, sam, serverDown, showing } from "../src/fake-server.ts"
import { AppRoute } from "../src/logic.ts"
import { WebTodosView } from "../src/web.ts"

const offline = Locator.text("can't reach the server. retrying…")

it.effect("asks again after 2 seconds, and recovers when the server is back", () =>
  Effect.gen(function* () {
    let asked = 0
    // Down the first time, back the second.
    const todos = Stream.suspend(() => (++asked === 1 ? serverDown : showing(milk)))

    const play = yield* HtmlPlay.make(
      WebTodosView.pipe(Component.provide(fakeServer({ todos }))),
      propsAs(sam)
    )

    yield* play.expect(offline).toExist()

    yield* TestClock.adjust("1999 millis")
    assert.strictEqual(asked, 1)

    yield* TestClock.adjust("1 millis")
    assert.strictEqual(asked, 2)
    yield* play.expect(offline).toHaveCount(0)
    yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(1)
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)

it.effect("shows loading todos while presence has already connected", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<ReturnType<typeof listOf>>()

    const backend = Layer.merge(
      fakeServer({ todos: Stream.concat(Stream.fromEffect(Deferred.await(gate)), Stream.never) }),
      Layer.succeed(Presence, { watching: Stream.succeed({ web: 1, terminal: 0 }) })
    )

    const play = yield* HtmlPlay.make(WebTodosView.pipe(Component.provide(backend)), propsAs(sam))
    yield* play.expect(Locator.text("watching now: 1 web")).toExist()
    yield* play.expect(Locator.text("loading todos…")).toExist()
    yield* play.expect(Locator.text("connecting…")).toHaveCount(0)
    yield* Deferred.succeed(gate, listOf(milk))
    yield* play.expect(HtmlLocator.role("checkbox", { name: "buy milk" })).toHaveCount(1)
    yield* play.expect(Locator.text("loading todos…")).toHaveCount(0)
  }).pipe(Effect.scoped, Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute })]))
)
