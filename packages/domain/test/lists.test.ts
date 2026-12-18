import { OfferTodo, TodoOffered } from "../src/OfferTodo.command.ts"
import { OfferLapsed } from "../src/ExpireOffer.command.ts"
import { OfferWithdrawn } from "../src/SettleOffer.command.ts"
import { Notifier } from "../src/Notifier.external.ts"
import { handOffId } from "../src/HandOff.id.ts"
import { RecentHistory } from "../src/RecentHistory.query.ts"
import { assert, it } from "@effect/vitest"
import { Cause, Effect, Exit, Option, Stream } from "effect"
import { Story } from "@alchemy.run/domain/Story"
import { home, work, NotListMember, ListChanged } from "../src/List.ts"
import type { Actor } from "../src/Actor.ts"
import { guest } from "../src/Actor.ts"
import { TodoId } from "../src/Todo.id.ts"
import { TodosApi } from "../src/Todos.api.ts"
import { sendAs } from "../src/session.ts"
import { TodosInMemory, sam, alex, modelStory } from "../src/testing.ts"
import { CurrentActor } from "../src/CurrentActor.context.ts"
import { Todo } from "../src/Todo.aggregate.ts"
import { AddTodo, TodoAdded } from "../src/AddTodo.command.ts"
import { MarkTodo, TodoMarked } from "../src/MarkTodo.command.ts"
import { MoveTodo, TodoMoved } from "../src/MoveTodo.command.ts"
import { TodoCleared } from "../src/ClearTodo.command.ts"
import { TodoList } from "../src/TodoList.view.ts"

const as = (actor: Actor) => TodosApi.clientInProcess.pipe(Effect.provide(sendAs(actor)))
const id = TodoId.make("list-todo")

const token = (r: { stream: string; version: number; sig?: string | undefined }) => {
  const version = { stream: r.stream, version: r.version }

  return r.sig === undefined ? version : { ...version, sig: r.sig }
}

it.live(
  "membership guards empty and populated reads, watches and denied writes without revealing occupied IDs",
  () =>
    Effect.gen(function* () {
      const samClient = yield* as(sam),
        visitor = yield* as(guest)

      for (const read of [
        visitor.TodoList.get(work).pipe(Effect.asVoid),
        visitor.TodoList.watch(work).pipe(Stream.runHead, Effect.asVoid),
        visitor.RecentHistory({ list: work }).pipe(Effect.asVoid)
      ]) {
        assert.instanceOf(yield* read.pipe(Effect.flip), NotListMember)
      }

      const receipt = yield* samClient.AddTodo(
        { id, title: "private work", list: work },
        { commandId: "private-add", consistency: "strong" }
      )

      assert.instanceOf(
        yield* visitor
          .AddTodo({ id, title: "private work", list: work }, { commandId: "private-add" })
          .pipe(Effect.flip),
        NotListMember
      )

      const deniedReads: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
        visitor.TodoList.get(work),
        visitor.TodoList.snapshot(work),
        visitor.TodoList.watch(work).pipe(Stream.runHead),
        visitor.HistoryFeed.watch(work).pipe(Stream.runHead),
        visitor.RecentHistory({ list: work })
      ]

      for (const call of deniedReads) {
        assert.instanceOf(yield* call.pipe(Effect.flip), NotListMember)
      }

      for (const occupied of [id, TodoId.make("new-denied")]) {
        assert.instanceOf(
          yield* visitor.AddTodo({ id: occupied, title: "denied", list: work }).pipe(Effect.flip),
          NotListMember
        )
      }

      for (const deniedId of [id, TodoId.make("missing-work-id")]) {
        assert.instanceOf(
          yield* visitor.MarkTodo({ id: deniedId, done: true, list: work }).pipe(Effect.flip),
          NotListMember
        )
        assert.instanceOf(
          yield* visitor.RemoveTodo({ id: deniedId, list: work }).pipe(Effect.flip),
          NotListMember
        )
        assert.instanceOf(
          yield* visitor.OfferTodo({ id: deniedId, to: alex, list: work }).pipe(Effect.flip),
          NotListMember
        )
        assert.instanceOf(
          yield* visitor.AnswerOffer({ id: deniedId, accept: true, list: work }).pipe(Effect.flip),
          NotListMember
        )
      }

      assert.instanceOf(
        yield* visitor.MarkTodo({ id, done: true, list: work }).pipe(Effect.flip),
        NotListMember
      )
      assert.instanceOf(
        yield* visitor.RemoveTodo({ id, list: work }).pipe(Effect.flip),
        NotListMember
      )
      assert.instanceOf(
        yield* visitor.MoveTodo({ id, list: work, to: home }).pipe(Effect.flip),
        NotListMember
      )
      assert.strictEqual(
        (yield* samClient.RecentHistory({ list: work }, { atLeast: token(receipt) })).entries
          .length,
        1
      )
      assert.deepStrictEqual((yield* visitor.TodoList.get(home))?.todos ?? [], [])
    }).pipe(Effect.scoped, Effect.provide(TodosInMemory))
)

