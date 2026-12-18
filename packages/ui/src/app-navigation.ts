import { Effect, Schema } from "effect"
import { Component, Head, Query, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppRoute, listOn } from "./logic.ts"
import {
  Destination,
  destinationTitle,
  destinationHref,
  destinations,
  noReturn,
  ReturnContext,
  returnContext
} from "./navigation.ts"

const Input = ReturnContext

class NavigationInput extends Query.Service<NavigationInput>()("NavigationInput", {
  success: Input,
  staleTime: "Infinity",
  server: false
}) {}

const BrowserNavigation = NavigationInput.toLayer(() =>
  Effect.sync(() => ({
    ...(typeof window === "undefined"
      ? noReturn
      : returnContext(new URLSearchParams(window.location.search)))
  }))
)

const Message = UiSchema.TaggedEnum({
  Input: { input: Input },
  Route: { route: AppRoute },
  Stay: {}
})

export const AppNavigation = Html.component({
  name: "AppNavigation",
  props: Schema.Struct({ page: Destination }),
  model: Schema.Struct({ page: Destination, context: ReturnContext, route: AppRoute }),
  message: Message,
  queries: {
    input: {
      query: NavigationInput,
      args: () => ({}),
      onChange: (result) =>
        result._tag === "Success" ? Message.Input({ input: result.value }) : undefined
    }
  }
})
  .make({
    head: ($) => [Head.title(destinationTitle($.props.page))],
    init: ($) => ({ page: $.props.page, context: noReturn, route: AppRoute.Todos() }),
    update: {
      Input: ($, { input }) => $.evolve({ context: input }),
      Route: ($, { route }) =>
        $.evolve({
          route,
          context: {
            ...$.model.context,
            history: route._tag === "Todos" && route.search.tab === "history",
            list: listOn(route)
          }
        }),
      Stay: ($) => $.model
    },
    subscriptions: ($) =>
      $.props.page === "todos"
        ? [Router.subscription(AppRoute, $.model.route, (route) => Message.Route({ route }))]
        : [],
    view: (h, model) =>
      h.div.class("app-navigation").children(
        h.nav.attr("aria-label", "App navigation").children(
          destinations.map((entry) => {
            const active = model.page === entry.id

            const separate =
              entry.id === "docs" || (h.props.page === "todos" && entry.id !== "todos")

            let link = h.a.key(entry.id).attrs({
              href: destinationHref(entry.id, model.context),
              rel: separate ? "external noopener noreferrer" : "external",
              target: separate ? "_blank" : undefined,
              "aria-current": active ? "page" : undefined,
              "aria-label": entry.label + (separate ? " (opens a separate tab)" : "")
            })

            if (active && entry.id === "todos") {
              link = link.on("click", Message.Stay(), { preventDefault: true })
            }

            return link.children(
              entry.label,
              separate && h.span.attr("aria-hidden", "true").children(" ↗")
            )
          })
        ),
        h.p
          .class("app-nav-scope")
          .children("Todos share backend data. Cases and labs stay isolated from it.")
      )
  })
  .pipe(Component.provide(BrowserNavigation, { server: false }))
