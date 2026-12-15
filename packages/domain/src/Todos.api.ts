// What clients may call. The typed client, the UI services, and the plain HTTP
// + OpenAPI version are all derived from this.
import * as Domain from "@alchemy.run/domain"
import { Todos } from "./Todos.model.ts"

export class TodosApi extends Domain.Api("TodosApi", {
  model: Todos,
  commands: ["MoveTodo", "AddTodo", "MarkTodo", "RemoveTodo", "OfferTodo", "AnswerOffer"],
  views: ["TodoList"],
  streams: ["HistoryFeed"],
  queries: ["RecentHistory"]
}) {}
