// Runnable examples over disposable memory. Request objects never open a socket.
import { make as makeInMemory } from "@alchemy.run/domain/InMemory"
import { Deferred, Effect, Fiber, Layer, Option, References, Stream, SubscriptionRef } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { pathToFileURL } from "node:url"
import { resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { Todos } from "@todos/domain/Todos.model.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { TodosHandlers } from "@todos/domain/Todos.handlers.ts"
import { HistoryStoreMemory } from "@todos/domain/HistoryStore.ts"
import { NotifierNowhere } from "@todos/domain/notifier.ts"
import { allTodos } from "@todos/domain/TodoList.view.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { sam } from "@todos/domain/people.ts"
import { actorHeader } from "@todos/domain/Session.middleware.ts"
import { sendAs, SessionLive } from "@todos/domain/session.ts"
import { HttpRoutes } from "./http.ts"

type Client = typeof TodosApi.Client.Service

type Receipt = Effect.Success<ReturnType<Client["AddTodo"]>>

type Outcome =
  | { readonly _tag: "Accepted"; readonly receipt: Receipt }
  | { readonly _tag: "Refused"; readonly error: Effect.Error<ReturnType<Client["AddTodo"]>> }

const outcome = (call: ReturnType<Client["AddTodo"]>): Effect.Effect<Outcome> =>
  call.pipe(
    Effect.match({
      onSuccess: (receipt) => ({ _tag: "Accepted" as const, receipt }),
      onFailure: (error) => ({ _tag: "Refused" as const, error })
    })
  )

const makeWorld = Effect.gen(function* () {
  const memory = makeInMemory()

  const domain = Todos.layer(TodosHandlers.pipe(Layer.provide(HistoryStoreMemory))).pipe(
    Layer.provide(Layer.merge(memory.layer, NotifierNowhere)),
    Layer.provideMerge(SessionLive)
  )

  const context = yield* Layer.build(domain)

  const client = TodosApi.clientInProcess.pipe(
    Effect.provideContext(context),
    Effect.provide(sendAs(sam))
  )

  const left = yield* client,
    right = yield* client

  const evidence = Effect.gen(function* () {
    yield* memory.control.drain

    return {
      commits: memory.control.commits.length,
      todos: (yield* left.TodoList.get(allTodos))?.todos ?? [],
      history: (yield* left.RecentHistory({}, { take: 100 })).entries
    }
  })

  return { context, left, right, evidence }
})

export const httpBoundaryExamples = Effect.scoped(
  Effect.gen(function* () {
    const world = yield* makeWorld

    const { handler } = yield* Effect.acquireRelease(
      Effect.sync(() =>
        HttpRouter.toWebHandler(
          HttpRoutes.pipe(
            Layer.provide(Layer.succeedContext(world.context)),
            Layer.provide(HttpServer.layerServices)
          ),
          { disableLogger: true }
        )
      ),
      ({ dispose }) => Effect.promise(dispose)
    )

    const call = (input: unknown, commandId: string, actor: boolean) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request("http://in-memory.invalid/AddTodo", {
            method: "POST",
            headers: actor
              ? { "content-type": "application/json", [actorHeader]: sam }
              : { "content-type": "application/json" },
            body: JSON.stringify({ input, commandId, consistency: "strong" })
          })
        )

        const text = await response.text()
        const contentType = response.headers.get("content-type")

        return {
          status: response.status,
          contentType,
          body:
            text === ""
              ? null
              : contentType?.includes("json")
                ? (JSON.parse(text) as unknown)
                : text
        }
      })

    const steps = [
      {
        name: "schema refuses blank title",
        input: { id: "http-todo", title: " " },
        commandId: "invalid",
        actor: true
      },
      {
        name: "middleware refuses missing actor",
        input: { id: "http-todo", title: "buy milk" },
        commandId: "anonymous",
        actor: false
      },
      {
        name: "valid Add commits",
        input: { id: "http-todo", title: "buy milk" },
        commandId: "accepted",
        actor: true
      },
      {
        name: "fresh command refuses occupied todo ID",
        input: { id: "http-todo", title: "buy milk" },
        commandId: "occupied",
        actor: true
      }
    ]

    return yield* Effect.forEach(steps, (step) =>
      Effect.gen(function* () {
        const before = yield* world.evidence
        const response = yield* call(step.input, step.commandId, step.actor)
        const after = yield* world.evidence

        return {
          name: step.name,
          ...response,
          commitsBefore: before.commits,
          commitsAfter: after.commits,
          todos: after.todos.length,
          historyEntries: after.history.length
        }
      })
    )
  })
)

// Both callers must reach this boundary before either may execute its real call.
const concurrent = (left: ReturnType<Client["AddTodo"]>, right: ReturnType<Client["AddTodo"]>) =>
  Effect.gen(function* () {
    const readyA = yield* Deferred.make<void>(),
      readyB = yield* Deferred.make<void>(),
      go = yield* Deferred.make<void>()

    const run = (ready: Deferred.Deferred<void>, call: ReturnType<Client["AddTodo"]>) =>
      Deferred.succeed(ready, undefined).pipe(
        Effect.andThen(Deferred.await(go)),
        Effect.andThen(outcome(call))
      )

    const a = yield* run(readyA, left).pipe(Effect.forkChild)
    const b = yield* run(readyB, right).pipe(Effect.forkChild)
    yield* Deferred.await(readyA)
    yield* Deferred.await(readyB)
    yield* Deferred.succeed(go, undefined)

    return yield* Effect.all([Fiber.join(a), Fiber.join(b)])
  })

