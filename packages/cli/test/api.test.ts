import * as Domain from "@alchemy.run/domain"
import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { assert, it } from "@effect/vitest"
import { Console, Effect, Layer } from "effect"
import { Command } from "effect/cli"
import { HttpServer } from "effect/http"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { TodosInMemory } from "@todos/domain/testing.ts"
import { guest } from "@todos/domain/Actor.ts"
import { home, work } from "@todos/domain/List.ts"
import { sendAs } from "@todos/domain/session.ts"
import { generatedApi } from "../src/api.ts"

const Served = Layer.unwrap(Effect.map(TodosApi, (api) => HttpServer.serve()(api.fetch))).pipe(
  Layer.provide(TodosInMemory),
  Layer.provideMerge(NodeHttpServer.layerTest)
)

const Transport = Domain.protocolHttp("").pipe(Layer.provideMerge(Served))

it.live("the actual generated CLI adds, moves, reads Work and refuses a nonmember read", () =>
  Effect.gen(function* () {
    const output: Array<string> = []
    const baseConsole = yield* Console.Console

    const run = (args: Array<string>) =>
      Command.runWith(generatedApi, { version: "test", renderErrors: false })(args).pipe(
        Effect.provideService(Console.Console, {
          ...baseConsole,
          log: (...args: ReadonlyArray<unknown>) => {
            output.push(args.join(" "))
          }
        })
      )

    yield* run(["add-todo", "--id", "cli-move", "--title", "CLI task", "--consistency", "strong"])
    yield* run(["move-todo", "--id", "cli-move", "--to", "work", "--consistency", "strong"])
    yield* run(["todo-list", "get", "--key", "work"])
    assert.include(output.join("\n"), "CLI task")
    const client = yield* TodosApi.client
    assert.strictEqual((yield* client.TodoList.get(home))!.todos.length, 0)
    assert.strictEqual((yield* client.TodoList.get(work))!.todos.length, 1)

    const denied = yield* run(["todo-list", "get", "--key", "work"]).pipe(
      Effect.provide(sendAs(guest)),
      Effect.flip
    )

    assert.strictEqual(denied._tag, "CallRejected")
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Transport.pipe(Layer.provideMerge(sendAs("sam")), Layer.provideMerge(NodeServices.layer))
    )
  )
)
