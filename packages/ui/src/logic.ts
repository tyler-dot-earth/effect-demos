import { home, work, ListId, isMember, ListChanged, NotListMember } from "@todos/domain/List.ts"
// Everything the web and terminal UIs share: state, and what each user action
// does. No DOM and no terminal in here. Each UI only adds a view.
import { Cause, DateTime, Effect, Match, Option, Schedule, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Command,
  Component,
  Head,
  Route,
  Router,
  Subscription,
  UiSchema,
  Validation
} from "effect/ui"
import { Actor, ActorFromInput } from "@todos/domain/Actor.ts"
import { TodoIdTaken } from "@todos/domain/AddTodo.command.ts"
import { AlreadyOffered } from "@todos/domain/AlreadyOffered.rejection.ts"
import { NoOfferForYou } from "@todos/domain/AnswerOffer.command.ts"
import { NotYours } from "@todos/domain/NotYours.rejection.ts"
import { AlreadyDone, AlreadyYours } from "@todos/domain/OfferTodo.command.ts"
import { Unauthorized } from "@todos/domain/Session.middleware.ts"
import type { HistoryEntry } from "@todos/domain/HistoryStore.ts"
import { maxTitle, Title, TitleFromInput } from "@todos/domain/Title.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { TodoNotFound } from "@todos/domain/TodoNotFound.rejection.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import type { TodoItem } from "@todos/domain/TodoList.view.ts"
import { Presence } from "@todos/presence/client.ts"
import { Surface, Watching } from "@todos/presence/rpcs.ts"
import { TodosUi } from "./data.ts"

// Anything that isn't the domain saying no: the server didn't answer.
export class NoAnswer extends Schema.TaggedClass<NoAnswer>()("NoAnswer", {}) {}

// What went wrong with the last change, kept as data: the domain's own
// rejection, or no answer. The views put it in words.
export const Problem = Schema.Union([
  ListChanged,
  NotListMember,
  TodoIdTaken,
  TodoNotFound,
  NotYours,
  AlreadyOffered,
  AlreadyYours,
  AlreadyDone,
  NoOfferForYou,
  Unauthorized,
  NoAnswer
])

export type Problem = typeof Problem.Type

// Only unresolved Adds live here, in memory for this mounted session.
// A retry reuses both the normalized input and the adapter's command identity.
export const AddIntent = Schema.Struct({
  input: Schema.Struct({ id: TodoId, title: Title, list: Schema.optionalKey(ListId) }),
  state: Schema.Union([
    Schema.Struct({ _tag: Schema.Literal("Sending"), commandId: Schema.NullOr(Schema.String) }),
    TodosUi.AddTodo.error
  ])
})

export type AddIntent = typeof AddIntent.Type

export const addStatus = ({ state }: AddIntent): string => {
  switch (state._tag) {
    case "Sending":
      return state.commandId === null ? "adding…" : "retrying add…"
    case "Unknown":
      return "no answer: this add may already be saved"
    case "TimedOut":
      return "saved; the list was slow to catch up"
    case "Rejected":
      return explainProblem(state.rejection)
    case "Denied":
      return explainProblem(state.error)
  }
}

// One path with typed tab search. Browser URLs and terminal memory use the
// same routes. Missing or invalid tab values safely select Todos.
export const AppRoute = Route.union({
  Todos: Route.make("/", {
    search: {
      tab: Schema.optional(Schema.Literal("history")),
      list: Schema.optional(Schema.Literal("work"))
    }
  }),
  NotFound: Route.make("/*")
})

export type AppRoute = typeof AppRoute.Type

export const listOn = (route: AppRoute): ListId =>
  route._tag === "Todos" && route.search.list === "work" ? work : home

export const listInput = (list: ListId) => (list === home ? {} : { list })
const AppNavigation = Router.navigable(AppRoute)

// The pages you can pick, in the order they're offered.
export const Page = Schema.Literals(["Todos", "History"])

export type Page = typeof Page.Type

