import { ListId, listOf, isMember, NotListMember, ListChanged } from "./List.ts"
import { MoveTodo, TodoMoved } from "./MoveTodo.command.ts"
// The write side: one instance per todo, and the only place its rules live.
//
//   command ──▶ decide(state) ──▶ events ──▶ evolve(state) ──▶ new state
//                    └──▶ or a rejection
//
// decide may read who sent the command (CurrentActor) and nothing else: no
// database, no HTTP, no clock. evolve is pure.
// Each event carries what decide knew (the title, who), so whoever reads it
// later never has to look anything up.
import * as Domain from "@alchemy.run/domain"
import { Data, Effect, Optic, pipe, Predicate, Schema } from "effect"
import { Actor } from "./Actor.ts"
import { AddTodo, TodoAdded, TodoIdTaken } from "./AddTodo.command.ts"
import { AlreadyOffered } from "./AlreadyOffered.rejection.ts"
import { AnswerOffer, NoOfferForYou, OfferAnswered } from "./AnswerOffer.command.ts"
import { ClearTodo, TodoCleared } from "./ClearTodo.command.ts"
import { CurrentActor } from "./CurrentActor.context.ts"
import { ExpireOffer, OfferLapsed } from "./ExpireOffer.command.ts"
import { HandOffId, handOffId } from "./HandOff.id.ts"
import { MarkTodo, TodoMarked } from "./MarkTodo.command.ts"
import { NotYours } from "./NotYours.rejection.ts"
import { AlreadyDone, AlreadyYours, OfferTodo, TodoOffered } from "./OfferTodo.command.ts"
import { RemoveTodo, TodoRemoved } from "./RemoveTodo.command.ts"
import { OfferWithdrawn, SettleOffer, TodoHandedOver } from "./SettleOffer.command.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"
import { TodoNotFound } from "./TodoNotFound.rejection.ts"

// An offer waiting on the person it's for. `answered` once they said yes or
// no, or it lapsed; it goes away when the HandOff saga settles it.
export const Offer = Schema.Struct({ handOff: HandOffId, to: Actor, answered: Schema.Boolean })

export const TodoState = Schema.TaggedUnion({
  New: {},
  Listed: {
    list: Schema.optionalKey(ListId),
    title: Title,
    done: Schema.Boolean,
    owner: Actor,
    // How many times it's been offered, so each offer gets its own id.
    offers: Schema.Int,
    offer: Schema.NullOr(Offer)
  },
  Removed: {}
})

export type TodoState = typeof TodoState.Type

type Listed = Extract<TodoState, { _tag: "Listed" }>

// Builds a state by name: `State.Listed({ ... })`.
const State = Data.taggedEnum<TodoState>()

const isNew = TodoState.guards.New
const isListed = TodoState.guards.Listed
const isRemoved = TodoState.guards.Removed

// The parts of a listed todo, for evolve. Each leaves any other state alone.
const listed = Optic.id<TodoState>().tag("Listed")
const done = listed.key("done")
const owner = listed.key("owner")
const offers = listed.key("offers")
const offer = listed.key("offer")

// Shared rules: the narrowed state, or why not. Every decide starts from them,
// and fails with `return yield* it` when it's a rejection.
const listedOr = (todo: TodoState): Listed | TodoNotFound =>
  isListed(todo) ? todo : new TodoNotFound()

// Yours, and not on offer: the only todos you may change.
const yoursToChange = (
  todo: TodoState,
  me: Actor
): Listed | TodoNotFound | NotYours | AlreadyOffered =>
  !isListed(todo)
    ? new TodoNotFound()
    : todo.owner !== me
      ? new NotYours()
      : todo.offer !== null
        ? new AlreadyOffered()
        : todo

// The offer waiting on an answer, if it's this one.
const waiting = (todo: TodoState, id: HandOffId) =>
  isListed(todo) && todo.offer !== null && todo.offer.handOff === id && !todo.offer.answered
    ? todo.offer
    : null

const isOffered = (todo: TodoState) => isListed(todo) && todo.offer !== null

// Who sent the command. Only commands with the Session middleware can ask.
const me = Effect.gen(function* () {
  return (yield* CurrentActor).name
})

