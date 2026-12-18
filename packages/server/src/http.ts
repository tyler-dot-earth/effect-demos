// The same Api as plain HTTP + JSON, with an OpenAPI document, for curl and
// anything that isn't TypeScript, plus the MCP endpoint for agents.
// Only what's listed gets an endpoint.
import * as DomainHttp from "@alchemy.run/domain/Http"
import { Layer } from "effect"
import { Etag, HttpPlatform } from "effect/http"
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api"
import { TodosMcp } from "./agent.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"

export const TodosHttp = DomainHttp.toHttpApi(TodosApi, {
  expose: [
    "MoveTodo",
    "AddTodo",
    "MarkTodo",
    "RemoveTodo",
    "OfferTodo",
    "AnswerOffer",
    "TodoList.get",
    "TodoList.watch",
    "RecentHistory"
  ]
})

export const HttpRoutes = Layer.mergeAll(
  HttpApiBuilder.layer(TodosHttp.api, { openapiPath: "/openapi.json" }).pipe(
    Layer.provide(TodosHttp.layer)
  ),
  HttpApiScalar.layer(TodosHttp.api),
  TodosMcp
).pipe(Layer.provide([HttpPlatform.layer, Etag.layer]))
