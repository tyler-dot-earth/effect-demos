import { assert, it } from "@effect/vitest"
import { Context, Effect, Layer, SubscriptionRef } from "effect"
import { EventJournal, EventLog, EventLogEncryption } from "effect/eventlog"
import { Title } from "@todos/domain/Title.ts"
import { EntryCollision, ReplicaLab, ReplicaLabLive, makeDraftDevice } from "../src/eventlog-lab.ts"

for (const order of ["A", "B"] as const) {
  it.effect(
    "real journal exchange converges independent fields with " + order + " sent first",
    () =>
      Effect.gen(function* () {
        const lab = yield* ReplicaLab
        yield* lab.edit("A", { title: Title.make("oat milk") })
        yield* lab.edit("B", { done: true })
        const before = yield* SubscriptionRef.get(lab.state)
        assert.strictEqual(before.A.fields!.done, false)
        assert.strictEqual(before.B.fields!.title, "Buy milk")

        const latest = (device: "A" | "B") =>
          before[device].entries.filter((row) => row.event === "DraftWhole").at(-1)!.id

        const expectedWhole = latest("A") > latest("B") ? before.A.whole : before.B.whole
        yield* lab.sync(order)
        let after = yield* SubscriptionRef.get(lab.state)
        assert.deepStrictEqual(after.A.fields, { id: "draft", title: "oat milk", done: true })
        assert.deepStrictEqual(after.B.fields, after.A.fields)
        assert.deepStrictEqual(after.A.whole, expectedWhole)
        assert.deepStrictEqual(after.B.whole, expectedWhole)
        assert.notDeepEqual(after.A.whole, after.A.fields)
        assert.strictEqual(after.A.entries.length, 6)
        // Import the same actual IDs again, in both exchange orders.
        yield* lab.sync(order === "A" ? "B" : "A")
        after = yield* SubscriptionRef.get(lab.state)
        assert.strictEqual(after.A.entries.length, 6)
        assert.strictEqual(after.B.entries.length, 6)
        assert.deepStrictEqual(after.A.fields, { id: "draft", title: "oat milk", done: true })
      }).pipe(Effect.scoped, Effect.provide(ReplicaLabLive))
  )

  it.effect(
    "same-field conflict follows actual entry-ID order with " + order + " arriving first",
    () =>
      Effect.gen(function* () {
        const lab = yield* ReplicaLab
        yield* lab.edit("A", { title: Title.make("A's choice") })
        yield* lab.edit("B", { title: Title.make("B's choice") })
        const before = yield* SubscriptionRef.get(lab.state)

        const id = (device: "A" | "B") =>
          before[device].entries.filter((row) => row.event === "DraftFields").at(-1)!.id

        const expected = id("A") > id("B") ? "A's choice" : "B's choice"
        yield* lab.sync(order)
        const after = yield* SubscriptionRef.get(lab.state)
        assert.strictEqual(after.A.fields!.title, expected)
        assert.deepStrictEqual(after.A.fields, after.B.fields)
      }).pipe(Effect.scoped, Effect.provide(ReplicaLabLive))
  )
}

it.effect(
  "simulated transport refuses reused entry identity with different bytes, including within a batch",
  () =>
    Effect.gen(function* () {
      const identity = yield* EventLog.makeIdentity
      const one = yield* makeDraftDevice(identity)
      const two = yield* makeDraftDevice(identity)
      yield* one.seed
      const entries = yield* one.journal.entries
      assert.isDefined(entries[0])
      const { id, primaryKey, payload } = entries[0]
      const collision = new EventJournal.Entry({ id, primaryKey, payload, event: "other event" })
      const before = yield* one.inspect
      assert.instanceOf(yield* one.receive([collision]).pipe(Effect.flip), EntryCollision)
      assert.deepStrictEqual(yield* one.inspect, before)
      assert.instanceOf(
        yield* two.receive([entries[0], collision]).pipe(Effect.flip),
        EntryCollision
      )
      assert.deepStrictEqual((yield* two.inspect).entries, [])
    }).pipe(Effect.scoped, Effect.provide(EventLogEncryption.layerSubtle))
)

it.effect(
  "fresh worlds have only the shared initial draft, with independent journals and edit bounds",
  () =>
    Effect.gen(function* () {
      const a = Context.get(yield* Layer.build(ReplicaLabLive), ReplicaLab)
      const b = Context.get(yield* Layer.build(ReplicaLabLive), ReplicaLab)

      for (let i = 0; i < 34; i++) {
        yield* a.edit("A", { title: Title.make("edit " + i) })
      }

      assert.strictEqual(SubscriptionRef.getUnsafe(a.state).edits, 32)
      assert.strictEqual(SubscriptionRef.getUnsafe(a.state).A.entries.length, 66)
      assert.deepStrictEqual(SubscriptionRef.getUnsafe(b.state).A.fields, {
        id: "draft",
        title: "Buy milk",
        done: false
      })
      assert.strictEqual(SubscriptionRef.getUnsafe(b.state).A.entries.length, 2)
    }).pipe(Effect.scoped)
)
