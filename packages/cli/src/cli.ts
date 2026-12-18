import { home, work } from "@todos/domain/List.ts"
// A command line for the running server:  pnpm todo --help
// Parsing, validation, and help text come from these declarations.
import * as Domain from "@alchemy.run/domain"
import { generatedApi as api } from "./api.ts"
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Effect, Layer, Schema, Stream } from "effect"
import { Argument, CliError, Command, Flag } from "effect/cli"
import { FetchHttpClient } from "effect/http"
import { RpcClientError } from "effect/rpc"
import { actorFromEnv, apiUrl, connectFromEnv } from "@todos/ui/connect.ts"
import { ActorFromInput } from "@todos/domain/Actor.ts"
import { TitleFromInput } from "@todos/domain/Title.ts"
import { newTodoId, TodoId } from "@todos/domain/Todo.id.ts"
import type { TodoItem } from "@todos/domain/TodoList.view.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { sendAs } from "@todos/domain/session.ts"
import { describeOwner, explainProblem, Problem } from "@todos/ui/logic.ts"

const render = (todo: TodoItem, me: string) => {
  const owner = describeOwner(todo, me)

  return `${todo.done ? "✓" : "○"} ${todo.id}  ${todo.title}${owner === "" ? "" : `  (${owner})`}`
}

const isProblem = Schema.is(Problem)

const messageFor = (error: unknown) =>
  // The domain's refusals, in the same words the UIs use.
  isProblem(error)
    ? explainProblem(error)
    : error instanceof RpcClientError.RpcClientError
      ? "can't reach the server. is `pnpm dev` running?"
      : String(error)

// A UserError prints as one clean line and exits 1, with no stack trace.
const explain = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.mapError(
    effect,
    (cause) => new CliError.UserError({ cause, userMessage: messageFor(cause) })
  )

// The domain schemas validate arguments too, so a bad value never leaves the shell.
const id = Argument.String("id").pipe(Argument.withSchema(TodoId))

// "strong": answer once the list includes this change, not just once it's saved.
const strong = { consistency: "strong" } as const

const listFlag = Flag.ChoiceWithValue("list", [
  ["home", home],
  ["work", work]
]).pipe(
  Flag.withDefault(home),
  Flag.withDescription("Home (default) or Work, which requires sam or alex")
)

const add = Command.make(
  "add",
  { list: listFlag, title: Argument.String("title").pipe(Argument.withSchema(TitleFromInput)) },
  Effect.fn(function* ({ title, list }) {
    const todos = yield* TodosApi.Client
    const id = newTodoId()
    const me = yield* actorFromEnv
    yield* todos.AddTodo({ id, title, list }, strong)
    yield* Console.log(render({ id, title, done: false, owner: me, offeredTo: null }, me))
  }, explain)
).pipe(Command.withDescription("Add a todo"))

const list = Command.make(
  "list",
  {
    list: listFlag,
    open: Flag.Boolean("open").pipe(
      Flag.withDescription("Only unfinished todos"),
      Flag.withDefault(false)
    )
  },
  Effect.fn(function* ({ open, list }) {
    const todos = yield* TodosApi.Client
    const me = yield* actorFromEnv
    const view = yield* todos.TodoList.get(list)
    const rows = (view?.todos ?? []).filter((todo) => !open || !todo.done)
    yield* Effect.forEach(rows, (todo) => Console.log(render(todo, me)), { discard: true })
  }, explain)
).pipe(Command.withDescription("List todos"))

const done = Command.make(
  "done",
  { id, list: listFlag },
  Effect.fn(function* ({ id, list }) {
    const todos = yield* TodosApi.Client
    yield* todos.MarkTodo({ id, done: true, list }, strong)
    yield* Console.log(`done ${id}`)
  }, explain)
).pipe(Command.withDescription("Mark a todo as done"))

const remove = Command.make(
  "rm",
  { id, list: listFlag },
  Effect.fn(function* ({ id, list }) {
    const todos = yield* TodosApi.Client
    yield* todos.RemoveTodo({ id, list }, strong)
    yield* Console.log(`removed ${id}`)
  }, explain)
).pipe(Command.withDescription("Remove a todo"))

const give = Command.make(
  "give",
  { list: listFlag, id, to: Argument.String("to").pipe(Argument.withSchema(ActorFromInput)) },
  Effect.fn(function* ({ id, to, list }) {
    const todos = yield* TodosApi.Client
    yield* todos.OfferTodo({ id, to, list }, strong)
    yield* Console.log(`offered ${id} to ${to}. it's theirs once they take it.`)
  }, explain)
).pipe(Command.withDescription("Offer one of your todos to someone"))

const answer = (accept: boolean) =>
  Command.make(
    accept ? "take" : "decline",
    { id, list: listFlag },
    Effect.fn(function* ({ id, list }) {
      const todos = yield* TodosApi.Client
      yield* todos.AnswerOffer({ id, accept, list }, strong)
      yield* Console.log(`${accept ? "took" : "declined"} ${id}`)
    }, explain)
  ).pipe(
    Command.withDescription(
      accept ? "Take a todo offered to you" : "Turn down a todo offered to you"
    )
  )

const move = Command.make(
  "move",
  {
    id,
    list: listFlag,
    to: Flag.ChoiceWithValue("to", [
      ["home", home],
      ["work", work]
    ])
  },
  Effect.fn(function* ({ id, list, to }) {
    yield* (yield* TodosApi.Client).MoveTodo({ id, list, to }, strong)
    yield* Console.log(`moved ${id} to ${to === work ? "Work" : "Home"}`)
  }, explain)
).pipe(Command.withDescription("Move your todo without changing its identity"))

const watch = Command.make(
  "watch",
  { list: listFlag },
  Effect.fn(function* ({ list }) {
    const todos = yield* TodosApi.Client
    const me = yield* actorFromEnv
    yield* todos.TodoList.watch(list).pipe(
      Stream.runForEach(({ state }) =>
        Console.log(["──", ...(state?.todos ?? []).map((todo) => render(todo, me))].join("\n"))
      )
    )
  }, explain)
).pipe(Command.withDescription("Print the list every time it changes (Ctrl+C to stop)"))

// Not written here at all: one subcommand per call, with the domain's own
// schemas as flags, JSON out, and a refusal as JSON on stderr. (The same
// calls the server gives agents.)
//   pnpm todo api add-todo --id milk --title "buy milk"
//   pnpm todo api recent-history --take 5

// The raw calls go over plain HTTP, as you.
const overHttp = Layer.unwrap(
  Effect.zipWith(apiUrl, actorFromEnv, (url, me) =>
    Layer.merge(
      Domain.protocolHttp(`${url}/api`).pipe(Layer.provide(FetchHttpClient.layer)),
      sendAs(me)
    )
  )
)

Command.make("todo").pipe(
  // You're TODO_ACTOR, or your login name.
  Command.withDescription("Manage todos on the demo server"),
  Command.withSubcommands([
    move,
    add,
    list,
    done,
    remove,
    give,
    answer(true),
    answer(false),
    watch,
    api
  ]),
  Command.run({ version: "1.0.0" }),
  Effect.provide(Layer.mergeAll(connectFromEnv, overHttp, NodeServices.layer)),
  NodeRuntime.runMain
)
