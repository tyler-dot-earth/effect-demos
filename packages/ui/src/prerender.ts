import { Effect } from "effect"
import { Router } from "effect/ui"
import { HtmlServer } from "effect/ui/html"
import { WebApplication } from "./app.ts"
import { AppRoute } from "./logic.ts"

// The live session is server:false: this build cannot read a visitor or any backend.
export const renderIndex = (template: string) =>
  HtmlServer.renderToHtml(
    WebApplication,
    {},
    {
      static: true
    }
  ).pipe(
    Effect.flatMap((page) =>
      page.failures.length > 0
        ? Effect.die(new Error("The app shell could not be prerendered"))
        : Effect.succeed(HtmlServer.document(template, page))
    ),
    Effect.provide(Router.memory({ routes: AppRoute, url: AppRoute.print(AppRoute.Todos()) }))
  )
