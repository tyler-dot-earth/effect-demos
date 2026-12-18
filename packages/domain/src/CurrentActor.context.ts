// Who sent this request. The Session middleware provides it from a header,
// and it travels with the command to its todo, so `decide` can ask.
import { RequestContext } from "@alchemy.run/domain"
import { Schema } from "effect"
import { Actor } from "./Actor.ts"

export class CurrentActor extends RequestContext<CurrentActor>()(
  "Todos/CurrentActor",
  Schema.Struct({ name: Actor })
) {}
