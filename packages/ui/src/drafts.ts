// Explicit, bounded, per-mount local drafts. The EventRow projection is authority.
import { Context, Effect, Layer, Option, Schema, Semaphore, Stream, SubscriptionRef } from "effect"
import { EventGroup, EventJournal, EventLog, EventRow } from "effect/eventlog"
import { Atom, AtomRegistry } from "effect/reactivity"
import { Command, Query } from "effect/ui"
import { Actor } from "@todos/domain/Actor.ts"
import { Title, TitleFromInput } from "@todos/domain/Title.ts"
import { localJournalAvailable, makeLocalJournal } from "./local-event-log.ts"

const unavailable = (reason: string) => new DraftUnavailable({ reason })

export const savedDraftLimit = 5
export const draftSaveLimit = 32
export const SavedDraft = Schema.Struct({ id: Schema.String, title: Title })
const Rows = Schema.Array(SavedDraft).check(Schema.isMaxLength(savedDraftLimit))
const Fields = EventRow.make("SavedTitle", { key: "id", schema: SavedDraft })
const Events = EventGroup.empty.add(Fields)
const schema = EventLog.schema(Events)

const Status = Schema.Struct({
  count: Schema.Int,
  remaining: Schema.Int,
  available: Schema.Boolean
})

export class DraftUnavailable extends Schema.TaggedError<DraftUnavailable>()("DraftUnavailable", {
  reason: Schema.String
}) {}

export class DraftShelf extends Context.Service<
  DraftShelf,
  {
    readonly list: Stream.Stream<typeof Rows.Type>
    readonly status: Stream.Stream<typeof Status.Type>
    readonly save: (
      actor: typeof Actor.Type,
      value: string
    ) => Effect.Effect<typeof SavedDraft.Type, DraftUnavailable>
    readonly remove: (actor: typeof Actor.Type, id: string) => Effect.Effect<void, DraftUnavailable>
    readonly entries: Effect.Effect<number>
  }
>()("DraftShelf") {}

export const JournalCapability = Context.Reference("JournalCapability", {
  defaultValue: () => localJournalAvailable
})

