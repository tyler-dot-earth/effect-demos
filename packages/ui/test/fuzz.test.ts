// Any model the screen could be given: random todos, random history, random
// page, random everything. Whatever it is, the screen must draw exactly what it
// was handed. This is testing, not proof (the screen isn't a model the prover
// can read), but it finds states nobody thought to write as a case.
import { it } from "@effect/vitest"
import { Array as Arr, Effect, Layer, Schema } from "effect"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { TestHost } from "effect/ui/testing"
import { HistoryEntry } from "@todos/domain/HistoryStore.ts"
import { TodoItem } from "@todos/domain/TodoList.view.ts"
import { Watching } from "@todos/presence/rpcs.ts"
import { fakeServer, routerAt, sam, showing } from "../src/fake-server.ts"
import { AddForm, AppRoute, Page, Problem } from "../src/logic.ts"
import { screen } from "../src/web.cases.ts"
import { WebTodosView } from "../src/web.ts"
import { Case } from "effect/ui/testing"

it.effect.prop(
  "draws exactly the todos or history it was given",
  {
    page: Page,
    todos: Schema.Array(TodoItem),
    history: Schema.Array(HistoryEntry),
    draft: Schema.String,
    error: Schema.NullOr(Problem),
    watching: Schema.NullOr(Watching)
  },
  ({ page, todos, history, draft, error, watching }) =>
    Effect.gen(function* () {
      // Ids are unique in the real list, so make them unique here too.
      const rows = Arr.dedupeWith(todos, (a, b) => a.id === b.id)
      const changes = Arr.dedupeWith(history, (a, b) => a.id === b.id)
      const route = AppRoute.Todos({ search: { tab: page === "History" ? "history" : undefined } })

      const one = Case.make(WebTodosView, {
        random: {
          props: { route, me: sam },
          model: screen({ route, form: AddForm.init({ title: draft }), error, watching }),
          layer: Layer.merge(
            fakeServer({ todos: showing(...rows), history: changes }),
            routerAt(route)
          )
        }
      }).random

      const play = yield* HtmlPlay.fromCase(one)
      yield* play
        .expect(HtmlLocator.role("listitem"))
        .toHaveCount(page === "Todos" ? rows.length : changes.length)
      yield* play
        .expect(HtmlLocator.role("checkbox"))
        .toHaveCount(page === "Todos" ? rows.length : 0)
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  { arbitrary: { runs: 40 } }
)
