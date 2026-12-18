// Two disposable replicas; transport is one explicit in-memory batch exchange.
import { Context, Effect, Layer, Schema, SubscriptionRef } from "effect"
import { EventGroup, EventJournal, EventLog, EventRow } from "effect/eventlog"
import { makeLocalJournal } from "./local-event-log.ts"
import { Reactivity } from "effect/reactivity"
import { Title } from "@todos/domain/Title.ts"

export const Device = Schema.Literals(["A", "B"])

export type Device = typeof Device.Type

export const Draft = Schema.Struct({
  id: Schema.Literal("draft"),
  title: Title,
  done: Schema.Boolean
})

const Fields = EventRow.make("DraftFields", { key: "id", schema: Draft })

const Events = EventGroup.empty
  .add({ tag: "DraftWhole", primaryKey: (draft) => draft.id, payload: Draft })
  .add(Fields)

const schema = EventLog.schema(Events)

type DraftEdit =
  | { readonly event: "DraftWhole"; readonly payload: typeof Draft.Type }
  | ReturnType<typeof Fields.set | typeof Fields.patch>

export class EntryCollision extends Schema.TaggedError<EntryCollision>()("EntryCollision", {
  id: Schema.String
}) {}

export const editLimit = 32

// The seed and each edit write two entries, one whole task and one field entry.
// After syncing, a device can hold all edits made on either device.
const journalEntryLimit = 2 * (editLimit + 1)

const Projection = Schema.Struct({
  whole: Schema.NullOr(Draft),
  fields: Schema.NullOr(Draft),
  entries: Schema.Array(Schema.Struct({ id: Schema.String, event: Schema.String })).check(
    Schema.isMaxLength(journalEntryLimit)
  )
})

export const ReplicaState = Schema.Struct({
  A: Projection,
  B: Projection,
  edits: Schema.Int,
  exchanges: Schema.Int
})

export const initialDraft = { id: "draft" as const, title: Title.make("Buy milk"), done: false }

// The stores are projection callbacks, not another event transport or merge engine.
export const makeDraftDevice = (
  identity: typeof EventLog.Identity.Service,
  existingJournal?: typeof EventJournal.EventJournal.Service
) =>
  Effect.gen(function* () {
    let whole: typeof Draft.Type | null = null
    let fields: typeof Draft.Type | null = null

    const handlers = EventLog.group(Events, (h) =>
      h
        .handle("DraftWhole", ({ payload, conflicts }) =>
          Effect.sync(() => {
            // Whole-record last-entry-wins: an older write has no surviving fields.
            if (conflicts.length === 0) {
              whole = payload
            }
          })
        )
        .handle(
          "DraftFields",
          EventRow.handler(Fields, {
            set: (row) =>
              Effect.sync(() => {
                fields = row
              }),
            patch: (_, patch) =>
              Effect.sync(() => {
                if (fields !== null) {
                  fields = { ...fields, ...patch }
                }
              }),
            remove: () =>
              Effect.sync(() => {
                fields = null
              })
          })
        )
    )

    const journal = existingJournal ?? (yield* EventJournal.makeMemory)

    const context = yield* Layer.build(
      EventLog.layer(schema, handlers).pipe(
        Layer.provide([
          Layer.succeed(EventLog.Identity, identity),
          Layer.succeed(EventJournal.EventJournal, journal)
        ])
      )
    )

    const log = Context.get(context, EventLog.EventLog)
    const registry = Context.get(context, EventLog.Registry)
    const storeId = yield* EventLog.CurrentStoreId
    const remoteId = EventJournal.makeRemoteIdUnsafe()

    const replay = EventLog.makeReplayFromRemote({
      handlers: registry.handlers,
      reactivityKeys: registry.reactivityKeys,
      storeId,
      identity,
      reactivity: yield* Reactivity.make,
      logAnnotations: { service: "DraftLab", effect: "exchange" }
    })

    const receive = (incoming: ReadonlyArray<EventJournal.Entry>) =>
      Effect.gen(function* () {
        // Use the real journal codec rather than pass mutable object references.
        const encoded = yield* EventJournal.Entry.encodeArray(incoming).pipe(Effect.orDie)
        const copied = yield* EventJournal.Entry.decodeArray(encoded).pipe(Effect.orDie)
        const known = yield* journal.entriesById(copied.map((entry) => entry.id)).pipe(Effect.orDie)

        const seen = new Map(
          known.filter((entry) => entry !== undefined).map((entry) => [entry.idString, entry])
        )

        for (const a of copied) {
          const b = seen.get(a.idString)

          // The memory journal deduplicates by ID. Reject a corrupt reused identity
          // at this simulated transport boundary instead of silently calling it equal.
          if (
            b &&
            (a.event !== b.event ||
              a.primaryKey !== b.primaryKey ||
              a.payload.length !== b.payload.length ||
              a.payload.some((value, j) => value !== b.payload[j]))
          ) {
            return yield* new EntryCollision({ id: a.idString })
          }

          seen.set(a.idString, a)
        }

        yield* journal
          .writeFromRemote({
            remoteId,
            entries: copied.map(
              (entry, i) => new EventJournal.RemoteEntry({ entry, remoteSequence: i + 1 })
            ),
            effect: (batch) => Effect.forEach(batch, replay, { discard: true }).pipe(Effect.orDie)
          })
          .pipe(Effect.orDie)
      }).pipe(journal.withLock(storeId))

    return {
      journal,
      receive,
      seed: log
        .writeMany<typeof Events, DraftEdit>({
          schema,
          events: [{ event: "DraftWhole", payload: initialDraft }, Fields.set(initialDraft)]
        })
        .pipe(Effect.orDie, Effect.asVoid),
      edit: (patch: { readonly title?: typeof Title.Type; readonly done?: boolean }) =>
        Effect.suspend(() => {
          if (!whole) {
            return Effect.die("Seed the draft before editing")
          }

          return log
            .writeMany<typeof Events, DraftEdit>({
              schema,
              events: [
                { event: "DraftWhole", payload: { ...whole, ...patch } },
                Fields.patch("draft", patch)
              ]
            })
            .pipe(Effect.orDie, Effect.asVoid)
        }),
      inspect: Effect.map(journal.entries, (entries) => ({
        whole,
        fields,
        entries: entries.map((entry) => ({ id: entry.idString, event: entry.event }))
      })).pipe(Effect.orDie)
    }
  })

