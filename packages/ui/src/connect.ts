// The typed domain client uses HTTP calls and NDJSON streams. Every RPC carries
// its simulated actor. Presence uses a separate WebSocket in connectUi.
import * as Domain from "@alchemy.run/domain"
import { Config, Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Socket } from "effect/socket"
import { ActorFromInput, guest } from "@todos/domain/Actor.ts"
import type { Actor } from "@todos/domain/Actor.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { Presence, PresenceClientWebSocket } from "@todos/presence/client.ts"
import type { Surface } from "@todos/presence/rpcs.ts"
import { sendAs } from "@todos/domain/session.ts"

// The pinned Domain WebSocket live protocol uses upgrade cookies, not client
// middleware headers. This demo has per-call names, not cookie sessions. HTTP
// streams retain read identity without putting it in a live-read URL. A platform
// may poll keys behind that response. The UI reconnects a failed list stream.
export const connect = (url: string, me: Actor) =>
  TodosApi.layerClient.pipe(
    Layer.provide(Domain.protocolHttp(`${url}/api`)),
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, sendAs(me)))
  )

// What a UI needs: the todos, plus saying it's watching.
export const connectUi = (url: string, surface: Surface, me: Actor) =>
  Layer.merge(
    connect(url, me),
    Presence.layer(surface).pipe(
      Layer.provide(PresenceClientWebSocket(url)),
      Layer.provide(Socket.layerWebSocketConstructorGlobal)
    )
  )

export const apiUrl = Config.String("API_URL").pipe(Config.withDefault("http://localhost:1337"))

// Who you are in a shell: TODO_ACTOR, or your login name.
export const actorFromEnv = Config.schema(ActorFromInput, "TODO_ACTOR").pipe(
  Config.orElse(() => Config.schema(ActorFromInput, "USER")),
  Config.withDefault(guest)
)

// For programs run from a shell, which find the server through API_URL.
export const connectFromEnv = Layer.unwrap(Effect.zipWith(apiUrl, actorFromEnv, connect))

export const connectUiFromEnv = (surface: Surface) =>
  Layer.unwrap(Effect.zipWith(apiUrl, actorFromEnv, (url, me) => connectUi(url, surface, me)))
