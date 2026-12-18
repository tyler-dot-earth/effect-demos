// The plain HTTP side: generated from the domain Api, served here from memory.
import { assert, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { actorHeader } from "@todos/domain/Session.middleware.ts"
import { TodoNotFound } from "@todos/domain/TodoNotFound.rejection.ts"
import { HttpRoutes } from "../src/http.ts"
import { TodosInMemory } from "@todos/domain/testing.ts"

const server = Effect.acquireRelease(
  Effect.sync(() =>
    HttpRouter.toWebHandler(
      HttpRoutes.pipe(Layer.provide(TodosInMemory), Layer.provide(HttpServer.layerServices)),
      { disableLogger: true }
    )
  ),
  ({ dispose }) => Effect.promise(dispose)
)

it.effect("serves the domain as JSON, with an OpenAPI document", () =>
  Effect.gen(function* () {
    const { handler } = yield* server

    const call = (path: string, body?: unknown) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(
            `http://test${path}`,
            body === undefined
              ? {}
              : {
                  method: "POST",
                  headers: { "content-type": "application/json", [actorHeader]: "sam" },
                  body: JSON.stringify(body)
                }
          )
        )

        return { status: response.status, body: (await response.json()) as unknown }
      })

    const added = yield* call("/AddTodo", {
      input: { id: "milk", title: "buy milk" },
      consistency: "strong"
    })

    assert.strictEqual(added.status, 200)

    const listed = yield* call("/TodoList/all")
    assert.deepStrictEqual(listed.body, {
      todos: [{ id: "milk", title: "buy milk", done: false, owner: "sam", offeredTo: null }]
    })

    // A domain rejection becomes the status it declares.
    const missing = yield* call("/MarkTodo", { input: { id: "nope", done: true } })
    assert.deepStrictEqual(missing, {
      status: 404,
      body: Schema.encodeSync(TodoNotFound)(new TodoNotFound())
    })

    const spec = yield* call("/openapi.json")
    assert.deepStrictEqual(
      Object.keys(
        Schema.decodeUnknownSync(
          Schema.Struct({ paths: Schema.Record(Schema.String, Schema.Unknown) })
        )(spec.body).paths
      ).sort(),
      [
        "/AddTodo",
        "/AnswerOffer",
        "/MarkTodo",
        "/MoveTodo",
        "/OfferTodo",
        "/RecentHistory",
        "/RemoveTodo",
        "/TodoList/{key}",
        "/TodoList/{key}/watch"
      ]
    )
  })
)

it.effect(
  "real HTTP reads and watch endpoints enforce list membership while headerless Home stays guest",
  () =>
    Effect.gen(function* () {
      const { handler } = yield* server

      const request = (path: string, actor?: string, input?: unknown) =>
        Effect.promise(() => {
          const init: RequestInit = {}

          if (actor !== undefined) {
            init.headers = { [actorHeader]: actor, "content-type": "application/json" }
          }

          if (input !== undefined) {
            init.method = "POST"
            init.body = JSON.stringify({ input, consistency: "strong" })
          }

          return handler(new Request("http://test" + path, init))
        })

      const added = yield* request("/AddTodo", "sam", {
        id: "http-work",
        title: "private HTTP task",
        list: "work"
      })

      assert.strictEqual(added.status, 200)
      const publicHome = yield* request("/TodoList/all")
      assert.strictEqual(publicHome.status, 200)
      assert.deepStrictEqual(yield* Effect.promise(() => publicHome.json()), null)

      for (const path of ["/TodoList/work", "/TodoList/work/watch", "/RecentHistory?list=work"]) {
        const denied = yield* path.startsWith("/RecentHistory")
          ? Effect.promise(() =>
              handler(
                new Request("http://test/RecentHistory", {
                  method: "QUERY",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ input: { list: "work" } })
                })
              )
            )
          : request(path)

        assert.strictEqual(denied.status, 403, path)
        const text = yield* Effect.promise(() => denied.text())
        assert.notInclude(text, "private HTTP task")
        assert.include(text, "NotListMember")
      }

      const permitted = yield* request("/TodoList/work", "alex")
      assert.strictEqual(permitted.status, 200)
      assert.include(
        JSON.stringify(yield* Effect.promise(() => permitted.json())),
        "private HTTP task"
      )
      const moved = yield* request("/MoveTodo", "sam", { id: "http-work", list: "work", to: "all" })
      assert.strictEqual(moved.status, 200)
      const homeAfter = yield* request("/TodoList/all")
      assert.include(
        JSON.stringify(yield* Effect.promise(() => homeAfter.json())),
        "private HTTP task"
      )
      const watch = yield* request("/TodoList/all/watch", "sam")
      assert.strictEqual(watch.status, 200)
      const reader = watch.body!.getReader()
      yield* Effect.addFinalizer(() => Effect.promise(() => reader.cancel()))
      const first = yield* Effect.promise(() => reader.read())
      assert.include(new TextDecoder().decode(first.value), "private HTTP task")
    })
)
