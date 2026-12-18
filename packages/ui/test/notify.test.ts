import { assert, it } from "@effect/vitest"
import { Context, Effect, Layer, Option, SubscriptionRef } from "effect"
import { HandOffId } from "@todos/domain/HandOff.id.ts"
import { Title } from "@todos/domain/Title.ts"
import { NotificationLab, NotificationLabLive } from "../src/notify-lab.ts"

// Await the engine's actual suspended/completed result, not a guessed delay.
const settled = (lab: typeof NotificationLab.Service, offer = HandOffId.make("offer-1")) =>
  Effect.gen(function* () {
    for (let i = 0; i < 100; i++) {
      const result = yield* lab.poll(offer)

      if (Option.isSome(result)) {
        return result.value
      }

      yield* Effect.sleep("1 millis")
    }

    return assert.fail("workflow did not suspend or complete within 100 polls")
  })

it.live(
  "unrecorded delivery repeats with one key, recorded Activity is skipped on real Workflow replay",
  () =>
    Effect.gen(function* () {
      const lab = yield* NotificationLab
      yield* lab.start(Title.make("buy milk"))
      assert.strictEqual((yield* settled(lab))._tag, "Suspended")
      let s = yield* SubscriptionRef.get(lab.state)
      assert.isDefined(s.offers[0])
      assert.strictEqual(s.naive.length, 1)
      assert.strictEqual(s.keyed.length, 1)
      assert.strictEqual(s.offers[0].phase, "ack lost")
      const key = s.offers[0].key
      yield* lab.resume(HandOffId.make("offer-1"))
      yield* settled(lab)
      s = yield* SubscriptionRef.get(lab.state)
      assert.isDefined(s.offers[0])
      assert.strictEqual(s.offers[0].passes, 2)
      assert.strictEqual(s.offers[0].deliveries, 2)
      assert.strictEqual(s.naive.length, 2)
      assert.strictEqual(s.keyed.length, 1)
      assert.isTrue(s.naive.every((delivery) => delivery.key === key))
      // Resume at the recipient wait: notify is now memoized by the real engine.
      yield* lab.resume(HandOffId.make("offer-1"))
      yield* settled(lab)
      s = yield* SubscriptionRef.get(lab.state)
      assert.isDefined(s.offers[0])
      assert.strictEqual(s.offers[0].passes, 3)
      assert.strictEqual(s.offers[0].deliveries, 2)
      yield* lab.accept(HandOffId.make("offer-1"))
      assert.strictEqual((yield* settled(lab))._tag, "Complete")
      assert.strictEqual(SubscriptionRef.getUnsafe(lab.state).offers[0]?.phase, "accepted")
    }).pipe(Effect.scoped, Effect.provide(NotificationLabLive))
)

it.live(
  "distinct offers with the same title reach the keyed inbox independently and worlds isolate",
  () =>
    Effect.gen(function* () {
      const a = Context.get(yield* Layer.build(NotificationLabLive), NotificationLab)
      const b = Context.get(yield* Layer.build(NotificationLabLive), NotificationLab)

      for (const offer of ["offer-1", "offer-2"]) {
        yield* a.start(Title.make("same title"))
        yield* settled(a, HandOffId.make(offer))
        yield* a.resume(HandOffId.make(offer))
        yield* settled(a, HandOffId.make(offer))
      }

      const state = yield* SubscriptionRef.get(a.state)
      assert.strictEqual(state.naive.length, 4)
      assert.strictEqual(state.keyed.length, 2)
      assert.isDefined(state.keyed[0])
      assert.isDefined(state.keyed[1])
      assert.notStrictEqual(state.keyed[0].key, state.keyed[1].key)
      assert.deepStrictEqual(SubscriptionRef.getUnsafe(b.state), {
        offers: [],
        naive: [],
        keyed: []
      })
    }).pipe(Effect.scoped)
)
