// What a client can do and see, through the real typed client. Once straight
// into the model, once over a real HTTP server.
import * as Domain from "@alchemy.run/domain"
import { NodeHttpServer } from "@effect/platform-node"
import { assert, it } from "@effect/vitest"
import { Effect, Fiber, Layer, Stream } from "effect"
import { HttpServer } from "effect/http"
import { RpcMiddleware } from "effect/rpc"
import { TodoIdTaken } from "../src/AddTodo.command.ts"
import { NotYours } from "../src/NotYours.rejection.ts"
import { TodoId } from "../src/Todo.id.ts"
import { TodosApi } from "../src/Todos.api.ts"
import { allTodos } from "../src/TodoList.view.ts"
import { TodoNotFound } from "../src/TodoNotFound.rejection.ts"
import { Session, Unauthorized } from "../src/Session.middleware.ts"
import { sendAs } from "../src/session.ts"
import { alex, sam, TodosInMemory } from "../src/testing.ts"

const milk = TodoId.make("milk")

// A client that says who's sending.
const clientAs = (me: typeof sam) => TodosApi.clientInProcess.pipe(Effect.provide(sendAs(me)))

it.live("a refused command fails with the reason", () =>
  Effect.gen(function* () {
    const todos = yield* clientAs(sam)

    const missing = yield* todos.MarkTodo({ id: milk, done: true }).pipe(Effect.flip)
    assert.instanceOf(missing, TodoNotFound)

    yield* todos.AddTodo({ id: milk, title: "buy milk" })
    const taken = yield* todos.AddTodo({ id: milk, title: "buy oat milk" }).pipe(Effect.flip)
    assert.instanceOf(taken, TodoIdTaken)

    // Someone else's todo.
    const alexs = yield* clientAs(alex)
    const notYours = yield* alexs.MarkTodo({ id: milk, done: true }).pipe(Effect.flip)
    assert.instanceOf(notYours, NotYours)
  }).pipe(Effect.scoped, Effect.provide(TodosInMemory))
)

// No name, no changes: the Session middleware turns the request away.
const anonymous = TodosApi.clientInProcess.pipe(
  Effect.provide(RpcMiddleware.layerClient(Session, ({ next, request }) => next(request)))
)

it.live("a change with nobody's name on it is turned away", () =>
  Effect.gen(function* () {
    const todos = yield* anonymous
    const refused = yield* todos.AddTodo({ id: milk, title: "buy milk" }).pipe(Effect.flip)
    assert.instanceOf(refused, Unauthorized)
  }).pipe(Effect.scoped, Effect.provide(TodosInMemory))
)

// A test server on a random port, serving what the Worker serves at /api.
const Served = Layer.unwrap(Effect.map(TodosApi, (api) => HttpServer.serve()(api.fetch))).pipe(
  Layer.provide(TodosInMemory),
  Layer.provideMerge(NodeHttpServer.layerTest)
)

// The test server's HttpClient already points at it, hence no URL.
const OverHttp = Domain.protocolHttp("").pipe(
  Layer.provideMerge(Served),
  Layer.provideMerge(sendAs(sam))
)

it.live(
  "someone watching the list sees a change as it happens, over HTTP",
  () =>
    Effect.gen(function* () {
      const todos = yield* TodosApi.client

      const seen = yield* todos.TodoList.watch(allTodos).pipe(
        Stream.map(({ state }) => state?.todos.map((todo) => todo.title) ?? []),
        Stream.takeUntil((titles) => titles.length > 0),
        Stream.runCollect,
        Effect.forkChild
      )

      yield* todos.AddTodo({ id: milk, title: "buy milk" })

      assert.deepStrictEqual((yield* Fiber.join(seen)).at(-1), ["buy milk"])
    }).pipe(Effect.scoped, Effect.provide(OverHttp)),
  20_000
)
