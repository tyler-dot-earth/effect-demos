import { toCli } from "@alchemy.run/domain/Cli"
import { TodosApi } from "@todos/domain/Todos.api.ts"

export const generatedApi = toCli(TodosApi, {
  name: "api",
  description: "Call the Api directly, JSON in and out",
  expose: [
    "MoveTodo",
    "AddTodo",
    "MarkTodo",
    "RemoveTodo",
    "OfferTodo",
    "AnswerOffer",
    "TodoList.get",
    "RecentHistory"
  ]
})
