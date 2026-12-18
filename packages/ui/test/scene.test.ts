// Scenes: click through the screen with nothing running behind it. The test
// plays the server, saying what each question and change comes back with.
import { describe, it } from "@effect/vitest"
import { Data, Effect } from "effect"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Router } from "effect/ui"
import { Checkbox, CheckboxEvents, Form, FormEvents, Tabs, TabsEvents } from "effect/ui/kit"
import { TodoIdTaken } from "@todos/domain/AddTodo.command.ts"
import { TodoNotFound } from "@todos/domain/TodoNotFound.rejection.ts"
import { TodosUi } from "../src/data.ts"
import { listOf, milk, sam } from "../src/fake-server.ts"
import { AppRoute } from "../src/logic.ts"
import { WebTodosView } from "../src/web.ts"
import { ObserveAutoClear } from "../src/auto-clear.ts"

const draft = HtmlLocator.role("textbox", { name: "New todo" })
const alert = HtmlLocator.role("alert")

// The add form is the kit's Form, a child a scene doesn't run: this is what it
// says when someone submits it. (test/ui.test.ts submits it for real.)
const submitted = FormEvents.Submitted({ fields: {}, entries: [] })

const AddFailure = Data.taggedEnum<typeof TodosUi.AddTodo.error.Type>()
const MarkFailure = Data.taggedEnum<typeof TodosUi.MarkTodo.error.Type>()

describe("web scenes", () => {
  it.effect("submitting sends the todo and empties the box", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(WebTodosView, { route: AppRoute.Todos(), me: sam })
      scene
        .loaded("todos", listOf())
        .expectMount(ObserveAutoClear({ todos: [], visible: true }))
        .type(draft, "  buy milk ")
        .childEmit(Form, submitted)
        .expectHas(TodosUi.AddTodo)
        .expect(draft)
        .toHaveValue("")
        .fail(
          TodosUi.AddTodo,
          AddFailure.Rejected({ commandId: "test", rejection: new TodoIdTaken() })
        )
        .expect(alert)
        .toHaveText("buy milk: that todo already exists")
    })
  )

  it.effect("a title the domain wouldn't take stays in the box, with the reason", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(WebTodosView, { route: AppRoute.Todos(), me: sam })
      const long = "a".repeat(81)
      scene
        .loaded("todos", listOf())
        .expectMount(ObserveAutoClear({ todos: [], visible: true }))
        .type(draft, long)
        .childEmit(Form, submitted)
        .expect(draft)
        .toHaveValue(long)
        .expect(alert)
        .toHaveText("keep it to 80 characters")
        .type(draft, "buy milk")
        .expect(alert)
        .toBeAbsent()
    })
  )

  it.effect("ticking a todo someone else deleted says why it didn't work", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(WebTodosView, { route: AppRoute.Todos(), me: sam })
      scene
        .loaded("todos", listOf(milk))
        .expectMount(ObserveAutoClear({ todos: [{ id: milk.id, done: false }], visible: true }))
        .childEmit(Checkbox, milk.id, CheckboxEvents.Toggled({ checked: true }))
        .expectHas(TodosUi.MarkTodo)
        .fail(
          TodosUi.MarkTodo,
          MarkFailure.Rejected({ commandId: "test", rejection: new TodoNotFound() })
        )
        .expect(alert)
        .toHaveText("that todo is already gone")
    })
  )

  // The tabs are the kit's, a child a scene doesn't run, so this is what they
  // say when someone picks one. The tab only asks the Router to move. The page changes when the Router
  // says it moved (see test/ui.test.ts), the same as for the back button.
  it.effect("the history tab asks the Router for the history page", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(WebTodosView, { route: AppRoute.Todos(), me: sam })
      scene
        .loaded("todos", listOf(milk))
        .expectMount(ObserveAutoClear({ todos: [{ id: milk.id, done: false }], visible: true }))
        .childEmit(Tabs, TabsEvents.Selected({ value: "History", activationDirection: "right" }))
        .expectHas(Router.PatchSearch)
        .resolve(Router.PatchSearch, "navigated")
    })
  )
})
