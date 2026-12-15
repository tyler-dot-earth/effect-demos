// Hosts the handlers in a Durable Object: a single instance that everyone
// connects to. Alchemy serves the RPC group over a WebSocket.
import * as Cloudflare from "@alchemy.run/cloudflare"
import { Effect } from "effect"
import { PresenceHandlers } from "./handlers.ts"
import { PresenceRpcs } from "./rpcs.ts"

export class PresenceObject extends Cloudflare.RpcDurableObject<PresenceObject>()(
  "Presence",
  { schema: PresenceRpcs },
  // The outer Effect runs once, the inner one each time the object starts.
  Effect.succeed(Effect.succeed(PresenceHandlers))
) {}
