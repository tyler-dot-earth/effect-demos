// What clients may call. The typed client, the UI services, and the plain HTTP
// + OpenAPI version are all derived from this.
import { Api } from "@alchemy.run/domain"
import { Todos } from "./Todos.model.ts"

export class TodosApi extends Api("TodosApi", {
  model: Todos,
  commands: ["MoveTodo", "AddTodo", "MarkTodo", "RemoveTodo", "OfferTodo", "AnswerOffer"],
  views: ["TodoList"],
  streams: ["HistoryFeed"],
  queries: ["RecentHistory"]
}) {}
