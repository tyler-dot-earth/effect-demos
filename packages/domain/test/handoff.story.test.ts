import { home } from "../src/List.ts"
// Handing a todo on: the HandOff saga, the Notifier it calls, and the
// deadline. The story answers the Notifier itself, and moves its own clock.
import { Story } from "@alchemy.run/domain/Story"
import { it } from "@effect/vitest"
import { TodoAdded } from "../src/AddTodo.command.ts"
import { AlreadyOffered } from "../src/AlreadyOffered.rejection.ts"
import { AnswerOffer, NoOfferForYou, OfferAnswered } from "../src/AnswerOffer.command.ts"
import { CurrentActor } from "../src/CurrentActor.context.ts"
import { OfferLapsed } from "../src/ExpireOffer.command.ts"
import { handOffId } from "../src/HandOff.id.ts"
import { HandOff, TurnedDown } from "../src/HandOff.saga.ts"
import { MarkTodo, TodoMarked } from "../src/MarkTodo.command.ts"
import { Notifier, NotifierDown } from "../src/Notifier.external.ts"
import { NotYours } from "../src/NotYours.rejection.ts"
import { AlreadyDone, AlreadyYours, OfferTodo, TodoOffered } from "../src/OfferTodo.command.ts"
import { OfferWithdrawn, TodoHandedOver } from "../src/SettleOffer.command.ts"
import { Todo } from "../src/Todo.aggregate.ts"
import { TodoId } from "../src/Todo.id.ts"
import { allTodos, TodoList } from "../src/TodoList.view.ts"
import { alex, modelStory, sam } from "../src/testing.ts"

const story = modelStory()
const milk = Todo.ref(TodoId.make("milk"))
const first = handOffId(milk.id, 1)
const title = "buy milk"

const asSam = Story.provide(CurrentActor, { name: sam })
const asAlex = Story.provide(CurrentActor, { name: alex })

const samsMilk = Story.given(milk, new TodoAdded({ list: home, title, by: sam }))

// sam offers it, and alex is told.
const offered = [
  samsMilk,
  asSam,
  Story.when(new OfferTodo({ id: milk.id, to: alex })),
  Story.then(milk, new TodoOffered({ list: home, handOff: first, title, from: sam, to: alex })),
  Story.call(Notifier.offered, { to: alex, from: sam, title }),
  Story.succeed(Notifier.offered, undefined),
  Story.saga(HandOff, first, { _tag: "Running" })
] as const

const answer = (accept: boolean) =>
  [
    asAlex,
    Story.when(new AnswerOffer({ id: milk.id, accept })),
    Story.then(milk, new OfferAnswered({ list: home, handOff: first, title, by: alex, accept }))
  ] as const

it.effect("alex takes it: it's alex's now", () =>
  story(
    ...offered,
    Story.view(TodoList, allTodos, {
      todos: [{ id: milk.id, title, done: false, owner: sam, offeredTo: alex }]
    }),
    ...answer(true),
    Story.then(milk, new TodoHandedOver({ list: home, title, from: sam, to: alex })),
    Story.saga(HandOff, first, { _tag: "Completed", result: undefined }),
    Story.view(TodoList, allTodos, {
      todos: [{ id: milk.id, title, done: false, owner: alex, offeredTo: null }]
    }),
    // Now only alex can tick it off.
    asSam,
    Story.when(new MarkTodo({ id: milk.id, done: true })),
    Story.rejected(new NotYours())
  )
)

it.effect("alex turns it down: it goes back to sam", () =>
  story(
    ...offered,
    ...answer(false),
    // The saga is refused, and its compensation puts the todo back.
    Story.then(
      milk,
      new OfferWithdrawn({ list: home, title, owner: sam, to: alex, reason: "declined" })
    ),
    Story.saga(HandOff, first, {
      _tag: "Rejected",
      rejection: new TurnedDown({ reason: "declined" })
    }),
    Story.view(TodoList, allTodos, {
      todos: [{ id: milk.id, title, done: false, owner: sam, offeredTo: null }]
    })
  )
)

it.effect("nobody answers for a day: it goes back to sam", () =>
  story(
    ...offered,
    Story.advance("23 hours"),
    Story.then(milk),
    Story.advance("1 hour"),
    Story.then(
      milk,
      Story.inOrder(
        new OfferLapsed({ list: home, handOff: first, title }),
        new OfferWithdrawn({ list: home, title, owner: sam, to: alex, reason: "lapsed" })
      )
    ),
    Story.saga(HandOff, first, {
      _tag: "Rejected",
      rejection: new TurnedDown({ reason: "lapsed" })
    }),
    // Too late now.
    asAlex,
    Story.when(new AnswerOffer({ id: milk.id, accept: true })),
    Story.rejected(new NoOfferForYou())
  )
)

it.effect("alex can't be told: the offer stands anyway, on alex's list", () =>
  story(
    samsMilk,
    asSam,
    Story.when(new OfferTodo({ id: milk.id, to: alex })),
    Story.then(milk, new TodoOffered({ list: home, handOff: first, title, from: sam, to: alex })),
    Story.call(Notifier.offered, { to: alex }),
    Story.fail(Notifier.offered, new NotifierDown()),
    Story.then(milk),
    Story.saga(HandOff, first, { _tag: "Running" }),
    ...answer(true),
    Story.then(milk, new TodoHandedOver({ list: home, title, from: sam, to: alex })),
    Story.saga(HandOff, first, { _tag: "Completed", result: undefined })
  )
)

it.effect("while it's on offer, nobody can change it", () =>
  story(
    ...offered,
    asSam,
    Story.when(new MarkTodo({ id: milk.id, done: true })),
    Story.rejected(new AlreadyOffered()),
    Story.when(new OfferTodo({ id: milk.id, to: alex })),
    Story.rejected(new AlreadyOffered()),
    // Only alex can answer it.
    Story.when(new AnswerOffer({ id: milk.id, accept: true })),
    Story.rejected(new NoOfferForYou()),
    Story.then(milk)
  )
)

it.effect("you can't offer a todo to yourself, or one that's done", () =>
  story(
    samsMilk,
    asSam,
    Story.when(new OfferTodo({ id: milk.id, to: sam })),
    Story.rejected(new AlreadyYours()),
    Story.when(new MarkTodo({ id: milk.id, done: true })),
    Story.then(milk, new TodoMarked({ list: home, done: true, title, by: sam })),
    Story.when(new OfferTodo({ id: milk.id, to: alex })),
    Story.rejected(new AlreadyDone())
  )
)