it.live(
  "one move updates both real keys, both histories and keeps later Work changes out of Home",
  () =>
    Effect.gen(function* () {
      const client = yield* as(sam)
      yield* client.AddTodo({ id, title: "same identity" }, { consistency: "strong" })

      const moved = yield* client.MoveTodo(
        { id, to: work },
        { commandId: "move", consistency: "strong" }
      )

      assert.deepStrictEqual(
        (yield* client.TodoList.get(home, { atLeast: token(moved) }))?.todos,
        []
      )
      assert.deepStrictEqual(
        (yield* client.TodoList.get(work, { atLeast: token(moved) }))?.todos.map((t) => t.id),
        [id]
      )
      const homeHistory = (yield* client.RecentHistory({}, { atLeast: token(moved) })).entries

      const workHistory = (yield* client.RecentHistory({ list: work }, { atLeast: token(moved) }))
        .entries

      assert.deepStrictEqual(
        homeHistory.map((e) => e.change),
        ["moved out", "added"]
      )
      assert.deepStrictEqual(
        workHistory.map((e) => e.change),
        ["moved in"]
      )
      assert.isDefined(homeHistory[0])
      assert.isDefined(workHistory[0])
      assert.strictEqual(homeHistory[0].id, workHistory[0].id)
      assert.deepStrictEqual(
        yield* client.MoveTodo({ id, to: work }, { commandId: "move", consistency: "strong" }),
        moved
      )
      assert.instanceOf(yield* client.MarkTodo({ id, done: true }).pipe(Effect.flip), ListChanged)
      const mark = yield* client.MarkTodo({ id, done: true, list: work }, { consistency: "strong" })
      assert.deepStrictEqual(
        (yield* client.RecentHistory({}, { atLeast: token(mark) })).entries,
        homeHistory
      )
      assert.deepStrictEqual(
        (yield* client.RecentHistory({ list: work }, { atLeast: token(mark) })).entries.map(
          (e) => e.change
        ),
        ["ticked off", "moved in"]
      )
    }).pipe(Effect.scoped, Effect.provide(TodosInMemory))
)

it.live(
  "concurrent moves serialize on the todo, with one event and an explicit stale-source refusal",
  () =>
    Effect.gen(function* () {
      const left = yield* as(sam),
        right = yield* as(sam)

      yield* left.AddTodo({ id, title: "race" }, { consistency: "strong" })

      const results = yield* Effect.all(
        [
          left
            .MoveTodo({ id, to: work }, { commandId: "left", consistency: "strong" })
            .pipe(Effect.exit),
          right
            .MoveTodo({ id, to: work }, { commandId: "right", consistency: "strong" })
            .pipe(Effect.exit)
        ],
        { concurrency: "unbounded" }
      )

      assert.strictEqual(results.filter(Exit.isSuccess).length, 1)
      const failed = results.find(Exit.isFailure)!

      if (!Exit.isFailure(failed)) {
        return assert.fail("expected the concurrent loser")
      }

      assert.instanceOf(Option.getOrThrow(Cause.findErrorOption(failed.cause)), ListChanged)
      const rejected = yield* right.MoveTodo({ id, to: work }).pipe(Effect.flip)
      assert.instanceOf(rejected, ListChanged)
      assert.strictEqual((yield* left.RecentHistory({ list: work })).entries.length, 1)
      assert.strictEqual((yield* left.TodoList.get(work))!.todos.length, 1)
      assert.strictEqual((yield* left.TodoList.get(home))!.todos.length, 0)
    }).pipe(Effect.scoped, Effect.provide(TodosInMemory))
)

it.live("handoffs require target membership and cannot move an open offer", () =>
  Effect.gen(function* () {
    const client = yield* as(sam),
      recipient = yield* as(alex)

    yield* client.AddTodo({ id, title: "shared task", list: work }, { consistency: "strong" })
    assert.instanceOf(
      yield* client.OfferTodo({ id, to: guest, list: work }).pipe(Effect.flip),
      NotListMember
    )
    yield* client.OfferTodo({ id, to: alex, list: work }, { consistency: "strong" })
    assert.strictEqual(
      (yield* client.MoveTodo({ id, list: work, to: home }).pipe(Effect.flip))._tag,
      "AlreadyOffered"
    )
    assert.instanceOf(
      yield* recipient.AnswerOffer({ id, accept: true }).pipe(Effect.flip),
      ListChanged
    )
    yield* recipient.AnswerOffer({ id, accept: true, list: work }, { consistency: "strong" })

    for (let n = 0; n < 100; n++) {
      const view = yield* recipient.TodoList.get(work)

      if (view?.todos[0]?.owner === alex) {
        assert.isNull(view.todos[0].offeredTo)

        return
      }

      yield* Effect.sleep("5 millis")
    }

    assert.fail("handoff did not settle")
  }).pipe(Effect.scoped, Effect.provide(TodosInMemory))
)