// Named for what the user wants, not the gesture: RequestedToggle is a click in
// the browser and Enter in the terminal.
export const TodoMessage = UiSchema.TaggedEnum({
  ChosePage: { page: Page },
  ChoseList: { list: ListId },
  RequestedMove: { id: TodoId, to: ListId },
  ChangedRoute: { route: AppRoute },
  ChangedDraft: { value: Schema.String },
  ChangedDraftIfCurrent: { expected: Schema.String, value: Schema.String },
  // The id comes with the message, so `update` stays pure.
  RequestedAdd: { id: TodoId },
  RequestedRetryAdd: { id: TodoId },
  SucceededAdd: { id: TodoId },
  FailedAdd: { id: TodoId, failure: TodosUi.AddTodo.error },
  RequestedToggle: { id: TodoId, done: Schema.Boolean },
  RequestedRemove: { id: TodoId },
  // Handing a todo on: pick it, type who, offer it. Or answer one offered to you.
  StartedOffer: { id: TodoId },
  ChangedOfferTo: { value: Schema.String },
  CancelledOffer: {},
  RequestedOffer: {},
  RequestedAnswer: { id: TodoId, accept: Schema.Boolean },
  SucceededWrite: { list: Schema.optionalKey(ListId) },
  FailedWrite: { problem: Problem, list: Schema.optionalKey(ListId) },
  ChangedWatching: { watching: Schema.NullOr(Watching) }
})

// Add keeps its full failure and retry identity. Other writes produce a notice.
type NonAddFailure =
  | typeof TodosUi.MoveTodo.error.Type
  | typeof TodosUi.MarkTodo.error.Type
  | typeof TodosUi.RemoveTodo.error.Type
  | typeof TodosUi.OfferTodo.error.Type
  | typeof TodosUi.AnswerOffer.error.Type

// Every way the domain can say no.
export type Rejection = Extract<
  NonAddFailure | typeof TodosUi.AddTodo.error.Type,
  { readonly _tag: "Rejected" }
>["rejection"]

// What to tell the user. The compiler makes sure every problem has a sentence.
export const explainProblem = (problem: Problem) =>
  Match.valueTags(problem, {
    ListChanged: () => "that todo changed lists. refresh before trying again",
    NotListMember: () => "you are not a member of that list",
    TodoIdTaken: () => "that todo already exists",
    TodoNotFound: () => "that todo is already gone",
    NotYours: () => "that one isn't yours",
    AlreadyOffered: () => "that one's on offer: wait for an answer",
    AlreadyYours: () => "that one's already yours",
    AlreadyDone: () => "that one's done: nothing to hand over",
    NoOfferForYou: () => "that offer isn't for you, or it's over",
    Unauthorized: () => "the server doesn't know who you are",
    NoAnswer: () => "no answer from the server"
  })

// A new rejection in the domain won't compile here until Problem has it.
const problemOf = (failure: NonAddFailure): Problem =>
  Match.valueTags(failure, {
    Rejected: ({ rejection }) => rejection,
    Denied: ({ error }) => error,
    Unknown: () => new NoAnswer()
  })

// A successful write needs no refetch: the change comes back on the live view.
const outcome = (list: ListId) => ({
  onSuccess: () => TodoMessage.SucceededWrite({ list }),
  onFailure: (failure: NonAddFailure) =>
    TodoMessage.FailedWrite({ list, problem: problemOf(failure) })
})

const sendAdd = (input: AddIntent["input"], commandId?: string) =>
  TodosUi.AddTodo.make(commandId === undefined ? { input } : { input, commandId }).pipe(
    Command.match({
      onSuccess: () => TodoMessage.SucceededAdd({ id: input.id }),
      onFailure: (failure) => TodoMessage.FailedAdd({ id: input.id, failure })
    })
  )

// The add form, checked with the domain's own Title. Errors show once you try
// to add, and clear as you fix them.
export const AddForm = Validation.make({
  title: {
    required: "give it a title",
    rules: [
      Validation.Rule.fromSchema(TitleFromInput, (value) =>
        value.trim() === "" ? "give it a title" : `keep it to ${maxTitle} characters`
      )
    ]
  }
})

