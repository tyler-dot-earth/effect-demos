import { TodoListLive } from "./TodoList.view.ts"
import { HistoryFeedLive } from "./HistoryFeed.stream.ts"
// The code behind the parts of the model that do I/O. It still needs a
// HistoryStore and a Notifier: whoever runs the model picks which ones.
import { Layer } from "effect"
import { AutoClearLive } from "./AutoClear.policy.ts"
import { HandOffLive } from "./HandOff.saga.ts"
import { HandOffsLive } from "./HandOffs.policy.ts"
import { HistoryLive } from "./History.projection.ts"
import { RecentHistoryLive } from "./RecentHistory.query.ts"

export const TodosHandlers = Layer.mergeAll(
  TodoListLive,
  HistoryFeedLive,
  AutoClearLive,
  HandOffsLive,
  HandOffLive,
  HistoryLive,
  RecentHistoryLive
)
