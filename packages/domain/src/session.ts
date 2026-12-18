import { ListAccessLive } from "./ListAccess.middleware.ts"
// Both halves of the Session middleware. The domain only declares it
// (src/domain/Session.middleware.ts); these decide where the name comes from.
//
//   client: sendAs("sam") ──▶ x-todo-actor: sam ──▶ server: SessionLive
import { Effect, Layer, Option } from "effect"
import { Headers } from "effect/http"
import { RpcMiddleware } from "effect/rpc"
import { guest } from "./Actor.ts"
import type { Actor } from "./Actor.ts"
import { CurrentActor } from "./CurrentActor.context.ts"
import { actorHeader, actorOf, Session, ReadSession, Unauthorized } from "./Session.middleware.ts"

// The server's half: no name, or one the domain won't take, and the command
// is refused before it reaches a todo.
const StrictSessionLive = Layer.succeed(Session, (effect, { headers }) =>
  Option.match(actorOf(headers), {
    onNone: () => Effect.fail(new Unauthorized()),
    onSome: (name) => Effect.provideService(effect, CurrentActor, { name })
  })
)

const ReadSessionLive = Layer.succeed(ReadSession, (effect, { headers }) =>
  headers[actorHeader] === undefined
    ? Effect.provideService(effect, CurrentActor, { name: guest })
    : Option.match(actorOf(headers), {
        onNone: () => Effect.fail(new Unauthorized()),
        onSome: (name) => Effect.provideService(effect, CurrentActor, { name })
      })
)

export const SessionLive = Layer.mergeAll(StrictSessionLive, ReadSessionLive, ListAccessLive)

// Both read and write calls carry the same simulated identity when supplied.
export const sendAs = (name: Actor) =>
  Layer.merge(
    RpcMiddleware.layerClient(Session, ({ request, next }) =>
      next({ ...request, headers: Headers.set(request.headers, actorHeader, name) })
    ),
    RpcMiddleware.layerClient(ReadSession, ({ request, next }) =>
      next({ ...request, headers: Headers.set(request.headers, actorHeader, name) })
    )
  )
