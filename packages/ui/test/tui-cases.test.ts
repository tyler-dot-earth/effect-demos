import { Record } from "effect"
// The terminal screen's cases in src/ui/tui.cases.ts, run for real.
import { OpenTuiPlay } from "@effect/ui-opentui/testing"
import { describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Locator, TestHost } from "effect/ui/testing"
import { cases } from "../src/tui.cases.ts"
import { listShowing, titled } from "./tui-locators.ts"

// What tells each one apart. A new case without a line here won't typecheck.
const shows: Record<keyof typeof cases, Locator.Locator> = {
  connecting: titled("connecting…"),
  offline: titled("can't reach the server, retrying…"),
  empty: titled("effect todos · Home · sam · live "),
  busy: titled("live · 2 web · 1 terminal"),
  noAnswer: Locator.text("no answer from the server"),
  titleTooLong: Locator.text("keep it to 80 characters"),
  offeredToYou: listShowing("○ get bread  (alex's · offered to you)"),
  history: listShowing("sam ticked off buy milk"),
  moreHistory: listShowing("older…"),
  afterShopping: listShowing("✓ boil eggs"),
  afterShoppingHistory: listShowing("sam unticked boil eggs")
}

describe("terminal cases", () => {
  for (const key of Record.keys(shows)) {
    it.effect(cases[key].name, () =>
      Effect.gen(function* () {
        const play = yield* OpenTuiPlay.fromCase(cases[key])
        yield* play.expect(shows[key]).toExist()
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))
    )
  }
})