const Pair = Schema.Struct({ whole: Schema.NullOr(Draft), fields: Schema.NullOr(Draft) })

export const Exchange = Schema.Struct({
  before: Schema.Struct({ A: Pair, B: Pair }),
  after: Schema.Struct({ A: Pair, B: Pair }),
  added: Schema.Int
})

export class ReplicaLab extends Context.Service<
  ReplicaLab,
  {
    readonly state: SubscriptionRef.SubscriptionRef<typeof ReplicaState.Type>
    readonly edit: (
      device: Device,
      patch: { readonly title?: typeof Title.Type; readonly done?: boolean }
    ) => Effect.Effect<void>
    readonly sync: (first: Device) => Effect.Effect<typeof Exchange.Type, EntryCollision>
  }
>()("ReplicaLab") {}

export const ReplicaLabLive = Layer.effect(
  ReplicaLab,
  Effect.gen(function* () {
    const { identity, journal } = yield* makeLocalJournal
    const A = yield* makeDraftDevice(identity, journal)
    const B = yield* makeDraftDevice(identity)
    yield* A.seed
    yield* B.receive(yield* A.journal.entries.pipe(Effect.orDie)).pipe(Effect.orDie)

    const state = yield* SubscriptionRef.make<typeof ReplicaState.Type>({
      A: yield* A.inspect,
      B: yield* B.inspect,
      edits: 0,
      exchanges: 0
    })

    const publish = Effect.gen(function* () {
      const a = yield* A.inspect,
        b = yield* B.inspect

      yield* SubscriptionRef.update(state, (s) => ({ ...s, A: a, B: b }))
    })

    return {
      state,
      edit: (device, patch) =>
        Effect.gen(function* () {
          const allowed = yield* SubscriptionRef.modify(state, (s) => [
            s.edits < editLimit,
            s.edits < editLimit ? { ...s, edits: s.edits + 1 } : s
          ])

          if (!allowed) {
            return
          }

          yield* (device === "A" ? A : B).edit(patch)
          yield* publish
        }),
      sync: (first) =>
        Effect.gen(function* () {
          // Snapshot both journals before either import; each receives the other's
          // genuine offline entries, in the selected order. No network or polling.
          const before = { A: yield* A.inspect, B: yield* B.inspect }

          const a = yield* A.journal.entries.pipe(Effect.orDie),
            b = yield* B.journal.entries.pipe(Effect.orDie)

          if (first === "A") {
            yield* B.receive(a)
            yield* A.receive(b)
          } else {
            yield* A.receive(b)
            yield* B.receive(a)
          }

          yield* SubscriptionRef.update(state, (s) => ({ ...s, exchanges: s.exchanges + 1 }))
          yield* publish
          const after = { A: yield* A.inspect, B: yield* B.inspect }

          return {
            before,
            after,
            added:
              after.A.entries.length +
              after.B.entries.length -
              before.A.entries.length -
              before.B.entries.length
          }
        })
    }
  })
)