export const emptyForm = AddForm.init({ title: "" })

// A form after trying to add a title one character too long. For the cases.
export const maxTitleCase = AddForm.submit(AddForm.init({ title: "a".repeat(maxTitle + 1) }))

// A name typed into "give to", if the domain takes it.
export const offerTo = Schema.decodeOption(ActorFromInput)

// What you can do with a todo, given who you are.
export const canChange = (todo: TodoItem, me: Actor) => todo.owner === me && todo.offeredTo === null
export const canOffer = (todo: TodoItem, me: Actor) => canChange(todo, me) && !todo.done
export const offeredToMe = (todo: TodoItem, me: Actor) => todo.offeredTo === me

// "sam's" when it isn't yours; "offered to alex" while it's on offer.
export const describeOwner = (todo: TodoItem, me: Actor) =>
  [
    todo.owner === me ? null : `${todo.owner}'s`,
    todo.offeredTo === null
      ? null
      : todo.offeredTo === me
        ? "offered to you"
        : `offered to ${todo.offeredTo}`
  ]
    .filter((part) => part !== null)
    .join(" · ")

// "sam ticked off buy milk". A clear has nobody behind it.
export const describeEntry = (entry: HistoryEntry) =>
  entry.change === "kept"
    ? `${entry.title} went back to ${entry.by}`
    : [entry.by, entry.change, entry.title].filter((part) => part !== null).join(" ")

// A live view that fails stays failed, so while it's down, keep asking again.
const reconnect = Subscription.make(
  "reconnect",
  Stream.fromEffectDrain(
    TodosUi.TodoList.invalidate().pipe(Effect.delay("2 seconds"), Effect.forever)
  )
)

// Every count the server pushes becomes a message.
const presence = Subscription.make(
  "presence",
  Stream.unwrap(
    Effect.map(Presence, ({ watching }) =>
      Stream.map(watching, (watching) => TodoMessage.ChangedWatching({ watching }))
    )
  )
)

export const TodoEvent = UiSchema.TaggedEnum({
  Added: { id: TodoId, title: Title, list: Schema.optionalKey(ListId) }
})

const TodoAppDef = Component.define({
  name: "TodoApp",
  // Where it starts. Later moves come from the Router, as ChangedRoute.
  // Who's using it. The commands go out under this name.
  props: Schema.Struct({
    route: AppRoute,
    me: Actor,
    drafts: Schema.optionalKey(Schema.Boolean),
    actorLinks: Schema.optionalKey(Schema.Boolean),
    // An embedded screen uses its page's title. The terminal keeps the default.
    windowTitle: Schema.optionalKey(Schema.String)
  }),
  model: Schema.Struct({
    route: AppRoute,
    me: Actor,
    // The todo being handed on, and who to, while you type the name.
    offering: Schema.NullOr(
      Schema.Struct({ id: TodoId, to: Schema.String, list: Schema.optionalKey(ListId) })
    ),
    form: AddForm.State,
    adds: Schema.Array(AddIntent),
    error: Schema.NullOr(Problem),
    watching: Schema.NullOr(Watching)
  }),
  message: TodoMessage,
  events: TodoEvent,
  queries: {
    // The TodoList view, kept up to date by the server for as long as it's shown.
    todos: {
      query: TodosUi.TodoList,
      dropPrevious: true,
      args: ($) => ({ key: listOn($.model.route) })
    }
  }
})