it.effect(
  "moving a checked todo keeps its original scheduled clear and clears only its destination",
  () => {
    const todo = Todo.ref(id)

    return modelStory()(
      Story.provide(CurrentActor, { name: sam }),
      Story.when(new AddTodo({ id, title: "timer", list: home })),
      Story.then(todo, new TodoAdded({ title: "timer", by: sam, list: home })),
      Story.when(new MarkTodo({ id, done: true, list: home })),
      Story.then(todo, new TodoMarked({ title: "timer", done: true, by: sam, list: home })),
      Story.advance("6 seconds"),
      Story.when(new MoveTodo({ id, list: home, to: work })),
      Story.then(
        todo,
        new TodoMoved({ from: home, to: work, title: "timer", done: true, owner: sam, by: sam })
      ),
      Story.view(TodoList, home, { todos: [] }),
      Story.view(TodoList, work, {
        todos: [{ id, title: "timer", done: true, owner: sam, offeredTo: null }]
      }),
      Story.advance("4 seconds"),
      Story.then(todo, new TodoCleared({ title: "timer", list: work })),
      Story.view(TodoList, work, { todos: [] })
    )
  }
)

it.live("destination membership also guards a cached move receipt before state lookup", () =>
  Effect.gen(function* () {
    const owner = yield* as(sam),
      visitor = yield* as(guest)

    const id = TodoId.make("cached-move")
    yield* owner.AddTodo({ id, title: "move identity" }, { consistency: "strong" })
    yield* owner.MoveTodo({ id, to: work }, { commandId: "original-move", consistency: "strong" })
    assert.instanceOf(
      yield* visitor.MoveTodo({ id, to: work }, { commandId: "original-move" }).pipe(Effect.flip),
      NotListMember
    )
    const own = TodoId.make("guest-owned")
    yield* visitor.AddTodo({ id: own, title: "guest Home" }, { consistency: "strong" })

    for (const target of [own, TodoId.make("missing")]) {
      assert.instanceOf(
        yield* visitor.MoveTodo({ id: target, to: work }).pipe(Effect.flip),
        NotListMember
      )
    }

    assert.deepStrictEqual(
      (yield* visitor.TodoList.get(home))!.todos.map((row) => row.id),
      [own]
    )
    assert.deepStrictEqual(
      (yield* owner.TodoList.get(work))!.todos.map((row) => row.id),
      [id]
    )
  }).pipe(Effect.scoped, Effect.provide(TodosInMemory))
)

it.effect("an explicit Sam Work offer expires into Work History without leaking into Home", () => {
  const id = TodoId.make("work-expiry"),
    offer = handOffId(id, 1),
    ref = Todo.ref(id)

  return modelStory()(
    Story.provide(CurrentActor, { name: sam }),
    Story.when(new AddTodo({ id, list: work, title: "Work offer" })),
    Story.then(ref, new TodoAdded({ list: work, title: "Work offer", by: sam })),
    Story.when(new OfferTodo({ id, list: work, to: alex })),
    Story.then(
      ref,
      new TodoOffered({ list: work, title: "Work offer", handOff: offer, from: sam, to: alex })
    ),
    Story.call(Notifier.offered, { to: alex, title: "Work offer" }),
    Story.succeed(Notifier.offered, undefined),
    Story.advance("1 day"),
    Story.then(
      ref,
      Story.inOrder(
        new OfferLapsed({ list: work, title: "Work offer", handOff: offer }),
        new OfferWithdrawn({
          list: work,
          title: "Work offer",
          owner: sam,
          to: alex,
          reason: "lapsed"
        })
      )
    ),
    Story.view(TodoList, work, {
      todos: [{ id, title: "Work offer", done: false, owner: sam, offeredTo: null }]
    }),
    Story.query(RecentHistory, { list: work }, (page) =>
      assert.deepStrictEqual(
        page.entries.map((row) => row.change),
        ["kept", "offered", "added"]
      )
    ),
    Story.query(RecentHistory, {}, (page) => assert.deepStrictEqual(page.entries, []))
  )
})
