import { Schema } from "effect"
import { ListId, home, NotListMember, requireMember } from "./List.ts"
import { CurrentActor } from "./CurrentActor.context.ts"
import { ReadSession } from "./Session.middleware.ts"
// A query asks the store a question. Views are pushed to you; queries you ask.
// This one is paged: each answer is a page and the cursor of the next.
import { Query as DomainQuery } from "@alchemy.run/domain"
import { Effect } from "effect"
import { History } from "./History.projection.ts"
import { HistoryEntry, HistoryStore } from "./HistoryStore.ts"

export class RecentHistory extends DomainQuery(
  "RecentHistory",
  {
    input: { list: Schema.optionalKey(ListId) },
    middleware: [ReadSession],
    rejects: [NotListMember],
    success: HistoryEntry,
    paged: true,
    // Right after your own change, the answer waits until History has saved it.
    waitsFor: [History]
  },
  {
    description:
      "Changes in one permitted list, newest first, a page at a time. Omit list for Home."
  }
) {}

export const RecentHistoryLive = RecentHistory.toLayer(
  Effect.gen(function* () {
    const store = yield* HistoryStore

    return Effect.fn(function* ({ list = home }, page) {
      yield* requireMember(list, (yield* CurrentActor).name)

      return yield* store.page(page, list)
    })
  }),
  // How big a page is lives with the handler, not the question.
  { take: { default: 20, max: 100 } }
)
