import { guest } from "@todos/domain/Actor.ts"
// The terminal UI, with no terminal: a Play runs the component for real and
// lets the test press keys.
import { OpenTuiPlay } from "@effect/ui-opentui/testing"
import { describe, it } from "@effect/vitest"
import { Effect, Layer, Schedule } from "effect"
import { Component, Router } from "effect/ui"
import { TestHost } from "effect/ui/testing"
import { AppRoute } from "../src/logic.ts"
import { TuiTodos } from "../src/tui.ts"
import { propsAs, sam, UiInMemory } from "./in-memory.ts"
import { input, list, listShowing, titled } from "./tui-locators.ts"

// Changes come back on a live stream, so give each one a moment to arrive.
// A failed expectation is a defect, so make it an error `retry` can see.
const eventually = <A, E, R>(check: Effect.Effect<A, E, R>) =>
  check.pipe(
    Effect.catchDefect((defect) => Effect.fail(defect)),
    Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 100 })
  )

// A fresh, empty backend for every test, starting where the Router is.
const start = OpenTuiPlay.make(
  TuiTodos.pipe(Component.provide(UiInMemory("terminal"))),
  propsAs(sam)
)

const host = () => Layer.mergeAll(TestHost.layer(), Router.memory({ routes: AppRoute }))

describe("terminal view", () => {
  // `it.live`: real time, since `eventually` waits between tries.
  it.live("adds, ticks off, and deletes a todo from the keyboard", () =>
    Effect.gen(function* () {
      const play = yield* start
      yield* eventually(play.expect(titled("· live · 1 terminal")).toExist())

      yield* play.type("buy milk")
      yield* play.fire(input, "enter", { value: "buy milk" })
      yield* eventually(play.expect(listShowing("○ buy milk")).toExist())

      yield* play.pressKey("tab")
      yield* play.expect(list).toBeFocused()

      yield* play.fire(list, "itemSelected", { index: 0 })
      yield* eventually(play.expect(listShowing("✓ buy milk")).toExist())

      yield* play.pressKey("d")
      yield* eventually(play.expect(listShowing("buy milk")).toHaveCount(0))
    }).pipe(Effect.scoped, Effect.provide(host()))
  )

  it.live("shows the history on ctrl+r", () =>
    Effect.gen(function* () {
      const play = yield* start
      yield* play.type("buy milk")
      yield* play.fire(input, "enter", { value: "buy milk" })
      yield* eventually(play.expect(listShowing("○ buy milk")).toExist())

      yield* play.pressKey("r", { ctrl: true })
      yield* eventually(play.expect(listShowing("sam added buy milk")).toExist())

      yield* play.pressKey("r", { ctrl: true })
      yield* eventually(play.expect(listShowing("○ buy milk")).toExist())
    }).pipe(Effect.scoped, Effect.provide(host()))
  )

  it.live("keeps a row selected after deleting the bottom one", () =>
    Effect.gen(function* () {
      const play = yield* start

      for (const title of ["first", "second"]) {
        yield* play.type(title)
        yield* play.fire(input, "enter", { value: title })
        yield* eventually(play.expect(listShowing(title)).toExist())
      }

      yield* play.pressKey("tab")
      yield* play.select(list, 1)
      yield* play.pressKey("d")
      yield* eventually(play.expect(listShowing("second")).toHaveCount(0))

      yield* play.pressKey("d")
      yield* eventually(play.expect(listShowing("first")).toHaveCount(0))
    }).pipe(Effect.scoped, Effect.provide(host()))
  )
})

it.live(
  "terminal access denial preserves the draft, stays final in History and Ctrl+L returns Home",
  () =>
    Effect.gen(function* () {
      const play = yield* OpenTuiPlay.make(
        TuiTodos.pipe(Component.provide(UiInMemory("terminal", guest))),
        propsAs(guest)
      )

      yield* play.type("keep this title")
      yield* play.pressKey("l", { ctrl: true })
      yield* eventually(play.expect(titled("Ctrl+L: Home")).toExist())
      yield* play.fire(input, "enter", { value: "keep this title" })
      yield* play.expect(input).toHaveValue("keep this title")
      yield* play.expect(listShowing("keep this title")).toHaveCount(0)
      yield* play.pressKey("r", { ctrl: true })
      yield* eventually(play.expect(listShowing("history access denied")).toExist())
      yield* play.expect(listShowing("try again")).toHaveCount(0)
      yield* play.pressKey("l", { ctrl: true })
      yield* eventually(play.expect(listShowing("nothing yet")).toExist())
      yield* play.pressKey("r", { ctrl: true })
      yield* play.expect(input).toHaveValue("keep this title")
      yield* play.fire(input, "enter", { value: "keep this title" })
      yield* eventually(play.expect(listShowing("○ keep this title")).toExist())
    }).pipe(Effect.scoped, Effect.provide(host()))
)
