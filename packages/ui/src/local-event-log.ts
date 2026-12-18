// Ephemeral local journals for the app shelf and the two-device explanation.
// No persistence, remote registration or shared identity between mounts.
import { Effect } from "effect"
import { EventJournal, EventLog, EventLogEncryption } from "effect/eventlog"

export const makeLocalJournal = Effect.gen(function* () {
  const identity = yield* EventLog.makeIdentity.pipe(Effect.provide(EventLogEncryption.layerSubtle))

  return { identity, journal: yield* EventJournal.makeMemory }
})

export const localJournalAvailable = () =>
  typeof globalThis.crypto?.getRandomValues === "function" &&
  typeof globalThis.crypto?.subtle?.deriveKey === "function"
