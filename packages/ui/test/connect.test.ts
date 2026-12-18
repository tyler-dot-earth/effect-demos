// Actual connect.ts protocol against a disposable loopback server, never a preview.
import { protocolWebSocket } from "@alchemy.run/domain"
import { NodeHttpServer } from "@effect/platform-node"
import { assert, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Stream } from "effect"
import { HttpServer, HttpServerRequest } from "effect/http"
import { FetchHttpClient } from "effect/http"
import { Socket } from "effect/socket"
import { createServer } from "node:http"
import { afterEach, beforeEach, vi } from "vitest"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { TodosInMemory } from "@todos/domain/testing.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { home, work, NotListMember } from "@todos/domain/List.ts"
import { sendAs } from "@todos/domain/session.ts"
import { connect } from "../src/connect.ts"

let upgradeActors: Array<string | undefined> = []

beforeEach(() => {
  upgradeActors = []
})

const Served = Layer.unwrap(
  Effect.map(TodosApi, (api) =>
    HttpServer.serve()(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest

        if (request.headers.upgrade === "websocket") {
          upgradeActors.push(request.headers["x-todo-actor"])
        }

        return yield* api.fetch
      })
    )
  )
).pipe(
  Layer.provide(TodosInMemory),
  Layer.provideMerge(NodeHttpServer.layer(createServer, { host: "127.0.0.1", port: 0 }))
)

afterEach(() => vi.unstubAllGlobals())

it.live(
  "connect carries Sam's identity on actual read RPCs, with authorized Work streams/history and denied guest reads",
  () =>
    Effect.gen(function* () {
      const address = (yield* HttpServer.HttpServer).address

      if (address._tag !== "InetAddressV4") {
        return assert.fail("expected an ephemeral TCP server")
      }

      const url = "http://127.0.0.1:" + address.port
      const packets: Array<{ tag: string; actor: string | null }> = []
      const nativeFetch = globalThis.fetch
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        assert.strictEqual(new URL(request.url).origin, url)
        const text = await request.clone().text()

        for (const line of text.trim().split("\n").filter(Boolean)) {
          const packet = JSON.parse(line)

          for (const message of Array.isArray(packet) ? packet : [packet]) {
            if (message._tag === "Request") {
              packets.push({
                tag: message.tag,
                actor: new Headers(message.headers).get("x-todo-actor")
              })
            }
          }
        }

        return nativeFetch(request)
      })
      const sam = yield* Layer.build(connect(url, "sam"))
      const client = Context.get(sam, TodosApi.Client)
      yield* client.AddTodo(
        { id: TodoId.make("transport-work"), title: "transport task", list: work },
        { consistency: "strong" }
      )
      const started = yield* Deferred.make<void>()
      const observed: Array<Array<string>> = []

      const watching = yield* client.TodoList.watch(work).pipe(
        Stream.tap((snapshot) =>
          Effect.gen(function* () {
            observed.push(snapshot.state?.todos.map((row) => row.title) ?? [])
            yield* Deferred.succeed(started, undefined)
          })
        ),
        Stream.takeUntil((snapshot) => snapshot.state?.todos.length === 2),
        Stream.runDrain,
        Effect.timeout("5 seconds"),
        Effect.forkScoped
      )

      yield* Deferred.await(started).pipe(Effect.timeout("2 seconds"))
      assert.deepStrictEqual(observed[0], ["transport task"])
      const alex = Context.get(yield* Layer.build(connect(url, "alex")), TodosApi.Client)
      yield* alex.AddTodo(
        { id: TodoId.make("transport-update"), title: "later Work task", list: work },
        { consistency: "strong" }
      )
      yield* Fiber.join(watching)
      assert.deepStrictEqual(observed.at(-1), ["transport task", "later Work task"])
      assert.deepStrictEqual(
        (yield* client.RecentHistory({ list: work })).entries.map((row) => row.change),
        ["added", "added"]
      )
      const visitor = Context.get(yield* Layer.build(connect(url, "guest")), TodosApi.Client)
      assert.instanceOf(
        yield* visitor.TodoList.watch(work).pipe(Stream.runHead, Effect.flip),
        NotListMember
      )
      assert.instanceOf(
        yield* visitor.RecentHistory({ list: work }).pipe(Effect.flip),
        NotListMember
      )
      assert.isTrue(
        packets.some((packet) => packet.tag === "TodoList.watch" && packet.actor === "sam")
      )
      assert.isTrue(
        packets.some((packet) => packet.tag === "TodoList.watch" && packet.actor === "guest")
      )
      assert.isTrue(
        packets.some((packet) => packet.tag === "RecentHistory" && packet.actor === "sam")
      )
      assert.deepStrictEqual(upgradeActors, [])
    }).pipe(Effect.scoped, Effect.provide(Served)),
  10_000
)

it.live(
  "pinned Domain WebSocket live reads use upgrade identity, not client RPC headers",
  () =>
    Effect.gen(function* () {
      const address = (yield* HttpServer.HttpServer).address

      if (address._tag !== "InetAddressV4") {
        return assert.fail("expected TCP")
      }

      const url = "http://127.0.0.1:" + address.port
      const socketURLs: Array<string> = []
      const Native = globalThis.WebSocket
      vi.stubGlobal(
        "WebSocket",
        class extends Native {
          constructor(url: string | URL, protocols?: string | Array<string>) {
            socketURLs.push(String(url))
            super(url, protocols)
          }
        }
      )

      const context = yield* Layer.build(
        TodosApi.layerClient.pipe(
          Layer.provide(protocolWebSocket(url + "/api")),
          Layer.provide(
            Layer.mergeAll(
              FetchHttpClient.layer,
              Socket.layerWebSocketConstructorGlobal,
              sendAs("sam")
            )
          )
        )
      )

      const client = Context.get(context, TodosApi.Client)
      assert.deepStrictEqual(yield* client.TodoList.get(work), null)
      const homeFrame = yield* client.TodoList.watch(home).pipe(Stream.take(1), Stream.runCollect)
      assert.strictEqual(homeFrame.length, 1)
      assert.instanceOf(
        yield* client.TodoList.watch(work).pipe(Stream.runHead, Effect.flip),
        NotListMember
      )
      assert.strictEqual(socketURLs.length, 2)
      assert.deepStrictEqual(upgradeActors, [undefined, undefined])

      for (const value of socketURLs) {
        const url = new URL(value)
        const [encoded] = url.searchParams.values()
        assert.isDefined(encoded)
        const live = JSON.parse(encoded)
        assert.notProperty(live, "headers")
        assert.notProperty(live.payload, "actor")
        assert.isNull(url.searchParams.get("as"))
      }
    }).pipe(Effect.scoped, Effect.provide(Served)),
  10_000
)
