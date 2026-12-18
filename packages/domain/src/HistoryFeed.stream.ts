import { Effect } from "effect"
import { ReadSession } from "./Session.middleware.ts"
import { CurrentActor } from "./CurrentActor.context.ts"
import { NotListMember, requireMember } from "./List.ts"
// A live "history changed" signal. The UIs listen to it, so they know when to
// ask the database again, whoever made the change.
import { Event as DomainEvent, Stream as DomainStream } from "@alchemy.run/domain"
import { TodoId } from "./Todo.id.ts"
import { ListId } from "./TodoList.view.ts"

export class HistoryChanged extends DomainEvent("HistoryChanged", { todoId: TodoId }) {}

export class HistoryFeed extends DomainStream(
  "HistoryFeed",
  {
    key: ListId,
    middleware: [ReadSession],
    rejects: [NotListMember],
    entries: [HistoryChanged]
  },
  { description: "A signal each time history changes in one permitted list." }
) {}

export const HistoryFeedLive = HistoryFeed.toLayer(
  Effect.succeed(
    Effect.fn(function* ({ key }) {
      yield* requireMember(key, (yield* CurrentActor).name)
    })
  )
)
