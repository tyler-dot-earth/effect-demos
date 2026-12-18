// The same Api as tools for an agent, derived like the HTTP side: each call is
// a tool named TodosApi_<Name>_<operation>, with the call's own schemas.
// Only what's listed is a tool. Live reads (watch) stay on the typed client.
//
//   POST /mcp            any MCP client, signed in by its x-todo-actor header
//   toolsFor("sam")      an agent inside this process, acting as sam
//   pnpm todo api …      the same calls from a shell, JSON in and out
import * as DomainAi from "@alchemy.run/domain/Ai"
import { Effect, Layer } from "effect"
import { McpProtocol, McpServer } from "effect/ai"
import type { Actor } from "@todos/domain/Actor.ts"
import { actorHeader } from "@todos/domain/Session.middleware.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"

export const agentCalls = [
  "MoveTodo",
  "AddTodo",
  "MarkTodo",
  "RemoveTodo",
  "OfferTodo",
  "AnswerOffer",
  "TodoList.get",
  "RecentHistory"
] as const

// Each tool call carries the MCP request's own headers to the Session
// middleware, so an agent is refused exactly where a person would be.
// Request-scoped: a Worker can't keep a server running between requests.
export const TodosMcp = DomainAi.toMcp(TodosApi, { expose: agentCalls }).pipe(
  Layer.provide(
    McpServer.layerHttpRequestScoped({
      name: "todos",
      version: "1.0.0",
      path: "/mcp",
      protocols: [McpProtocol.v2026_07_28]
    })
  ),
  // It only fails on a bad definition (a tool name too long, say): a bug, not
  // something a request can cause.
  Layer.orDie
)

// For an agent in the app (LanguageModel.generateText({ toolkit })), as `me`.
export const toolsFor = (me: Actor) =>
  DomainAi.toToolkit(TodosApi, {
    expose: agentCalls,
    headers: Effect.succeed({ [actorHeader]: me })
  })
