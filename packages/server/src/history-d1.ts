import { home } from "@todos/domain/List.ts"
// The history database: Cloudflare D1 (SQLite). This declaration is all it
// takes for Alchemy to create it and run the files in migrations/, on your
// machine under `alchemy dev`.
import * as Cloudflare from "@alchemy.run/cloudflare"
import { DateTime, Effect, Layer, Schema } from "effect"
import { HistoryEntry, HistoryStore, pageFrom, startOf } from "@todos/domain/HistoryStore.ts"

const HistoryDatabase = Cloudflare.D1.Database("history", { migrations: "./migrations" })

// A row as SQLite returns it: the time is a number of milliseconds, and the
// rowid is its place in the saving order.
const Row = Schema.Struct({
  ...HistoryEntry.fields,
  at: Schema.DateTimeUtcFromMillis,
  seq: Schema.Number
})

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row))

// The store over any D1 client: the Worker's binding below, or a local SQLite
// in test/history-store.test.ts.
export const historyStoreOver = (
  db: Cloudflare.D1.QueryDatabaseClient
): HistoryStore["Service"] => {
  const insert = db.prepare(
    "INSERT INTO history (list_id, id, todo_id, change, title, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (list_id, id) DO NOTHING"
  )

  // Keyset paging: everything strictly after where the last page ended.
  const select = db.prepare(`
    SELECT id, todo_id AS todoId, change, title, actor AS "by", at, rowid AS seq
    FROM history
    WHERE list_id = ?1 AND (at < ?2 OR (at = ?2 AND rowid < ?3))
    ORDER BY at DESC, rowid DESC
    LIMIT ?4
  `)

  return {
    save: (entries, list = home) =>
      entries.length === 0
        ? Effect.void
        : db
            .batch(
              entries.map((entry) =>
                insert.bind(
                  list,
                  entry.id,
                  entry.todoId,
                  entry.change,
                  entry.title,
                  entry.by,
                  DateTime.toEpochMillis(entry.at)
                )
              )
            )
            .pipe(Effect.asVoid),
    page: ({ after, take }, list = home) => {
      const start = startOf(after, list)

      return select
        .bind(list, start.at, start.seq, take + 1)
        .all()
        .pipe(
          Effect.flatMap(({ results }) => Effect.orDie(decodeRows(results))),
          Effect.map((rows) =>
            pageFrom(
              rows.map(({ seq, ...entry }) => ({ entry, seq })),
              take,
              list
            )
          )
        )
    }
  }
}

export const HistoryStoreD1 = Layer.effect(
  HistoryStore,
  Effect.gen(function* () {
    return historyStoreOver(yield* Cloudflare.D1.QueryDatabase(yield* HistoryDatabase))
  })
)