const watch = (client: Client) =>
  Effect.gen(function* () {
    const latest = yield* SubscriptionRef.make<ReadonlyArray<string>>([])
    const ready = yield* Deferred.make<void>()
    yield* client.TodoList.watch(allTodos).pipe(
      Stream.runForEach((snapshot) =>
        SubscriptionRef.set(
          latest,
          (snapshot.state?.todos ?? []).map((row) => row.id)
        ).pipe(Effect.andThen(Deferred.succeed(ready, undefined)))
      ),
      Effect.forkScoped
    )
    yield* Deferred.await(ready).pipe(Effect.timeout("2 seconds"))

    return {
      see: (count: number) =>
        SubscriptionRef.changes(latest).pipe(
          Stream.filter((ids) => ids.length === count),
          Stream.runHead,
          Effect.map(
            Option.getOrThrowWith(
              () => new Error("Observer stopped before seeing " + count + " todos")
            )
          ),
          Effect.timeout("2 seconds")
        )
    }
  })

export const clientIdentityExamples = Effect.scoped(
  Effect.gen(function* () {
    const world = yield* makeWorld

    const a = yield* watch(world.left),
      b = yield* watch(world.right)

    const input = { id: TodoId.make("same-intent"), title: "same title" }
    const options = { commandId: "same-command", consistency: "strong" as const }

    const same = yield* concurrent(
      world.left.AddTodo(input, options),
      world.right.AddTodo(input, options)
    )

    const first = {
      name: "concurrent identical retry",
      outcomes: same,
      evidence: yield* world.evidence,
      observers: [yield* a.see(1), yield* b.see(1)]
    }

    const distinct = yield* concurrent(
      world.left.AddTodo(
        { id: TodoId.make("new-A"), title: "same title" },
        { commandId: "new-command-A", consistency: "strong" }
      ),
      world.right.AddTodo(
        { id: TodoId.make("new-B"), title: "same title" },
        { commandId: "new-command-B", consistency: "strong" }
      )
    )

    const second = {
      name: "two intentional same-title Adds",
      outcomes: distinct,
      evidence: yield* world.evidence,
      observers: [yield* a.see(3), yield* b.see(3)]
    }

    const changed = yield* outcome(
      world.right.AddTodo({ ...input, title: "changed payload" }, options)
    )

    const third = {
      name: "changed payload under accepted command ID",
      outcomes: [changed],
      evidence: yield* world.evidence,
      observers: [yield* a.see(3), yield* b.see(3)]
    }

    const occupied = yield* outcome(
      world.left.AddTodo(input, { ...options, commandId: "fresh-but-occupied" })
    )

    const fourth = {
      name: "fresh command for occupied todo ID",
      outcomes: [occupied],
      evidence: yield* world.evidence,
      observers: [yield* a.see(3), yield* b.see(3)]
    }

    return { independentClients: world.left !== world.right, rows: [first, second, third, fourth] }
  })
)

export const runBoundaryExamples = Effect.all({
  http: httpBoundaryExamples,
  identity: clientIdentityExamples
}).pipe(Effect.timeout("5 seconds"))

export const formatBoundaryExamples = (
  report: Effect.Success<typeof runBoundaryExamples>
): string => {
  const lines = ["HTTP boundary · disposable memory"]

  for (const row of report.http) {
    lines.push(
      row.name + " | " + row.status + " | commits +" + (row.commitsAfter - row.commitsBefore)
    )
  }

  lines.push(
    "Client identity · " +
      (report.identity.independentClients ? "two independent clients" : "shared client")
  )
  let before = 0

  for (const row of report.identity.rows) {
    const receipts = row.outcomes.flatMap((result) =>
      result._tag === "Accepted" ? [result.receipt] : []
    )

    const outcomes = row.outcomes
      .map((result) => (result._tag === "Accepted" ? "accepted" : result.error._tag))
      .sort()
      .join(", ")

    const same =
      receipts.length === 2
        ? " | same receipt " + (isDeepStrictEqual(receipts[0], receipts[1]) ? "yes" : "no")
        : ""

    const expected = row.evidence.todos.map((todo) => todo.id).sort()
    const agree = row.observers.every((ids) => isDeepStrictEqual([...ids].sort(), expected))
    lines.push(
      row.name +
        " | " +
        outcomes +
        " | commits +" +
        (row.evidence.commits - before) +
        same +
        " | observers " +
        (agree ? "agree on " + expected.length : "disagree")
    )
    before = row.evidence.commits
  }

  lines.push("All state is disposable memory. No socket or live backend was used.")

  return lines.join("\n")
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)

  if (args.length > 1 || (args.length === 1 && args[0] !== "--json")) {
    process.stderr.write("Usage: pnpm lab:boundaries [--json]\n")
    process.exitCode = 2
  } else {
    // This command alone keeps startup diagnostics off its report/stdout.
    const report = await Effect.runPromise(
      runBoundaryExamples.pipe(Effect.provideService(References.MinimumLogLevel, "None"))
    )

    process.stdout.write(
      (args[0] === "--json" ? JSON.stringify(report, null, 2) : formatBoundaryExamples(report)) +
        "\n"
    )
  }
}
