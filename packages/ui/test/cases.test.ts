import { Record } from "effect"
// Every case in src/ui/web.cases.ts, run for real. The same ones the gallery
// page shows.
import { describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { cases } from "../src/web.cases.ts"

// What tells each one apart. A new case without a line here won't typecheck.
const shows: Record<keyof typeof cases, Locator.Locator> = {
  refusedListChanged: Locator.text("that todo changed lists. refresh before trying again"),
  refusedNotListMember: Locator.text("you are not a member of that list"),
  connecting: Locator.text("loading todos…"),
  offline: Locator.text("can't reach the server. retrying…"),
  empty: HtmlLocator.role("textbox", { name: "New todo" }),
  busy: Locator.text("watching now: 2 web · 1 terminal"),
  refusedTodoIdTaken: Locator.text("that todo already exists"),
  refusedTodoNotFound: Locator.text("that todo is already gone"),
  refusedNotYours: Locator.text("that one isn't yours"),
  refusedAlreadyOffered: Locator.text("that one's on offer: wait for an answer"),
  refusedAlreadyYours: Locator.text("that one's already yours"),
  refusedAlreadyDone: Locator.text("that one's done: nothing to hand over"),
  refusedNoOfferForYou: Locator.text("that offer isn't for you, or it's over"),
  noAnswer: Locator.text("no answer from the server"),
  titleTooLong: Locator.text("keep it to 80 characters"),
  shared: Locator.text("alex's"),
  giving: HtmlLocator.role("textbox", { name: "give buy milk to" }),
  offeredToYou: HtmlLocator.role("button", { name: "take it" }),
  offeredByYou: Locator.text("offered to sam"),
  afterOffering: Locator.text("offered to alex"),
  history: Locator.text("alex took over buy milk"),
  moreHistory: HtmlLocator.role("button", { name: "older" }),
  noHistory: Locator.text("nothing yet. add a todo."),
  afterShopping: Locator.text("buy milk"),
  afterShoppingHistory: Locator.text("sam unticked boil eggs")
}

describe("cases", () => {
  for (const key of Record.keys(shows)) {
    it.effect(cases[key].name, () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.fromCase(cases[key])
        yield* play.expect(shows[key]).toExist()

        for (const name of ["sam", "alex", "guest"]) {
          yield* play.expect(HtmlLocator.role("link", { name })).toHaveCount(0)
        }
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
    )
  }
})

// These two aren't written by hand: the real model did the shopping, and the
// screen shows whatever came out.
describe("cases made by the real model", () => {
  it.effect("the list has both todos", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.fromCase(cases.afterShopping)
      yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(2)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
  )

  it.effect("the history has all five changes", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.fromCase(cases.afterShoppingHistory)
      yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(5)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
  )
})

// The history holds every page it's loaded: "older" adds the next one under it.
describe("older history", () => {
  it.effect("older loads the page behind, and then there's no more", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.fromCase(cases.moreHistory)
      yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(4)
      yield* play.click(HtmlLocator.role("button", { name: "older" }))
      yield* play.expect(HtmlLocator.role("listitem")).toHaveCount(5)
      yield* play.expect(Locator.text("alex added buy milk")).toExist()
      yield* play.expect(HtmlLocator.role("button", { name: "older" })).toHaveCount(0)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
  )
})
