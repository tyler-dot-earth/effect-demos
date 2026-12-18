// The server: a Cloudflare Worker. `pnpm dev` runs it on your machine.
//
//   /api            the typed client (both UIs and the CLI)
//   /presence       who's watching: effect/rpc over a WebSocket
//   /docs, /<Name>  plain HTTP + OpenAPI
//   /mcp            the same calls as tools for agents
//   everything else the files in public/ (the web UI)
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest } from "effect/http"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { TodosHandlers } from "@todos/domain/Todos.handlers.ts"
import { Todos } from "@todos/domain/Todos.model.ts"
import { HistoryStoreD1 } from "./history-d1.ts"
import { HttpRoutes } from "./http.ts"
import { NotifierLog } from "@todos/domain/notifier.ts"
import { PresenceObject } from "@todos/presence/object.ts"
import { SessionLive } from "@todos/domain/session.ts"

// The model, hosted on Durable Objects: each todo and the list get their own,
// with their own storage. Swap this one Layer and it runs somewhere else.
// The handlers get the D1 database and the notifier here, and the Api gets
// the server's half of the Session middleware.
const TodosLive = Todos.layer(TodosHandlers).pipe(
  Layer.provide(Layer.merge(HistoryStoreD1, NotifierLog)),
  Layer.provideMerge(SessionLive),
  Layer.provide(
    Layer.mergeAll(DomainCloudflare.layerDurableObjects(), Cloudflare.D1.QueryDatabaseBinding)
  )
)

export default class TodosWorker extends Cloudflare.Worker<TodosWorker>()(
  "TodosWorker",
  { main: import.meta.url, assets: "./public" },
  Effect.gen(function* () {
    const api = yield* TodosApi
    const presence = yield* PresenceObject
    const plainHttp = yield* HttpRouter.toHttpEffect(HttpRoutes)

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const { pathname } = new URL(request.url, "http://localhost")

        // Hand the WebSocket to the one object that keeps count.
        if (pathname === "/presence") {
          return yield* presence.fetch("lobby", request)
        }

        return yield* pathname === "/api" || pathname.startsWith("/api/") ? api.fetch : plainHttp
      })
    }
  }).pipe(Effect.provide(TodosLive))
) {}
