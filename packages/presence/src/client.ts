// The client side. The UIs only see `Presence`; whether the RPCs cross a
// WebSocket or stay in memory (tests) is decided by which Layer they get.
import * as RpcWebSocketClient from "@alchemy.run/cloudflare/Workers/RpcWebSocketClient"
import { Context, Effect, Layer, Schedule, Stream } from "effect"
import type { RpcClient, RpcClientError } from "effect/rpc"
import { PresenceRpcs } from "./rpcs.ts"
import type { Surface, Watching } from "./rpcs.ts"

// A typed client, generated from the group: `client.Join({ surface })`.
export class PresenceClient extends Context.Service<
  PresenceClient,
  RpcClient.FromGroup<typeof PresenceRpcs, RpcClientError.RpcClientError>
>()("presence/PresenceClient") {}

export const PresenceClientWebSocket = (url: string) =>
  RpcWebSocketClient.layer(PresenceClient, PresenceRpcs, `${url.replace(/^http/, "ws")}/presence`)

export class Presence extends Context.Service<
  Presence,
  // `null` while the server can't be reached.
  { readonly watching: Stream.Stream<Watching | null> }
>()("presence/Presence") {
  static readonly layer = (surface: Surface) =>
    Layer.effect(
      Presence,
      Effect.map(PresenceClient, (client) => ({
        watching: client.Join({ surface }).pipe(
          Stream.catch(() => Stream.succeed(null)),
          // If the connection drops, join again.
          Stream.repeat(Schedule.spaced("2 seconds"))
        )
      }))
    )
}
