import { home, work } from "@todos/domain/List.ts"
// One set of expectations for history storage, run against both stores: the
// memory one tests use, and the D1 one the Worker uses (over a local SQLite
// with the real migrations applied). If they ever disagree, this says so.
import * as Cloudflare from "@alchemy.run/cloudflare"
import { assert, describe, it } from "@effect/vitest"
import { RuntimeContext } from "alchemy/RuntimeContext"
import { DateTime, Effect, Layer } from "effect"
import { readdirSync, readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import type { SQLInputValue } from "node:sqlite"
import { HistoryStore, HistoryStoreMemory } from "@todos/domain/HistoryStore.ts"
import type { HistoryEntry } from "@todos/domain/HistoryStore.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { historyStoreOver } from "../src/history-d1.ts"
import { sam } from "@todos/domain/testing.ts"

type D1Database = Parameters<Cloudflare.D1.PreparedStatement["_build"]>[0]

// The stack owns the database, so its migrations sit next to alchemy.run.ts.
const migrations = new URL("../../../migrations/", import.meta.url)

// Just enough of a D1 database for the store: prepared statements and batches,
// answered by node's own SQLite.
const sqliteD1 = () => {
  const sqlite = new DatabaseSync(":memory:")

  for (const file of readdirSync(migrations)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"))
  }

  const statement = (sql: string, params: ReadonlyArray<unknown> = []) => ({
    bind: (...values: Array<unknown>) => statement(sql, values),
    all: async () => ({
      results: sqlite.prepare(sql).all(...(params as Array<SQLInputValue>)),
      success: true,
      meta: {}
    }),
    run: async () => {
      sqlite.prepare(sql).run(...(params as Array<SQLInputValue>))

      return { results: [], success: true, meta: {} }
    }
  })

  const database = {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: Array<ReturnType<typeof statement>>) => {
      sqlite.exec("BEGIN")

      try {
        const results = []

        for (const each of statements) {
          results.push(await each.run())
        }

        sqlite.exec("COMMIT")

        return results
      } catch (error) {
        sqlite.exec("ROLLBACK")
        throw error
      }
    }
  }

  const raw = Effect.succeed(database as unknown as D1Database)

  return {
    raw,
    prepare: (sql: string) => new Cloudflare.D1.PreparedStatement(sql, [], raw),
    exec: () => Effect.die("not used"),
    batch: (statements) =>
      Effect.flatMap(raw, (db) =>
        Effect.promise(() => db.batch(statements.map((each) => each._build(db))))
      )
  } satisfies Cloudflare.D1.QueryDatabaseClient
}

const stores = {
  memory: HistoryStoreMemory,
  d1: Layer.sync(HistoryStore, () => historyStoreOver(sqliteD1()))
}

const entry = (id: string, change: HistoryEntry["change"], at: number): HistoryEntry => ({
  id,
  todoId: TodoId.make("milk"),
  change,
  title: "buy milk",
  by: sam,
  at: DateTime.makeUnsafe(at)
})

// The first page, as the old "most recent" read.
const newest = (history: HistoryStore["Service"], take: number) =>
  Effect.map(history.page({ after: undefined, take }), (page) => page.entries)

