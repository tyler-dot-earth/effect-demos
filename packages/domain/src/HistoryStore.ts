import { home } from "./List.ts"
import type { ListId } from "./List.ts"
// What history needs from a database, and nothing about which one. The Worker
// plugs in D1 (src/history-d1.ts); tests plug in the memory one below.
import type { Page, PageRequest } from "@alchemy.run/domain/Query"
import type { RuntimeContext } from "alchemy/RuntimeContext"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { Actor } from "./Actor.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"

export const HistoryEntry = Schema.Struct({
  // Which event this came from, so saving it twice can't make two entries.
  id: Schema.String,
  todoId: TodoId,
  change: Schema.Literals([
    "added",
    "ticked off",
    "unticked",
    "removed",
    "cleared",
    "offered",
    "took over",
    "kept",
    "moved out",
    "moved in"
  ]),
  title: Title,
  // Who did it. Nobody clears a todo: it clears itself.
  by: Schema.NullOr(Actor),
  at: Schema.DateTimeUtc
})

export interface HistoryEntry extends Schema.Schema.Type<typeof HistoryEntry> {}

export class HistoryStore extends Context.Service<
  HistoryStore,
  {
    readonly save: (
      entries: ReadonlyArray<HistoryEntry>,
      list?: ListId
    ) => Effect.Effect<void, never, RuntimeContext>
    // Newest first, a page at a time: `after` is the cursor the page before
    // ended on.
    readonly page: (
      request: PageRequest,
      list?: ListId
    ) => Effect.Effect<Page<HistoryEntry>, never, RuntimeContext>
  }
>()("Todos/HistoryStore") {}

// The order is newest first by time, and among entries at the same moment, the
// one saved last. So a cursor is where a page ended in that order: its time,
// and its place in the saving order ("<at>:<seq>"). The next page starts
// strictly after it, so a change saved while you read doesn't shift a page or
// repeat an entry. Paging by offset would do both.
export interface Position {
  readonly at: number
  readonly seq: number
}

export const cursorOf = ({ at, seq }: Position, list: ListId = home) => `${list}:${at}:${seq}`

// Where a page starts. No cursor is the very start; one that isn't ours reads
// as the end, so it gets an empty page rather than a failure.
export const startOf = (after: string | undefined, list: ListId = home): Position => {
  if (after === undefined) {
    return { at: Number.MAX_SAFE_INTEGER, seq: Number.MAX_SAFE_INTEGER }
  }

  const [partition, time, position] = after.split(":")

  if (partition !== list) {
    return { at: -1, seq: -1 }
  }

  const [at, seq] = [Number(time), Number(position)]

  return Number.isSafeInteger(at) && Number.isSafeInteger(seq)
    ? { at: at, seq: seq }
    : { at: -1, seq: -1 }
}

// A page from up to one row more than asked for: that one says there's more.
export const pageFrom = (
  rows: ReadonlyArray<{ readonly entry: HistoryEntry; readonly seq: number }>,
  take: number,
  list: ListId = home
): Page<HistoryEntry> => {
  const kept = rows.slice(0, take)
  const last = kept.at(-1)

  return {
    entries: kept.map((row) => row.entry),
    cursor:
      rows.length > take && last !== undefined
        ? cursorOf({ at: DateTime.toEpochMillis(last.entry.at), seq: last.seq }, list)
        : null
  }
}

// The same order and cursors as the D1 store. test/history-store.test.ts runs
// one suite against both.
export const HistoryStoreMemory = Layer.sync(HistoryStore, () => {
  const saved = new Map<
    string,
    { readonly entry: HistoryEntry; readonly seq: number; readonly list: ListId }
  >()

  return {
    save: (entries, list = home) =>
      Effect.sync(() => {
        for (const entry of entries) {
          const key = list + ":" + entry.id

          if (!saved.has(key)) {
            saved.set(key, { entry, list, seq: saved.size + 1 })
          }
        }
      }),
    page: ({ after, take }, list = home) =>
      Effect.sync(() => {
        const start = startOf(after, list)
        const at = (row: { readonly entry: HistoryEntry }) => DateTime.toEpochMillis(row.entry.at)

        return pageFrom(
          Array.from(saved.values())
            .filter((row) => row.list === list)
            .filter((row) => at(row) < start.at || (at(row) === start.at && row.seq < start.seq))
            .sort((a, b) => at(b) - at(a) || b.seq - a.seq)
            .slice(0, take + 1),
          take,
          list
        )
      })
  }
})
