import { TodoMoved } from "./MoveTodo.command.ts"
import { listOf } from "./List.ts"
// A projection copies events into a store you own: here, one database row for
// every change to any todo.
//
//   events ──▶ History ──▶ HistoryStore (the database)
//                 └──────▶ HistoryFeed (tells the UIs)
import * as Domain from "@alchemy.run/domain"
import { Effect, Match } from "effect"
import { TodoAdded } from "./AddTodo.command.ts"
import { TodoCleared } from "./ClearTodo.command.ts"
import { HistoryChanged, HistoryFeed } from "./HistoryFeed.stream.ts"
import { HistoryStore } from "./HistoryStore.ts"
import { TodoMarked } from "./MarkTodo.command.ts"
import { TodoOffered } from "./OfferTodo.command.ts"
import { TodoRemoved } from "./RemoveTodo.command.ts"
import { OfferWithdrawn, TodoHandedOver } from "./SettleOffer.command.ts"
import { Todo } from "./Todo.aggregate.ts"
import { ListId } from "./TodoList.view.ts"

export class History extends Domain.Projection(
  "History",
  {
    from: [Todo],
    key: ListId,
    keyOf: {
      Todo: ({ event }) => (event._tag === "TodoMoved" ? undefined : listOf(event)),
      TodoMoved: { source: ({ event }) => event.from, destination: ({ event }) => event.to }
    },
    on: [
      TodoMoved,
      TodoAdded,
      TodoMarked,
      TodoRemoved,
      TodoCleared,
      TodoOffered,
      TodoHandedOver,
      OfferWithdrawn
    ],
    writes: [HistoryFeed]
  },
  { description: "Saves changes per list, with a move delivered to its source and destination." }
) {}

type Kept =
  | TodoAdded
  | TodoMarked
  | TodoRemoved
  | TodoCleared
  | TodoOffered
  | TodoHandedOver
  | OfferWithdrawn

// What happened, and who did it.
const entryOf = Match.type<Kept>().pipe(
  Match.tagsExhaustive({
    TodoAdded: ({ by }) => ({ change: "added" as const, by }),
    TodoMarked: ({ done, by }) => ({
      change: done ? ("ticked off" as const) : ("unticked" as const),
      by
    }),
    TodoRemoved: ({ by }) => ({ change: "removed" as const, by }),
    TodoCleared: () => ({ change: "cleared" as const, by: null }),
    TodoOffered: ({ from }) => ({ change: "offered" as const, by: from }),
    TodoHandedOver: ({ to }) => ({ change: "took over" as const, by: to }),
    OfferWithdrawn: ({ owner }) => ({ change: "kept" as const, by: owner })
  })
)

export const HistoryLive = History.toLayer(
  Effect.gen(function* () {
    const store = yield* HistoryStore
    const feed = yield* HistoryFeed

    return Effect.fn(function* (batch) {
      // This can be handed the same event twice, so the id is the event's own.
      yield* store.save(
        batch.map(({ key, source, event, envelope }) => ({
          id: `${envelope.stream}:${envelope.seq}`,
          todoId: source.id,
          ...(event._tag === "TodoMoved"
            ? {
                change: key === event.from ? ("moved out" as const) : ("moved in" as const),
                by: event.by
              }
            : entryOf(event)),
          title: event.title,
          at: envelope.at
        })),
        batch[0]?.key
      )

      // Only after saving, so whoever hears this finds the row there.
      for (const input of batch) {
        yield* feed.append(input, new HistoryChanged({ todoId: input.source.id }))
      }
    })
  })
)
