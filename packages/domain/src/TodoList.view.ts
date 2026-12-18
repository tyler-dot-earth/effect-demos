import { ListId, home, listOf, NotListMember, requireMember } from "./List.ts"
import { CurrentActor } from "./CurrentActor.context.ts"
import { ReadSession } from "./Session.middleware.ts"

export { ListId } from "./List.ts"

// The read side: a view folds events from every todo into the list people see.
// It's what the UIs watch. Nobody reads the aggregate directly.
import * as Domain from "@alchemy.run/domain"
import { Effect, Schema } from "effect"
import { Actor } from "./Actor.ts"
import { Title } from "./Title.ts"
import { Todo } from "./Todo.aggregate.ts"
import { TodoId } from "./Todo.id.ts"

// Compatibility alias for the original default key.
export const allTodos = home

export const TodoItem = Schema.Struct({
  id: TodoId,
  title: Title,
  done: Schema.Boolean,
  owner: Actor,
  // Who it's on offer to, while it is.
  offeredTo: Schema.NullOr(Actor)
})

export interface TodoItem extends Schema.Schema.Type<typeof TodoItem> {}

type ListState = { readonly todos: ReadonlyArray<TodoItem> }

const change = (list: ListState, id: TodoId, patch: Partial<TodoItem>): ListState => ({
  todos: list.todos.map((todo) => (todo.id === id ? { ...todo, ...patch } : todo))
})

export class TodoList extends Domain.View(
  "TodoList",
  {
    from: [Todo],
    key: ListId,
    keyOf: {
      Todo: ({ event }) => (event._tag === "TodoMoved" ? undefined : listOf(event)),
      TodoMoved: { source: ({ event }) => event.from, destination: ({ event }) => event.to }
    },
    middleware: [ReadSession],
    rejects: [NotListMember],
    state: Schema.Struct({ todos: Schema.Array(TodoItem) }),
    initial: { todos: [] },
    evolve: {
      TodoAdded: (list, event, { source }) => ({
        todos: [
          ...list.todos,
          { id: source.id, title: event.title, done: false, owner: event.by, offeredTo: null }
        ]
      }),
      TodoMoved: {
        source: (list, _, { source }) => ({
          todos: list.todos.filter((todo) => todo.id !== source.id)
        }),
        destination: (list, event, { source }) => ({
          todos: [
            ...list.todos.filter((todo) => todo.id !== source.id),
            {
              id: source.id,
              title: event.title,
              done: event.done,
              owner: event.owner,
              offeredTo: null
            }
          ]
        })
      },
      TodoMarked: (list, event, { source }) => change(list, source.id, { done: event.done }),
      TodoOffered: (list, event, { source }) => change(list, source.id, { offeredTo: event.to }),
      TodoHandedOver: (list, event, { source }) =>
        change(list, source.id, { owner: event.to, offeredTo: null }),
      OfferWithdrawn: (list, _, { source }) => change(list, source.id, { offeredTo: null }),
      TodoRemoved: (list, _, { source }) => ({
        todos: list.todos.filter((todo) => todo.id !== source.id)
      }),
      TodoCleared: (list, _, { source }) => ({
        todos: list.todos.filter((todo) => todo.id !== source.id)
      })
    }
  },
  { description: "One permitted list’s todos, oldest first. Home is the legacy all key." }
) {}

export const TodoListLive = TodoList.toLayer(
  Effect.succeed(
    Effect.fn(function* ({ key }) {
      yield* requireMember(key, (yield* CurrentActor).name)
    })
  )
)
