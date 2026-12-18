import { guest } from "@todos/domain/Actor.ts"
import { ListChanged, NotListMember } from "@todos/domain/List.ts"
import { destinationTitle } from "./navigation.ts"
// Every state the web screen can be in, written as data. Look at them all at
// http://localhost:1337/cases, and test/cases.test.ts renders each one.
import { Effect, Layer, Stream } from "effect"
import type { Component } from "effect/ui"
import { Case } from "effect/ui/testing"
import { TodoIdTaken } from "@todos/domain/AddTodo.command.ts"
import { AlreadyOffered } from "@todos/domain/AlreadyOffered.rejection.ts"
import { NoOfferForYou } from "@todos/domain/AnswerOffer.command.ts"
import { NotYours } from "@todos/domain/NotYours.rejection.ts"
import { AlreadyDone, AlreadyYours } from "@todos/domain/OfferTodo.command.ts"
import { TodoNotFound } from "@todos/domain/TodoNotFound.rejection.ts"
import {
  afterwards,
  alex,
  bread,
  eggs,
  entry,
  fakeServer,
  milk,
  routerAt,
  sam,
  serverDown,
  showing
} from "./fake-server.ts"
import { AddForm, AppRoute, emptyForm, maxTitleCase, NoAnswer } from "./logic.ts"
import type { Rejection } from "./logic.ts"
import { WebTodosView } from "./web.ts"

// The screen's own state, starting fresh except for what you say.
export const screen = (
  changes: Partial<Component.Model<typeof WebTodosView>>
): Component.Model<typeof WebTodosView> => ({
  route: AppRoute.Todos(),
  me: sam,
  offering: null,
  form: emptyForm,
  adds: [],
  error: null,
  watching: null,
  ...changes
})

// A case: the server it talks to, the screen's state, and a Router on the
// same page as the screen.
const state = <A, E>(
  layer: Layer.Layer<A, E>,
  changes: Partial<Component.Model<typeof WebTodosView>> = {}
) => {
  const model = screen(changes)

  return {
    props: { route: model.route, me: model.me, windowTitle: destinationTitle("gallery") },
    model,
    layer: Layer.merge(layer, routerAt(model.route))
  }
}

const onHistory = { route: AppRoute.Todos({ search: { tab: "history" } }) }

const refused = (rejection: Rejection) =>
  state(fakeServer({ todos: showing(milk) }), { error: rejection })

// One case for every way the domain can say no. A new rejection won't compile
// until it has its line here.
const refusals = {
  refusedListChanged: refused(new ListChanged()),
  refusedNotListMember: state(fakeServer(), {
    error: new NotListMember(),
    me: guest,
    route: AppRoute.Todos({ search: { list: "work" } })
  }),
  refusedTodoIdTaken: refused(new TodoIdTaken()),
  refusedTodoNotFound: refused(new TodoNotFound()),
  refusedNotYours: refused(new NotYours()),
  refusedAlreadyOffered: refused(new AlreadyOffered()),
  refusedAlreadyYours: refused(new AlreadyYours()),
  refusedAlreadyDone: refused(new AlreadyDone()),
  refusedNoOfferForYou: refused(new NoOfferForYou())
} satisfies { readonly [R in Rejection as `refused${R["_tag"]}`]: ReturnType<typeof refused> }

// What the real model ends up showing after a little shopping.
export const shopping = afterwards(({ sam: todos }) =>
  Effect.all([
    todos.AddTodo({ id: milk.id, title: milk.title }),
    todos.AddTodo({ id: eggs.id, title: eggs.title }),
    todos.MarkTodo({ id: eggs.id, done: true }),
    todos.MarkTodo({ id: eggs.id, done: false }),
    todos.MarkTodo({ id: eggs.id, done: true })
  ])
)

// The real model after sam offers milk to alex. (Whether alex takes it is
// the HandOff saga's business, after; this is the moment it's on offer.)
export const offering = afterwards(({ sam: todos }) =>
  Effect.all([
    todos.AddTodo({ id: milk.id, title: milk.title }),
    todos.OfferTodo({ id: milk.id, to: alex })
  ])
)

export const someHistory = [
  entry("4", "took over", "2026-01-01T12:00:15Z", alex),
  entry("3", "offered", "2026-01-01T12:00:10Z"),
  entry("2", "ticked off", "2026-01-01T12:00:05Z"),
  entry("1", "added", "2026-01-01T12:00:00Z")
]

// The page behind someHistory.
export const olderHistory = [entry("0", "added", "2026-01-01T11:00:00Z", alex)]

export const cases = Case.make(WebTodosView, {
  connecting: state(fakeServer({ todos: Stream.never })),
  offline: state(fakeServer({ todos: serverDown })),
  empty: state(fakeServer()),
  busy: state(fakeServer({ todos: showing(milk, eggs) }), {
    form: AddForm.init({ title: "walk the d" }),
    watching: { web: 2, terminal: 1 }
  }),
  ...refusals,
  noAnswer: state(fakeServer({ todos: showing(milk) }), { error: new NoAnswer() }),
  // Tried to add a title the domain wouldn't take.
  titleTooLong: state(fakeServer({ todos: showing(milk) }), { form: maxTitleCase }),
  // alex's todos aren't sam's to change: no remove, no give.
  shared: state(fakeServer({ todos: showing(milk, bread) })),
  // sam is typing who to give milk to.
  giving: state(fakeServer({ todos: showing(milk) }), { offering: { id: milk.id, to: "al" } }),
  // alex offered sam their bread: take it or decline.
  offeredToYou: state(fakeServer({ todos: showing({ ...bread, offeredTo: sam }) })),
  // The same offer, from alex's side.
  offeredByYou: state(fakeServer({ todos: showing({ ...bread, offeredTo: sam }) }), { me: alex }),
  afterOffering: state(offering),
  history: state(fakeServer({ history: someHistory }), onHistory),
  moreHistory: state(fakeServer({ history: someHistory, older: [olderHistory] }), onHistory),
  noHistory: state(fakeServer(), onHistory),
  afterShopping: state(shopping),
  afterShoppingHistory: state(shopping, onHistory)
})
