// Who's watching right now. That's only true while they're connected, so it
// lives in memory: no events, no storage. (Things worth keeping go in domain/.)
import { Effect, Stream, SubscriptionRef } from "effect"
import { PresenceRpcs } from "./rpcs.ts"
import type { Surface, Watching } from "./rpcs.ts"

export const PresenceHandlers = PresenceRpcs.toLayer(
  Effect.gen(function* () {
    const watching = yield* SubscriptionRef.make<Watching>({ web: 0, terminal: 0 })

    const count = (surface: Surface, change: number) =>
      SubscriptionRef.update(watching, (now) => ({ ...now, [surface]: now[surface] + change }))

    return {
      // You're counted from when you join until your stream ends, however it
      // ends: quitting, closing the tab, or losing the network.
      Join: ({ surface }) =>
        Stream.unwrap(
          Effect.acquireRelease(count(surface, 1), () => count(surface, -1)).pipe(
            Effect.as(SubscriptionRef.changes(watching))
          )
        )
    }
  })
)
