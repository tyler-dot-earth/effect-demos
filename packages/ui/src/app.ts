import { HowItWorks } from "./learning/view.ts"
import { todosLesson } from "./learning/todos.ts"
import { destinationTitle } from "./navigation.ts"
// The static shell never knows the visitor, URL route, or live backend.
import { Context, Effect, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, Head, Query, Router } from "effect/ui"
import { Html } from "effect/ui/html"
import { Actor, ActorFromInput, guest } from "@todos/domain/Actor.ts"
import { connectUi } from "./connect.ts"
import { AppRoute } from "./logic.ts"
import { AppNavigation } from "./app-navigation.ts"
import { WebTodos } from "./web.ts"

// Record the initial browser inputs as data; frozen inspector paint runs no Layers.
class BrowserSession extends Query.Service<BrowserSession>()("BrowserSession", {
  success: Schema.Struct({ route: AppRoute, me: Actor }),
  staleTime: "Infinity",
  server: false
}) {}

export const BrowserConnection = Context.Reference<typeof connectUi>("BrowserConnection", {
  defaultValue: () => connectUi
})

const BrowserData = Layer.unwrap(
  Effect.map(BrowserConnection, (connect) => {
    const me = Option.getOrElse(
      Schema.decodeUnknownOption(ActorFromInput)(
        new URLSearchParams(window.location.search).get("as")
      ),
      () => guest
    )

    return Layer.mergeAll(
      connect(window.location.origin, "web", me),
      BrowserSession.toLayer(
        Effect.succeed(() => Effect.map(Router.props(AppRoute), ({ route }) => ({ route, me })))
      )
    )
  })
)

const WebContent = Html.component({
  name: "WebContent",
  model: Schema.Null,
  message: Schema.Never,
  queries: { session: { query: BrowserSession, args: () => ({}) } }
})
  .make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      AsyncResult.isSuccess(h.queries.session)
        ? WebTodos(h, {
            props: {
              ...h.queries.session.value,
              drafts: true,
              actorLinks: true,
              windowTitle: destinationTitle("todos")
            }
          })
        : h.p.attr("role", "status").children("connecting…")
  })
  .pipe(Component.provide(BrowserData, { server: false }))

export const WebApplication = Html.component({
  name: "WebApplication",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: ($) => $.model,
  head: () => [Head.title("effect todos")],
  view: (h) =>
    h.main(
      h.header
        .class("app-home-heading")
        .children(h.h1("effect todos"), AppNavigation(h, { props: { page: "todos" } })),
      WebContent(h, {}),
      HowItWorks(h, { props: todosLesson })
    )
})