// `update` is pure: it returns the next state, plus Commands as plain data for
// the runtime to run. That's why it can be tested with no server and no screen.
export const TodoLogic = TodoAppDef.logic({
  init: ($) => ({
    route: $.props.route,
    me: $.props.me,
    offering: null,
    form: emptyForm,
    adds: [],
    error: null,
    watching: null
  }),
  update: {
    // Only asks the Router to move. The move comes back as ChangedRoute, the
    // same as a back button or a typed URL.
    ChosePage: ($, { page }) => {
      if (page === pageOf($.model.route)) {
        return $.model
      }

      const tab = page === "History" ? "history" : undefined

      return $.run(
        ($.model.route._tag === "Todos"
          ? Router.patchSearch(AppRoute, $.model.route, { tab }, { history: "push" })
          : AppNavigation.Todos.push({ search: { tab } })
        ).pipe(Command.asNoop)
      )
    },
    ChoseList: ($, { list }) => {
      if (list === listOn($.model.route)) {
        return $.model
      }

      const search = { list: list === work ? ("work" as const) : undefined }

      return $.run(
        ($.model.route._tag === "Todos"
          ? Router.patchSearch(AppRoute, $.model.route, search, { history: "push" })
          : AppNavigation.Todos.push({ search })
        ).pipe(Command.asNoop)
      )
    },
    ChangedRoute: ($, { route }) =>
      $.evolve(listOn(route) === listOn($.model.route) ? { route } : { route, error: null }),
    ChangedDraftIfCurrent: ($, { expected, value }) =>
      $.model.form.values.title === expected
        ? $.evolve({ form: AddForm.change($.model.form, "title", value) })
        : $.model,
    ChangedDraft: ($, { value }) =>
      $.evolve({ form: AddForm.change($.model.form, "title", value) }),
    // Read the draft as a Title, the same way the rule checked it. If it isn't
    // one, the form shows why and nothing is sent.
    RequestedAdd: ($, { id }) => {
      if (!isMember(listOn($.model.route), $.model.me)) {
        return $.evolve({ error: new NotListMember() })
      }

      if ($.model.adds.some((add) => add.input.id === id)) {
        return $.evolve({})
      }

      const form = AddForm.submit($.model.form)

      return Option.match(
        Option.flatMap(AddForm.validate(form).value, ({ title }) =>
          Schema.decodeOption(TitleFromInput)(title)
        ),
        {
          onNone: () => $.evolve({ form }),
          onSome: (title) => {
            const input = { id, title, ...listInput(listOn($.model.route)) }

            return $.evolve({
              form: emptyForm,
              adds: (adds) => [...adds, { input, state: { _tag: "Sending", commandId: null } }]
            }).run(sendAdd(input))
          }
        }
      )
    },
    RequestedRetryAdd: ($, { id }) => {
      const add = $.model.adds.find((add) => add.input.id === id)

      // Ignore another retry until this attempt has answered.
      if (add?.state._tag !== "Unknown") {
        return $.evolve({})
      }

      const commandId = add.state.commandId

      return $.evolve({
        adds: (adds) =>
          adds.map((a) => (a.input.id === id ? { ...a, state: { _tag: "Sending", commandId } } : a))
      }).run(sendAdd(add.input, commandId))
    },
    // A result touches only its own intent, never the current draft or another error.
    SucceededAdd: ($, { id }) => {
      const add = $.model.adds.find((add) => add.input.id === id)

      if (add?.state._tag !== "Sending") {
        return $.evolve({})
      }

      return $.evolve({ adds: (adds) => adds.filter((a) => a.input.id !== id) }).emit(
        TodoEvent.Added(add.input)
      )
    },
    FailedAdd: ($, { id, failure }) =>
      $.evolve({
        adds: (adds) => adds.map((a) => (a.input.id === id ? { ...a, state: failure } : a))
      }),
    RequestedToggle: ($, { id, done }) =>
      $.run(
        TodosUi.MarkTodo.make({ input: { id, done, ...listInput(listOn($.model.route)) } }).pipe(
          Command.match(outcome(listOn($.model.route)))
        )
      ),
    RequestedMove: ($, { id, to }) =>
      $.run(
        TodosUi.MoveTodo.make({ input: { id, to, ...listInput(listOn($.model.route)) } }).pipe(
          Command.match(outcome(listOn($.model.route)))
        )
      ),
    RequestedRemove: ($, { id }) =>
      $.run(
        TodosUi.RemoveTodo.make({ input: { id, ...listInput(listOn($.model.route)) } }).pipe(
          Command.match(outcome(listOn($.model.route)))
        )
      ),
    StartedOffer: ($, { id }) =>
      $.evolve({ offering: { id, to: "", ...listInput(listOn($.model.route)) } }),
    ChangedOfferTo: ($, { value }) =>
      $.evolve({ offering: (offering) => offering && { ...offering, to: value } }),
    CancelledOffer: ($) => $.evolve({ offering: null }),
    // Not a name the domain takes: nothing to send yet.
    RequestedOffer: ($) => {
      const offering = $.model.offering

      if (offering === null) {
        return $.evolve({})
      }

      return Option.match(offerTo(offering.to), {
        onNone: () => $.evolve({}),
        onSome: (to) =>
          $.evolve({ offering: null, error: null }).run(
            TodosUi.OfferTodo.make({
              input:
                offering.list === undefined
                  ? { id: offering.id, to }
                  : { id: offering.id, to, list: offering.list }
            }).pipe(Command.match(outcome(offering.list ?? home)))
          )
      })
    },
    RequestedAnswer: ($, { id, accept }) =>
      $.run(
        TodosUi.AnswerOffer.make({
          input: { id, accept, ...listInput(listOn($.model.route)) }
        }).pipe(Command.match(outcome(listOn($.model.route))))
      ),
    SucceededWrite: ($, { list }) =>
      list !== undefined && list !== listOn($.model.route) ? $.model : $.evolve({ error: null }),
    FailedWrite: ($, { problem, list }) =>
      list !== undefined && list !== listOn($.model.route) ? $.model : $.evolve({ error: problem }),
    ChangedWatching: ($, { watching }) => $.evolve({ watching })
  },
  // Subscriptions run only while they're listed, so `reconnect` stops once
  // the list is back.
  subscriptions: ($) => [
    Router.subscription(AppRoute, $.model.route, (route) => TodoMessage.ChangedRoute({ route })),
    presence,
    AsyncResult.isFailure($.queries.todos) && listReadProblem($.queries.todos) === null && reconnect
  ],
  // The tab title in the browser, the window title in a terminal.
  head: ($) => [Head.title($.props.windowTitle ?? "effect todos")]
})

