import { guest } from "@todos/domain/Actor.ts"
// The agent side: the same Api as tools, in process and over MCP.
import { assert, it } from "@effect/vitest"
import { Effect, Layer, Stream, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { toolsFor } from "../src/agent.ts"
import { actorHeader } from "@todos/domain/Session.middleware.ts"
import { HttpRoutes } from "../src/http.ts"
import { alex, sam, TodosInMemory } from "@todos/domain/testing.ts"

// One tool call, as a model would make it: JSON in, the encoded result out.
const callAs = (me: typeof sam) =>
  Effect.gen(function* () {
    const { toolkit, layer } = toolsFor(me)
    // The handlers hold a client, so they live as long as the test.
    const services = yield* Layer.build(layer)
    const tools = yield* Effect.provide(toolkit, services)

    return {
      names: Object.keys(tools.tools).sort(),
      call: (name: string, params: Schema.Json) =>
        tools.handle(name, params).pipe(
          Effect.flatMap(Stream.runLast),
          Effect.setContext(services),
          Effect.map((last) => {
            const { encodedResult, isFailure } =
              last._tag === "Some" ? last.value : { encodedResult: undefined, isFailure: true }

            return { isFailure, result: encodedResult }
          })
        )
    }
  })

it.live("an agent works the list through tools, refused where a person would be", () =>
  Effect.gen(function* () {
    const asSam = yield* callAs(sam)
    assert.deepStrictEqual(asSam.names, [
      "TodosApi_AddTodo_send",
      "TodosApi_AnswerOffer_send",
      "TodosApi_MarkTodo_send",
      "TodosApi_MoveTodo_send",
      "TodosApi_OfferTodo_send",
      "TodosApi_RecentHistory_ask",
      "TodosApi_RemoveTodo_send",
      "TodosApi_TodoList_get"
    ])

    const added = yield* asSam.call("TodosApi_AddTodo_send", {
      input: { id: "milk", title: "buy milk" },
      consistency: "strong"
    })

    assert.isFalse(added.isFailure)

    // A view's state can be null, so it comes back wrapped.
    const listed = yield* asSam.call("TodosApi_TodoList_get", { key: "all" })
    assert.deepStrictEqual(listed.result, {
      value: {
        todos: [{ id: "milk", title: "buy milk", done: false, owner: "sam", offeredTo: null }]
      }
    })

    // A refusal is a result the model reads, not a crash.
    const asAlex = yield* callAs(alex)

    const refused = yield* asAlex.call("TodosApi_MarkTodo_send", {
      input: { id: "milk", done: true }
    })

    assert.isTrue(refused.isFailure)
    assert.deepStrictEqual(refused.result, { _tag: "NotYours" })

    const history = yield* asSam.call("TodosApi_RecentHistory_ask", { input: {}, take: 5 })
    assert.isFalse(history.isFailure)
    assert.lengthOf(
      Schema.decodeUnknownSync(Schema.Struct({ entries: Schema.Array(Schema.Unknown) }))(
        history.result
      ).entries,
      1
    )
  }).pipe(Effect.scoped, Effect.provide(TodosInMemory))
)

const server = Effect.acquireRelease(
  Effect.sync(() =>
    HttpRouter.toWebHandler(
      HttpRoutes.pipe(Layer.provide(TodosInMemory), Layer.provide(HttpServer.layerServices)),
      { disableLogger: true }
    )
  ),
  ({ dispose }) => Effect.promise(dispose)
)

it.live("serves the tools over MCP, signed in by the same header", () =>
  Effect.gen(function* () {
    const { handler } = yield* server

    // The sessionless 2026-07-28 revision: every request says which
    // revision it speaks and routes by its method (and tool) in the headers.
    const rpc = (
      method: string,
      params: { readonly name?: string; readonly arguments?: object },
      me?: string
    ) =>
      Effect.promise(async () => {
        const headers = new Headers({
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": method
        })

        if (params.name !== undefined) {
          headers.set("mcp-name", params.name)
        }

        if (me !== undefined) {
          headers.set(actorHeader, me)
        }

        const response = await handler(
          new Request("http://test/mcp", {
            method: "POST",
            headers,
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method,
              params: {
                ...params,
                _meta: {
                  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                  "io.modelcontextprotocol/clientCapabilities": {}
                }
              }
            })
          })
        )

        return { status: response.status, body: await response.text() }
      })

    const listed = yield* rpc("tools/list", {})
    assert.strictEqual(listed.status, 200, listed.body)
    assert.include(listed.body, "TodosApi_AddTodo_send")

    const added = yield* rpc(
      "tools/call",
      {
        name: "TodosApi_AddTodo_send",
        arguments: { input: { id: "milk", title: "buy milk" }, consistency: "strong" }
      },
      "sam"
    )

    assert.strictEqual(added.status, 200, added.body)
    assert.notInclude(added.body, '"isError":true', added.body)

    // No name, no entry: the Session middleware refuses it.
    const anonymous = yield* rpc("tools/call", {
      name: "TodosApi_AddTodo_send",
      arguments: { input: { id: "eggs", title: "eggs" } }
    })

    assert.include(anonymous.body, "Unauthorized", anonymous.body)
  })
)

it.live("agent tools execute moves and refuse Work reads for nonmembers", () =>
  Effect.gen(function* () {
    const owner = yield* callAs(sam),
      outsider = yield* callAs(guest)

    assert.isFalse(
      (yield* owner.call("TodosApi_AddTodo_send", {
        input: { id: "tool-move", title: "tool task" },
        consistency: "strong"
      })).isFailure
    )
    assert.isFalse(
      (yield* owner.call("TodosApi_MoveTodo_send", {
        input: { id: "tool-move", to: "work" },
        consistency: "strong"
      })).isFailure
    )
    const home = yield* owner.call("TodosApi_TodoList_get", { key: "all" })
    assert.deepStrictEqual(home.result, { value: { todos: [] } })
    const work = yield* owner.call("TodosApi_TodoList_get", { key: "work" })
    assert.include(JSON.stringify(work.result), "tool task")
    const denied = yield* outsider.call("TodosApi_TodoList_get", { key: "work" })
    assert.isTrue(denied.isFailure)
    assert.deepStrictEqual(denied.result, { _tag: "NotListMember" })
    const history = yield* outsider.call("TodosApi_RecentHistory_ask", { input: { list: "work" } })
    assert.isTrue(history.isFailure)
    assert.deepStrictEqual(history.result, { _tag: "NotListMember" })
  }).pipe(Effect.scoped, Effect.provide(TodosInMemory))
)