export const makeDraftShelf = (actor: typeof Actor.Type) =>
  Effect.gen(function* () {
    const available = (yield* JournalCapability)()

    const state = yield* SubscriptionRef.make({
      rows: [] as ReadonlyArray<typeof SavedDraft.Type>,
      saves: 0
    })

    const registry = yield* AtomRegistry.AtomRegistry
    const source = Atom.subscriptionRef(state).pipe(Atom.keepAlive)

    const rows = Atom.make((get) => get(source).rows).pipe(
      Atom.withEquality(Schema.toEquivalence(Rows))
    )

    const status = Atom.make((get) => {
      const s = get(source)

      return { count: s.rows.length, remaining: draftSaveLimit - s.saves, available }
    }).pipe(Atom.withEquality(Schema.toEquivalence(Status)))

    const reads = {
      list: AtomRegistry.toStream(registry, rows),
      status: AtomRegistry.toStream(registry, status)
    }

    if (!available) {
      return DraftShelf.of({
        ...reads,
        entries: Effect.succeed(0),
        save: () =>
          Effect.fail(
            unavailable("Local drafts need Web Crypto. Todos still work without the shelf.")
          ),
        remove: () => Effect.fail(unavailable("Local drafts are unavailable."))
      })
    }

    const { identity, journal } = yield* makeLocalJournal

    const handlers = EventLog.group(Events, (h) =>
      h.handle(
        "SavedTitle",
        EventRow.handler(Fields, {
          set: (row) =>
            SubscriptionRef.update(state, (s) => ({ rows: [...s.rows, row], saves: s.saves + 1 })),
          patch: () => Effect.void,
          remove: (id) =>
            SubscriptionRef.update(state, (s) => ({
              ...s,
              rows: s.rows.filter((row) => row.id !== id)
            }))
        })
      )
    )

    const context = yield* Layer.build(
      EventLog.layer(schema, handlers).pipe(
        Layer.provide([
          Layer.succeed(EventLog.Identity, identity),
          Layer.succeed(EventJournal.EventJournal, journal)
        ])
      )
    )

    const log = Context.get(context, EventLog.EventLog)
    const lock = Semaphore.makeUnsafe(1)

    return DraftShelf.of({
      ...reads,
      entries: Effect.map(journal.entries, (entries) => entries.length).pipe(Effect.orDie),
      save: (who, value) =>
        lock.withPermit(
          Effect.gen(function* () {
            if (who !== actor) {
              return yield* unavailable("This shelf belongs to another actor.")
            }

            const title = Schema.decodeUnknownOption(TitleFromInput)(value)

            if (Option.isNone(title)) {
              return yield* unavailable("Use a valid todo title before setting it aside.")
            }

            const s = yield* SubscriptionRef.get(state)

            if (s.rows.length >= savedDraftLimit) {
              return yield* unavailable("Five drafts are saved. Remove one before saving another.")
            }

            if (s.saves === draftSaveLimit) {
              return yield* unavailable(
                "Shelf limit reached. Resume or copy titles before reloading for a fresh shelf."
              )
            }

            const row = { id: String(s.saves + 1), title: title.value }
            yield* log.write({ schema, ...Fields.set(row) }).pipe(Effect.orDie)

            return row
          })
        ),
      remove: (who, id) =>
        lock.withPermit(
          Effect.gen(function* () {
            if (who !== actor) {
              return yield* unavailable("This shelf belongs to another actor.")
            }

            if (!(yield* SubscriptionRef.get(state)).rows.some((row) => row.id === id)) {
              return
            }

            yield* log.write({ schema, ...Fields.remove(id) }).pipe(Effect.orDie)
          })
        )
    })
  })

export class DraftList extends Query.StreamService<DraftList>()("DraftList", {
  success: Rows,
  server: false
}) {}

export class DraftCount extends Query.StreamService<DraftCount>()("DraftCount", {
  success: Status,
  server: false
}) {}

export class SaveDraft extends Command.Service<SaveDraft>()("SaveDraft", {
  args: { actor: Actor, value: Schema.String },
  success: SavedDraft,
  error: DraftUnavailable,
  mode: "queue"
}) {}

export class RemoveDraft extends Command.Service<RemoveDraft>()("RemoveDraft", {
  args: { actor: Actor, id: Schema.String },
  error: DraftUnavailable
}) {}

export const DraftServices = (actor: typeof Actor.Type) =>
  Layer.mergeAll(
    DraftList.toLayer(Effect.map(DraftShelf, (s) => () => s.list)),
    DraftCount.toLayer(Effect.map(DraftShelf, (s) => () => s.status)),
    SaveDraft.toLayer(
      Effect.map(
        DraftShelf,
        (s) =>
          ({ actor, value }) =>
            s.save(actor, value)
      )
    ),
    RemoveDraft.toLayer(
      Effect.map(
        DraftShelf,
        (s) =>
          ({ actor, id }) =>
            s.remove(actor, id)
      )
    )
  ).pipe(
    Layer.provide(
      Layer.effect(DraftShelf, makeDraftShelf(actor)).pipe(Layer.provide(AtomRegistry.layer))
    )
  )

// Cases and terminal scenes do not create a local journal or Atom registry.
export const NoDraftServices = Layer.mergeAll(
  DraftList.toLayer(() => Stream.succeed([])),
  DraftCount.toLayer(() => Stream.succeed({ count: 0, remaining: 0, available: false })),
  SaveDraft.toLayer(() =>
    Effect.fail(new DraftUnavailable({ reason: "Local drafts are not enabled here." }))
  ),
  RemoveDraft.toLayer(() =>
    Effect.fail(new DraftUnavailable({ reason: "Local drafts are not enabled here." }))
  )
)
