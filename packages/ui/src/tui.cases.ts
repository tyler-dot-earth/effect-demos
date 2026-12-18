// The terminal screen's states, as data. There's no gallery page for these,
// since a terminal can't be drawn in a browser; test/tui-cases.test.ts runs each.
import { Layer, Stream } from "effect"
import type { Component } from "effect/ui"
import { Case } from "effect/ui/testing"
import { bread, eggs, fakeServer, milk, routerAt, sam, serverDown, showing } from "./fake-server.ts"
import { AppRoute, emptyForm, maxTitleCase, NoAnswer } from "./logic.ts"
import { TuiTodosView } from "./tui.ts"
import { olderHistory, shopping, someHistory } from "./web.cases.ts"

const screen = (
  changes: Partial<Component.Model<typeof TuiTodosView>>
): Component.Model<typeof TuiTodosView> => ({
  route: AppRoute.Todos(),
  me: sam,
  offering: null,
  form: emptyForm,
  adds: [],
  error: null,
  watching: null,
  highlighted: 0,
  focus: "draft",
  ...changes
})

// A case: the server, the screen's state, and a Router on the same page.
const state = <A, E>(
  layer: Layer.Layer<A, E>,
  changes: Partial<Component.Model<typeof TuiTodosView>> = {}
) => {
  const model = screen(changes)

  return {
    props: { route: model.route, me: model.me },
    model,
    layer: Layer.merge(layer, routerAt(model.route))
  }
}

const onHistory = { route: AppRoute.Todos({ search: { tab: "history" } }) }

export const cases = Case.make(TuiTodosView, {
  connecting: state(fakeServer({ todos: Stream.never })),
  offline: state(fakeServer({ todos: serverDown })),
  empty: state(fakeServer()),
  busy: state(fakeServer({ todos: showing(milk, eggs) }), {
    highlighted: 1,
    focus: "list",
    watching: { web: 2, terminal: 1 }
  }),
  noAnswer: state(fakeServer({ todos: showing(milk) }), { error: new NoAnswer() }),
  // alex offered sam their bread: y or n.
  offeredToYou: state(fakeServer({ todos: showing(milk, { ...bread, offeredTo: sam }) }), {
    highlighted: 1,
    focus: "list"
  }),
  titleTooLong: state(fakeServer({ todos: showing(milk) }), { form: maxTitleCase }),
  history: state(fakeServer({ history: someHistory }), onHistory),
  moreHistory: state(fakeServer({ history: someHistory, older: [olderHistory] }), onHistory),
  afterShopping: state(shopping),
  afterShoppingHistory: state(shopping, onHistory)
})
