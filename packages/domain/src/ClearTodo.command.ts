import { Schema } from "effect"
import { ListId } from "./List.ts"
import * as Domain from "@alchemy.run/domain"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"

export class TodoCleared extends Domain.Event("TodoCleared", {
  list: Schema.optionalKey(ListId),
  title: Title
}) {}

// Not in the Api, so clients can't send it: only the AutoClear policy schedules it.
// It never refuses. If the todo isn't ticked any more, it just does nothing.
export class ClearTodo extends Domain.Command(
  "ClearTodo",
  {
    input: { id: TodoId },
    events: [TodoCleared]
  },
  { description: "Remove a todo, but only if it's still ticked off." }
) {}