// The history page is its own component: it asks for the history, and follows
// the feed, only while it's on screen.
//
// The history is asked for, not pushed. This listens for "it changed" and asks
// again, so changes made in other windows show up too.
const historyChanges = (list: ListId) =>
  Subscription.make(
    "historyChanges:" + list,
    Stream.unwrap(
      Effect.map(TodosApi.Client, (client) =>
        client.HistoryFeed.watch(list).pipe(
          Stream.tap(() => TodosUi.RecentHistory.invalidate({ input: listInput(list) })),
          // If the server goes away, keep trying until it's back.
          Stream.catchTags({ NotListMember: () => Stream.empty, Unauthorized: () => Stream.empty }),
          Stream.retry(Schedule.spaced("2 seconds")),
          Stream.ignore,
          Stream.drain
        )
      )
    )
  )

export const HistoryMessage = UiSchema.TaggedEnum({
  RequestedOlder: {},
  RequestedRetry: {}
})

export type HistoryMessage = typeof HistoryMessage.Type

// An infinite query: each "older" appends the next page to what's held.
const HistoryDef = Component.define({
  name: "History",
  props: Schema.Struct({ list: Schema.optionalKey(ListId) }),
  model: Schema.Null,
  message: HistoryMessage,
  queries: {
    history: {
      query: TodosUi.RecentHistory,
      dropPrevious: true,
      args: ($) => ({ input: listInput($.props.list ?? home) })
    }
  }
})

// The page a route shows. Anything unknown gets the todos.
export const pageOf = (route: AppRoute): Page =>
  route._tag === "Todos" && route.search.tab === "history" ? "History" : "Todos"

