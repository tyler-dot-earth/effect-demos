import { listOf } from "./List.ts"
// Everything in the domain, in one place. Where it runs is someone else's
// choice: Durable Objects in the Worker, plain memory in the tests.
import * as Domain from "@alchemy.run/domain"
import { AutoClear } from "./AutoClear.policy.ts"
import { HandOff } from "./HandOff.saga.ts"
import { HandOffs } from "./HandOffs.policy.ts"
import { History } from "./History.projection.ts"
import { HistoryFeed } from "./HistoryFeed.stream.ts"
import { RecentHistory } from "./RecentHistory.query.ts"
import { Todo, TodoState } from "./Todo.aggregate.ts"
import { TodoList } from "./TodoList.view.ts"

const isListed = TodoState.guards.Listed

export class Todos extends Domain.Model("Todos", {
  aggregates: [Todo],
  views: [TodoList],
  policies: [AutoClear, HandOffs],
  sagas: [HandOff],
  projections: [History],
  streams: [HistoryFeed],
  queries: [RecentHistory],
  // Rules across the whole model. These say the list people see never
  // disagrees with the todos behind it.
  invariants: {
    // oxfmt-ignore
    EachTodoIsInItsCurrentList: (model) =>
      model.TodoList.every(list =>
        list.state.todos.every(item =>
          model.Todo.some(todo =>
            todo.id === item.id && isListed(todo.state) && listOf(todo.state) === list.id
          )
        )
      ),
    TheListShowsOnlyRealTodos: (model) =>
      model.TodoList.every((list) =>
        list.state.todos.every((item) =>
          model.Todo.some(
            (todo) =>
              todo.id === item.id &&
              isListed(todo.state) &&
              todo.state.title === item.title &&
              todo.state.done === item.done
          )
        )
      ),
    EveryTodoIsOnTheListOnce: (model) =>
      model.Todo.every(
        (todo) =>
          !isListed(todo.state) ||
          model.TodoList.flatMap((list) => list.state.todos).filter((item) => item.id === todo.id)
            .length === 1
      ),
    // The history projection is handed every change it keeps, once. (It writes
    // to a database the model can't see, so this is about what it was given.)
    EveryChangeReachesTheHistory: (model) =>
      model.History.length ===
      model.Todo.flatMap((todo) => todo.events)
        .filter(
          (event) =>
            // Answers and lapses aren't changes: how the offer ended is.
            event._tag !== "OfferAnswered" && event._tag !== "OfferLapsed"
        )
        .reduce((count, event) => count + (event._tag === "TodoMoved" ? 2 : 1), 0),
    // The list shows the same owner, and the same offer, as the todo.
    TheListKnowsWhoseItIs: (model) =>
      model.TodoList.every((list) =>
        list.state.todos.every((item) =>
          model.Todo.some(
            (todo) =>
              todo.id === item.id &&
              isListed(todo.state) &&
              todo.state.owner === item.owner &&
              (todo.state.offer?.to ?? null) === item.offeredTo
          )
        )
      )
  },
  // Where things end up once every reaction has run and every scheduled
  // command has fired.
  eventually: {
    NothingStaysTickedOff: (model) =>
      model.Todo.every((todo) => !isListed(todo.state) || !todo.state.done),
    // Yes, no, or a day passes: no todo is left on offer.
    EveryOfferIsSettled: (model) =>
      model.Todo.every((todo) => !isListed(todo.state) || todo.state.offer === null)
  },
  // Things that must be possible. Without these, an app that refused every
  // command would pass every rule above.
  sometimes: {
    ATodoCanBeTickedOff: (model) =>
      model.Todo.some((todo) => isListed(todo.state) && todo.state.done),
    TheListCanHoldTwoTodos: (model) => model.TodoList.some((list) => list.state.todos.length === 2),
    ATodoCanChangeHands: (model) =>
      model.Todo.some((todo) => todo.events.some((event) => event._tag === "TodoHandedOver"))
  }
}) {}