export class Todo extends Domain.Aggregate("Todo", {
  id: TodoId,
  state: TodoState,
  initial: State.New(),
  commands: [
    MoveTodo,
    AddTodo,
    MarkTodo,
    RemoveTodo,
    ClearTodo,
    OfferTodo,
    AnswerOffer,
    ExpireOffer,
    SettleOffer
  ],
  keyOf: (command) => command.id,
  decide: {
    AddTodo: Effect.fn(function* (todo, command) {
      const by = yield* me
      const list = listOf(command)

      if (!isMember(list, by)) {
        return yield* new NotListMember()
      }

      if (!isNew(todo)) {
        return yield* new TodoIdTaken()
      }

      return [new TodoAdded({ list, title: command.title, by })]
    }),
    MoveTodo: Effect.fn(function* (todo, command) {
      const by = yield* me

      if (!isMember(listOf(command), by) || !isMember(command.to, by)) {
        return yield* new NotListMember()
      }

      const it = yoursToChange(todo, by)

      if (!isListed(it)) {
        return yield* it
      }

      if (listOf(it) !== listOf(command)) {
        return yield* new ListChanged()
      }

      if (listOf(it) === command.to) {
        return []
      }

      return [
        new TodoMoved({
          from: listOf(it),
          to: command.to,
          title: it.title,
          done: it.done,
          owner: it.owner,
          by
        })
      ]
    }),
    MarkTodo: Effect.fn(function* (todo, command) {
      const by = yield* me

      if (!isMember(listOf(command), by)) {
        return yield* new NotListMember()
      }

      if (isListed(todo)) {
        if (!isMember(listOf(todo), by)) {
          return yield* new NotListMember()
        }

        if (listOf(todo) !== listOf(command)) {
          return yield* new ListChanged()
        }
      }

      const it = yoursToChange(todo, by)

      if (!isListed(it)) {
        return yield* it
      }

      // Already that way: succeed and record nothing.
      return it.done === command.done
        ? []
        : [new TodoMarked({ list: listOf(it), done: command.done, title: it.title, by })]
    }),
    RemoveTodo: Effect.fn(function* (todo, command) {
      const by = yield* me

      if (!isMember(listOf(command), by)) {
        return yield* new NotListMember()
      }

      if (isListed(todo)) {
        if (!isMember(listOf(todo), by)) {
          return yield* new NotListMember()
        }

        if (listOf(todo) !== listOf(command)) {
          return yield* new ListChanged()
        }
      }

      const it = yoursToChange(todo, by)

      if (!isListed(it)) {
        return yield* it
      }

      return [new TodoRemoved({ list: listOf(it), title: it.title, by })]
    }),
    // Unticked or already gone: nothing to do.
    ClearTodo: (todo) =>
      isListed(todo) && todo.done
        ? [new TodoCleared({ list: listOf(todo), title: todo.title })]
        : [],
    OfferTodo: Effect.fn(function* (todo, command) {
      const from = yield* me

      if (!isMember(listOf(command), from)) {
        return yield* new NotListMember()
      }

      if (isListed(todo)) {
        if (!isMember(listOf(todo), from) || !isMember(listOf(todo), command.to)) {
          return yield* new NotListMember()
        }

        if (listOf(todo) !== listOf(command)) {
          return yield* new ListChanged()
        }
      }

      const it = yoursToChange(todo, from)

      if (!isListed(it)) {
        return yield* it
      }

      if (command.to === from) {
        return yield* new AlreadyYours()
      }

      if (it.done) {
        return yield* new AlreadyDone()
      }

      return [
        new TodoOffered({
          list: listOf(it),
          handOff: handOffId(command.id, it.offers + 1),
          title: it.title,
          from,
          to: command.to
        })
      ]
    }),
    AnswerOffer: Effect.fn(function* (todo, command) {
      const by = yield* me

      if (!isMember(listOf(command), by)) {
        return yield* new NotListMember()
      }

      if (isListed(todo)) {
        if (!isMember(listOf(todo), by)) {
          return yield* new NotListMember()
        }

        if (listOf(todo) !== listOf(command)) {
          return yield* new ListChanged()
        }
      }

      const it = listedOr(todo)

      if (!isListed(it)) {
        return yield* it
      }

      const pending = it.offer

      if (pending === null || pending.answered || pending.to !== by) {
        return yield* new NoOfferForYou()
      }

      return [
        new OfferAnswered({
          list: listOf(it),
          handOff: pending.handOff,
          title: it.title,
          by,
          accept: command.accept
        })
      ]
    }),
    // Answered in time, or for an older offer: nothing to do.
    ExpireOffer: (todo, command) =>
      waiting(todo, command.handOff) !== null && isListed(todo)
        ? [new OfferLapsed({ list: listOf(todo), handOff: command.handOff, title: todo.title })]
        : [],
    SettleOffer: (todo, { handOff, outcome }) => {
      if (!isListed(todo) || todo.offer === null || todo.offer.handOff !== handOff) {
        return []
      }

      const { title, owner: from } = todo
      const { to } = todo.offer

      return outcome === "accepted"
        ? [new TodoHandedOver({ list: listOf(todo), title, from, to })]
        : [new OfferWithdrawn({ list: listOf(todo), title, owner: from, to, reason: outcome })]
    }
  },
  evolve: {
    TodoAdded: (_, event) =>
      State.Listed({
        list: listOf(event),
        title: event.title,
        done: false,
        owner: event.by,
        offers: 0,
        offer: null
      }),
    TodoMoved: (todo, event) => listed.key("list").replace(event.to, todo),
    TodoMarked: (todo, event) => done.replace(event.done, todo),
    TodoRemoved: () => State.Removed(),
    TodoCleared: () => State.Removed(),
    TodoOffered: (todo, event) =>
      pipe(
        todo,
        offers.modify((n) => n + 1),
        offer.modify(() => ({ handOff: event.handOff, to: event.to, answered: false }))
      ),
    OfferAnswered: (todo) => offer.modify((it) => it && { ...it, answered: true })(todo),
    OfferLapsed: (todo) => offer.modify((it) => it && { ...it, answered: true })(todo),
    TodoHandedOver: (todo, event) =>
      pipe(
        todo,
        owner.modify(() => event.to),
        offer.modify(() => null)
      ),
    OfferWithdrawn: (todo) => offer.modify(() => null)(todo)
  },
  // Rules. These aren't checked while the app runs: test/todo.rules.test.ts
  // proves no sequence of commands can break them.
  // `invariants` are about any one state, `transitions` about any one command.
  invariants: {
    AListedOwnerBelongsToTheList: (todo) => !isListed(todo) || isMember(listOf(todo), todo.owner),
    AnOfferTargetsAListMember: (todo) =>
      !isListed(todo) || todo.offer === null || isMember(listOf(todo), todo.offer.to),
    AListedTodoHasATitle: (todo) => !isListed(todo) || todo.title.length > 0,
    NobodyIsOfferedTheirOwnTodo: (todo) =>
      !isListed(todo) || todo.offer === null || todo.offer.to !== todo.owner,
    // Only an unticked todo is offered, and it can't be ticked while it is.
    AnOfferedTodoIsUnticked: (todo) => !isListed(todo) || todo.offer === null || !todo.done
  },
  transitions: {
    OnlyMoveChangesTheList: ({ before, after, command }) =>
      Predicate.isTagged(command, "MoveTodo") ||
      !isListed(before) ||
      !isListed(after) ||
      listOf(before) === listOf(after),
    // oxfmt-ignore
    AnOfferKeepsItsList: ({ before, after }) =>
      !isOffered(before) ||
      isListed(before) && isListed(after) && listOf(before) === listOf(after),
    ARemovedTodoStaysRemoved: ({ before, after }) => !isRemoved(before) || isRemoved(after),
    ATitleNeverChanges: ({ before, after }) =>
      !isListed(before) || !isListed(after) || before.title === after.title,
    ANewTodoStartsUnticked: ({ before, after }) =>
      !isNew(before) || !isListed(after) || !after.done,
    OnlyMarkTodoTicks: ({ before, after, command }) =>
      Predicate.isTagged(command, "MarkTodo") ||
      !isListed(before) ||
      !isListed(after) ||
      before.done === after.done,
    MarkTodoDoesWhatItSays: ({ after, command }) =>
      !Predicate.isTagged(command, "MarkTodo") || (isListed(after) && after.done === command.done),
    // However late the timer fires, it can't take a todo you still have to do.
    ClearingSparesUntickedTodos: ({ before, after, command }) =>
      !Predicate.isTagged(command, "ClearTodo") ||
      !isListed(before) ||
      before.done ||
      isListed(after),
    // Nobody takes a todo: it's handed over, once its owner offered it and
    // the other person said yes.
    OnlyAHandOverChangesTheOwner: ({ before, after, command }) =>
      Predicate.isTagged(command, "SettleOffer") ||
      !isListed(before) ||
      !isListed(after) ||
      before.owner === after.owner,
    // While it's on offer, the todo the other person is deciding on is the
    // one they'll get.
    // oxfmt-ignore
    AnOfferedTodoStaysPut: ({ before, after }) =>
      !isOffered(before) || isListed(after) && isListed(before) && after.done === before.done
  }
}) {}
