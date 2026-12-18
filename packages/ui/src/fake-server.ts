// A pretend server for showing a screen on its own. Web and terminal cases both
// use it, and so do the scenes and the random-model test.
import * as Domain from "@alchemy.run/domain"
import { Data, DateTime, Effect, Layer, Option, Stream } from "effect"
import type { Actor } from "@todos/domain/Actor.ts"
import { HistoryStoreMemory } from "@todos/domain/HistoryStore.ts"
import type { HistoryEntry } from "@todos/domain/HistoryStore.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { allTodos } from "@todos/domain/TodoList.view.ts"
import type { TodoItem } from "@todos/domain/TodoList.view.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { TodosHandlers } from "@todos/domain/Todos.handlers.ts"
import { Todos } from "@todos/domain/Todos.model.ts"
import { NotifierNowhere } from "@todos/domain/notifier.ts"
import { alex, sam } from "@todos/domain/people.ts"
import { Presence } from "@todos/presence/client.ts"
import { sendAs, SessionLive } from "@todos/domain/session.ts"
import { Router } from "effect/ui"
import { TodosUi } from "./data.ts"
import { AppRoute } from "./logic.ts"

// The screens are sam's unless they say.
export { alex, sam }

export const milk: TodoItem = {
  id: TodoId.make("milk"),
  title: "buy milk",
  done: false,
  owner: sam,
  offeredTo: null
}

export const eggs: TodoItem = {
  id: TodoId.make("eggs"),
  title: "boil eggs",
  done: true,
  owner: sam,
  offeredTo: null
}

export const bread: TodoItem = {
  id: TodoId.make("bread"),
  title: "get bread",
  done: false,
  owner: alex,
  offeredTo: null
}

// What the live list sends.
export const listOf = (...todos: ReadonlyArray<TodoItem>) => ({
  state: Option.some({ todos }),
  cursor: todos.length
})

const ListFailure = Data.taggedEnum<typeof TodosUi.TodoList.error.Type>()

// A live list that answers once and stays open, and one that can't connect.
export const showing = (...todos: ReadonlyArray<TodoItem>) =>
  Stream.concat(Stream.succeed(listOf(...todos)), Stream.never)

export const serverDown = Stream.fail(ListFailure.Unknown())

// The real model, in memory. For the parts of a screen a case doesn't care
// about, and for making real data (see `afterwards`).
// It checks who's asking, as the Worker does.
const World = Todos.layer(TodosHandlers.pipe(Layer.provide(HistoryStoreMemory))).pipe(
  Layer.provide(Layer.merge(Domain.InMemory, NotifierNowhere)),
  Layer.provideMerge(SessionLive)
)

// A client of it that sends everything as sam.
export const Backend = TodosApi.layerClientInProcess.pipe(
  Layer.provide(Layer.merge(World, sendAs(sam)))
)

const clientAs = (me: Actor) => TodosApi.clientInProcess.pipe(Effect.provide(sendAs(me)))

// A pretend server: you say what the list and the history answer. The history
// is one page, or with `older`, more pages behind it.
export const fakeServer = ({
  history = [],
  older = [],
  todos = showing()
}: {
  readonly history?: ReadonlyArray<HistoryEntry>
  readonly older?: ReadonlyArray<ReadonlyArray<HistoryEntry>>
  readonly todos?: Stream.Stream<ReturnType<typeof listOf>, typeof TodosUi.TodoList.error.Type>
} = {}) =>
  Layer.mergeAll(
    TodosUi.TodoList.toLayer(() => todos),
    TodosUi.RecentHistory.toLayer((_, cursor) => {
      // The cursor is just the number of the page to give.
      const pages = [history, ...older]
      const at = Option.match(cursor, { onNone: () => 0, onSome: Number })

      return Effect.succeed({
        entries: pages[at] ?? [],
        cursor: at + 1 < pages.length ? String(at + 1) : null
      })
    }),
    // Changes never finish, so a case stays the way you found it.
    TodosUi.MoveTodo.toLayer(() => Effect.never),
    TodosUi.AddTodo.toLayer(() => Effect.never),
    TodosUi.MarkTodo.toLayer(() => Effect.never),
    TodosUi.RemoveTodo.toLayer(() => Effect.never),
    TodosUi.OfferTodo.toLayer(() => Effect.never),
    TodosUi.AnswerOffer.toLayer(() => Effect.never),
    Layer.succeed(Presence, { watching: Stream.never }),
    Backend
  )

// Not made up: do these things to the real model, then show what it says. If a
// rule or the list's folding changes, the screen changes with it.
//
// The steps hand back the receipts of the commands they sent, and the reads
// wait for exactly those writes: no polling, no counting changes.
type Client = (typeof TodosApi.Client)["Service"]

interface Receipt {
  readonly stream: string
  readonly version: number
  readonly sig?: string | undefined
}

// A receipt types its `sig` as maybe undefined and `atLeast` doesn't, which
// matters with exactOptionalPropertyTypes on. (Worth fixing upstream.)
const atLeastOf = ({ sig, stream, version }: Receipt) =>
  sig === undefined ? { stream, version } : { stream, version, sig }

interface People {
  readonly sam: Client
  readonly alex: Client
}

export const afterwards = (
  steps: (people: People) => Effect.Effect<ReadonlyArray<Receipt>, unknown, never>
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const todos = yield* clientAs(sam)
      const atLeast = (yield* steps({ sam: todos, alex: yield* clientAs(alex) })).map(atLeastOf)
      const { entries: history } = yield* todos.RecentHistory({}, { atLeast })
      const list = yield* todos.TodoList.get(allTodos, { atLeast })

      return fakeServer({ todos: showing(...(list?.todos ?? [])), history })
    }).pipe(Effect.orDie, Effect.scoped, Effect.provide(World))
  )

// A Router that starts on a page. A screen must hold the route its Router is
// at, so a case on a page gets both.
export const routerAt = (route: AppRoute) =>
  Router.memory({ routes: AppRoute, url: AppRoute.print(route) })

export const entry = (
  id: string,
  change: HistoryEntry["change"],
  at: string,
  by: Actor | null = sam
): HistoryEntry => ({
  id,
  todoId: milk.id,
  change,
  title: milk.title,
  by,
  at: DateTime.makeUnsafe(at)
})

// The app's props, as the router reads them, for someone.
export const propsAs = (me: Actor) =>
  Effect.map(Router.props(AppRoute), (props) => ({ ...props, me }))