// Invalidate this read, retaining its pages; the notification stream is separate.
export const RetryHistory = Command.make(
  "RetryHistory",
  { args: { list: Schema.optionalKey(ListId) } },
  ({ list = home }) =>
    TodosUi.RecentHistory.invalidate({ input: listInput(list) }).pipe(Effect.as(Component.noop))
)

export const HistoryLogic = HistoryDef.logic({
  init: () => null,
  update: {
    RequestedOlder: ($) => $.loadMore("history"),
    RequestedRetry: ($) =>
      $.queries.history.waiting
        ? $.set(null)
        : $.run(RetryHistory.make(listInput($.props.list ?? home)))
  },
  subscriptions: ($) => [historyChanges($.props.list ?? home)]
})

type Todos = AsyncResult.AsyncResult<
  { readonly state: Option.Option<{ readonly todos: ReadonlyArray<TodoItem> }> },
  unknown
>

export const listReadProblem = (
  result: AsyncResult.AsyncResult<unknown, unknown>
): Problem | null => {
  if (!AsyncResult.isFailure(result)) {
    return null
  }

  const error = Option.getOrNull(Cause.findErrorOption(result.cause))

  if (typeof error !== "object" || error === null || !("_tag" in error)) {
    return null
  }

  const nested =
    error._tag === "Rejected" && "rejection" in error
      ? error.rejection
      : error._tag === "Denied" && "error" in error
        ? error.error
        : null

  return Schema.is(Problem)(nested) ? nested : null
}

// The rows to draw. Empty until the first answer, and for a list nobody has used.
export const todosIn = (result: Todos): ReadonlyArray<TodoItem> =>
  listReadProblem(result) !== null
    ? []
    : AsyncResult.value(result).pipe(
        Option.flatMap((snapshot) => snapshot.state),
        Option.match({ onNone: () => [], onSome: (list) => list.todos })
      )

type HistoryPages = AsyncResult.AsyncResult<
  Component.InfiniteData<typeof TodosUi.RecentHistory>,
  unknown
>

// Newest first, every page loaded so far. Empty until the first answer.
export const historyIn = (result: HistoryPages): ReadonlyArray<HistoryEntry> =>
  listReadProblem(result) !== null
    ? []
    : Option.match(AsyncResult.value(result), { onNone: () => [], onSome: (data) => data.items })

// Whether there's an older page, and whether it's on its way.
export const olderIn = (result: HistoryPages): "none" | "more" | "loading" | "failed" => {
  if (result.waiting || !AsyncResult.isSuccess(result)) {
    return "none"
  }

  const { more } = result.value

  return Match.valueTags(more, {
    Available: () => "more" as const,
    Loading: () => "loading" as const,
    Failed: () => "failed" as const,
    End: () => "none" as const
  })
}

// Presentation is derived from the query, including its retained success.
// A refresh failure must stay distinct even when the retained rows are empty.
export const historyStatusIn = (result: HistoryPages) => {
  if (listReadProblem(result) !== null) {
    return "denied"
  }

  const value = AsyncResult.value(result)

  if (result.waiting || AsyncResult.isInitial(result)) {
    return Option.isSome(value) ? "refreshing" : "loading"
  }

  if (AsyncResult.isFailure(result)) {
    return Option.isSome(value) ? "stale" : "failed"
  }

  return historyIn(result).length === 0 ? "empty" : "ready"
}

export const historyStatusText = {
  denied: "history access denied. choose a list you can access.",
  loading: "loading history…",
  refreshing: "refreshing history…",
  failed: "couldn't load history",
  stale: "couldn't refresh history. showing the last result",
  empty: "nothing yet. add a todo.",
  ready: ""
} as const

// "3:04:05 PM", in your own time zone.
export const timeOf = (entry: HistoryEntry) => DateTime.toDateUtc(entry.at).toLocaleTimeString()

// "2 web · 1 terminal"
export const describeWatching = (watching: Watching) =>
  Surface.literals
    .filter((surface) => watching[surface] > 0)
    .map((surface) => `${watching[surface]} ${surface}`)
    .join(" · ")
