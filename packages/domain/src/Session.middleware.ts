// Says who is asking. A command that lists this middleware can't be sent
// without a name, and its `decide` gets the name as CurrentActor.
//
//   x-todo-actor: sam ──▶ Session ──▶ CurrentActor { name: "sam" } ──▶ decide
//
// There's no password: this is a demo of where who-you-are comes in, not of
// signing in. A real app checks a session cookie or a token here instead.
import { Option, Schema } from "effect"
import type { Headers } from "effect/http"
import { RpcMiddleware } from "effect/rpc"
import { Actor } from "./Actor.ts"
import type { CurrentActor } from "./CurrentActor.context.ts"

export const actorHeader = "x-todo-actor"

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  {},
  {
    httpApiStatus: 401
  }
) {}

export class Session extends RpcMiddleware.Service<Session, { provides: CurrentActor }>()(
  "Todos/Session",
  // requiredForClient: a client can't be built without saying who it's for.
  { error: Unauthorized, requiredForClient: true }
) {}

// The name in a request's headers, if it's one the domain takes.
export const actorOf = (headers: Headers.Headers): Option.Option<Actor> =>
  Option.flatMap(Option.fromNullishOr(headers[actorHeader]), Schema.decodeUnknownOption(Actor))

// Legacy headerless reads are the guest actor. Writes still require Session.
export class ReadSession extends RpcMiddleware.Service<ReadSession, { provides: CurrentActor }>()(
  "Todos/ReadSession",
  { error: Unauthorized }
) {}
