// A UI's backend in memory: the domain's, plus presence with its real
// handlers called directly instead of over a WebSocket.
import { ClientInMemory, sam } from "@todos/domain/testing.ts"
import type { Actor } from "@todos/domain/Actor.ts"
import { Presence, PresenceClient } from "@todos/presence/client.ts"
import { PresenceHandlers } from "@todos/presence/handlers.ts"
import { PresenceRpcs } from "@todos/presence/rpcs.ts"
import type { Surface } from "@todos/presence/rpcs.ts"
import { Layer } from "effect"
import { RpcTest } from "effect/rpc"

export { sam }

export { propsAs } from "../src/fake-server.ts"

const PresenceInMemory = (surface: Surface) =>
  Presence.layer(surface).pipe(
    Layer.provide(Layer.effect(PresenceClient, RpcTest.makeClient(PresenceRpcs))),
    Layer.provide(PresenceHandlers)
  )

export const UiInMemory = (surface: Surface, me: Actor = sam) =>
  Layer.merge(ClientInMemory(me), PresenceInMemory(surface))