for (const [name, store] of Object.entries(stores)) {
  describe(`history in ${name}`, () => {
    const run = <A>(
      body: (history: HistoryStore["Service"]) => Effect.Effect<A, never, RuntimeContext>
    ) =>
      Effect.gen(function* () {
        return yield* body(yield* HistoryStore)
      }).pipe(Effect.provide([store, RuntimeContext.phantom]))

    it.effect(
      "the same move event has one row per list and list cursors cannot cross partitions",
      () =>
        run((history) =>
          Effect.gen(function* () {
            const one = entry("move:2", "moved out", 2000)
            const other = { ...one, change: "moved in" as const }
            yield* history.save([entry("add:1", "added", 1000), one], home)
            yield* history.save([other, entry("later:3", "ticked off", 3000)], work)
            yield* history.save([one], home)
            yield* history.save([other], work)
            const a = yield* history.page({ after: undefined, take: 1 }, home)
            const b = yield* history.page({ after: undefined, take: 10 }, work)
            assert.deepStrictEqual(
              a.entries.map((row) => row.change),
              ["moved out"]
            )
            assert.deepStrictEqual(
              b.entries.map((row) => row.change),
              ["ticked off", "moved in"]
            )
            assert.deepStrictEqual(yield* history.page({ after: a.cursor!, take: 10 }, work), {
              entries: [],
              cursor: null
            })
            assert.deepStrictEqual(
              (yield* history.page({ after: a.cursor!, take: 10 }, home)).entries.map(
                (row) => row.change
              ),
              ["added"]
            )
          })
        )
    )

    it.effect("saving the same change twice keeps one", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([entry("milk:1", "added", 1000)])
          yield* history.save([entry("milk:1", "added", 1000), entry("milk:2", "ticked off", 2000)])
          assert.deepStrictEqual(
            (yield* newest(history, 10)).map((each) => each.id),
            ["milk:2", "milk:1"]
          )
        })
      )
    )

    it.effect("newest first by time, not by when it was saved", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([entry("milk:2", "ticked off", 2000)])
          yield* history.save([entry("milk:1", "added", 1000), entry("milk:3", "unticked", 3000)])
          assert.deepStrictEqual(
            (yield* newest(history, 10)).map((each) => each.id),
            ["milk:3", "milk:2", "milk:1"]
          )
        })
      )
    )

    it.effect("at the same moment, the one saved last comes first", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([entry("milk:1", "added", 1000), entry("milk:2", "ticked off", 1000)])
          assert.deepStrictEqual(
            (yield* newest(history, 10)).map((each) => each.id),
            ["milk:2", "milk:1"]
          )
        })
      )
    )

    it.effect("gives back at most the limit, and what it saved", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([])
          yield* history.save([1, 2, 3].map((seq) => entry(`milk:${seq}`, "added", seq * 1000)))
          const recent = yield* newest(history, 2)
          assert.deepStrictEqual(recent, [
            entry("milk:3", "added", 3000),
            entry("milk:2", "added", 2000)
          ])
        })
      )
    )

    it.effect("pages run on from where the last one ended, and the last has no cursor", () =>
      run((history) =>
        Effect.gen(function* () {
          // Two at the same moment, so a page boundary falls between them.
          yield* history.save(
            [1, 2, 2, 3, 4].map((at, i) => entry(`milk:${i + 1}`, "added", at * 1000))
          )
          const first = yield* history.page({ after: undefined, take: 2 })
          assert.deepStrictEqual(
            first.entries.map((each) => each.id),
            ["milk:5", "milk:4"]
          )
          assert.isNotNull(first.cursor)
          const second = yield* history.page({ after: first.cursor ?? undefined, take: 2 })
          assert.deepStrictEqual(
            second.entries.map((each) => each.id),
            ["milk:3", "milk:2"]
          )
          const last = yield* history.page({ after: second.cursor ?? undefined, take: 2 })
          assert.deepStrictEqual(last, { entries: [entry("milk:1", "added", 1000)], cursor: null })
        })
      )
    )

    it.effect("a change saved while you page doesn't move the next page", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([1, 2, 3].map((seq) => entry(`milk:${seq}`, "added", seq * 1000)))
          const first = yield* history.page({ after: undefined, take: 1 })
          // Newer than everything: it belongs before the first page, not in the next.
          yield* history.save([entry("milk:4", "added", 4000)])
          const next = yield* history.page({ after: first.cursor ?? undefined, take: 1 })
          assert.deepStrictEqual(
            next.entries.map((each) => each.id),
            ["milk:2"]
          )
        })
      )
    )

    it.effect("a page that fits exactly says there's no more", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([1, 2].map((seq) => entry(`milk:${seq}`, "added", seq * 1000)))
          assert.isNull((yield* history.page({ after: undefined, take: 2 })).cursor)
        })
      )
    )

    it.effect("a cursor that isn't one of ours gets an empty page", () =>
      run((history) =>
        Effect.gen(function* () {
          yield* history.save([entry("milk:1", "added", 1000)])
          assert.deepStrictEqual(yield* history.page({ after: "nonsense", take: 5 }), {
            entries: [],
            cursor: null
          })
        })
      )
    )
  })
}
