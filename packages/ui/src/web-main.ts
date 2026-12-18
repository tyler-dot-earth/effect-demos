// Hydrate the public shell; only WebContent starts the visitor's live session.
import { DevTools } from "@effect/ui-devtools"
import { Effect, Layer } from "effect"
import { HtmlHydrate } from "effect/ui/html"
import { WebApplication } from "./app.ts"
import { BrowserRouting } from "./browser-routing.ts"

const container = document.getElementById("app")
const state = document.getElementById("state")

if (container === null || state?.textContent == null) {
  throw new Error("Missing prerendered app state")
}

HtmlHydrate.hydrate(WebApplication, {}, container, JSON.parse(state.textContent)).pipe(
  Layer.provide(BrowserRouting),
  Layer.provide(DevTools.layer({ position: "BottomRight" })),
  Layer.launch,
  Effect.runFork
)
