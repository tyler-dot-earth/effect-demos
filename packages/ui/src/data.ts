// Effect UI services, derived from the Api: one Command per domain command and
// one live query per view. A paged query becomes an infinite one, which holds
// every page loaded so far. Nothing here is written per endpoint.
import * as DomainEffectUI from "@alchemy.run/domain/EffectUI"
import { Option } from "effect"
import { listOf } from "@todos/domain/List.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"

export const TodosUi = DomainEffectUI.make(TodosApi, {
  // Release an old list stream when its last reader leaves, rather than keeping it for five minutes.
  views: { TodoList: { idleTimeToLive: 0 } },
  commands: {
    // Add distinguishes a committed write awaiting its view from uncertainty.
    AddTodo: { consistency: "strong" },
    MarkTodo: {
      // Show the tick before the server answers. If it refuses, it undoes itself.
      optimistic: ({ input }, queries) => [
        queries.TodoList.patch({ key: listOf(input) }, (snapshot) => ({
          ...snapshot,
          state: Option.map(snapshot.state, (list) => ({
            todos: list.todos.map((todo) =>
              todo.id === input.id ? { ...todo, done: input.done } : todo
            )
          }))
        }))
      ]
    }
  },
  queries: {
    // The id keeps an entry from showing twice if pages ever overlap.
    RecentHistory: { key: (entry) => entry.id, take: 20 }
  }
})
