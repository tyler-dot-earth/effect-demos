// Hydrate the public shell; only WebContent starts the visitor's live session.
import { DevTools } from "@effect/ui-devtools"
import { Effect, Layer, Schema } from "effect"
import { HtmlHydrate } from "effect/ui/html"
import { WebApplication } from "./app.ts"
import { BrowserRouting } from "./browser-routing.ts"

const container = document.getElementById("app")
const state = document.getElementById("state")

if (container === null || state === null || state.textContent === null) {
  throw new Error("Missing prerendered app state")
}

const fields = Schema.Record(Schema.String, Schema.Unknown)

const readState = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.StructWithRest(
      Schema.Struct({
        "~deferred": Schema.optionalKey(Schema.Array(Schema.String)),
        "~reported": Schema.optionalKey(fields),
        "~static": Schema.optionalKey(Schema.Boolean),
        "~key": Schema.optionalKey(Schema.String)
      }),
      [fields]
    )
  )
)

HtmlHydrate.hydrate(WebApplication, {}, container, readState(state.textContent)).pipe(
  Layer.provide(BrowserRouting),
  Layer.provide(DevTools.layer({ position: "BottomRight" })),
  Layer.launch,
  Effect.runFork
)
