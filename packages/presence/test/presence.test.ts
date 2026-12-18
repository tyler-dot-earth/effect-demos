// The RPCs, tested with no WebSocket: RpcTest connects a client straight to
// the handlers.
import { assert, it } from "@effect/vitest"
import { Effect, Fiber, Queue, Stream } from "effect"
import { RpcTest } from "effect/rpc"
import { PresenceHandlers } from "../src/handlers.ts"
import { PresenceRpcs } from "../src/rpcs.ts"

it.effect("counts you for as long as you're connected", () =>
  Effect.gen(function* () {
    const presence = yield* RpcTest.makeClient(PresenceRpcs)

    const updates = yield* presence.Join({ surface: "web" }, { asQueue: true })
    assert.deepStrictEqual(yield* Queue.take(updates), { web: 1, terminal: 0 })

    const terminal = yield* presence
      .Join({ surface: "terminal" })
      .pipe(Stream.runDrain, Effect.forkChild)

    assert.deepStrictEqual(yield* Queue.take(updates), { web: 1, terminal: 1 })

    yield* Fiber.interrupt(terminal)
    assert.deepStrictEqual(yield* Queue.take(updates), { web: 1, terminal: 0 })
  }).pipe(Effect.scoped, Effect.provide(PresenceHandlers))
)
