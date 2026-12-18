import { home } from "../src/List.ts"
import { assert, it } from "@effect/vitest"
import { Story } from "@alchemy.run/domain/Story"
import { Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { Actor } from "../src/Actor.ts"
import { TodoAdded } from "../src/AddTodo.command.ts"
import { AnswerOffer, OfferAnswered } from "../src/AnswerOffer.command.ts"
import { OfferWithdrawn } from "../src/SettleOffer.command.ts"
import { CurrentActor } from "../src/CurrentActor.context.ts"
import { HandOff } from "../src/HandOff.saga.ts"
import { handOffId } from "../src/HandOff.id.ts"
import { HistoryStoreMemory } from "../src/HistoryStore.ts"
import { OfferTodo, TodoOffered } from "../src/OfferTodo.command.ts"
import { Todo } from "../src/Todo.aggregate.ts"
import { TodoId } from "../src/Todo.id.ts"
import { Todos } from "../src/Todos.model.ts"
import { TodosHandlers } from "../src/Todos.handlers.ts"
import { Notifier, NotifierDown } from "../src/Notifier.external.ts"
import { makeDemoReceiver } from "../src/notification-delivery.ts"
import { Title } from "../src/Title.ts"

const notice = {
  deliveryKey: "offer-1",
  to: Actor.make("alex"),
  from: Actor.make("sam"),
  title: Title.make("buy milk")
}

it.effect(
  "concurrent identical sends deliver once, distinct offers survive and saturation never evicts",
  () =>
    Effect.gen(function* () {
      const delivered: Array<string> = []

      const receive = makeDemoReceiver(
        (n) =>
          Effect.sync(() => {
            delivered.push(n.deliveryKey)
          }),
        2
      )

      yield* Effect.all([receive(notice), receive(notice)], { concurrency: "unbounded" })
      yield* receive({ ...notice, deliveryKey: "offer-2" })
      assert.deepStrictEqual(delivered, ["offer-1", "offer-2"])
      assert.isTrue(
        Exit.isFailure(
          yield* Effect.exit(receive({ ...notice, title: Title.make("changed payload") }))
        )
      )
      assert.isTrue(
        Exit.isFailure(yield* Effect.exit(receive({ ...notice, deliveryKey: "offer-3" })))
      )
      yield* receive(notice)
      assert.deepStrictEqual(delivered, ["offer-1", "offer-2"])

      const independent = makeDemoReceiver((n) =>
        Effect.sync(() => {
          delivered.push(n.deliveryKey)
        })
      )

      yield* independent(notice)
      assert.strictEqual(delivered.length, 3)
    })
)

it.effect("a real typed receiver failure leaves the same send retryable", () =>
  Effect.gen(function* () {
    let attempts = 0

    const receive = makeDemoReceiver(() =>
      Effect.suspend(() => (++attempts === 1 ? Effect.fail(new NotifierDown()) : Effect.void))
    )

    assert.isTrue(Exit.isFailure(yield* Effect.exit(receive(notice))))
    yield* receive(notice)
    yield* receive(notice)
    assert.strictEqual(attempts, 2)
  })
)

it.effect("real handoff offers get different delivery identities even with the same title", () =>
  Effect.gen(function* () {
    const received: Array<string> = []

    const receiver = makeDemoReceiver(({ deliveryKey }) =>
      Effect.sync(() => {
        received.push(deliveryKey)
      })
    )

    const layer = TodosHandlers.pipe(
      Layer.provide(HistoryStoreMemory),
      Layer.provide(Notifier.toLayer(Effect.succeed({ offered: receiver })))
    )

    const run = Story.make(Todos, { layer })

    const a = Todo.ref(TodoId.make("first")),
      b = Todo.ref(TodoId.make("second"))

    yield* run(
      Story.given(a, new TodoAdded({ list: home, title: notice.title, by: notice.from })),
      Story.given(b, new TodoAdded({ list: home, title: notice.title, by: notice.from })),
      Story.provide(CurrentActor, { name: notice.from }),
      ...[a, b].flatMap((todo) => [
        Story.when(new OfferTodo({ id: todo.id, to: notice.to })),
        Story.then(
          todo,
          new TodoOffered({
            list: home,
            handOff: handOffId(todo.id, 1),
            title: notice.title,
            from: notice.from,
            to: notice.to
          })
        ),
        Story.call(Notifier.offered, { to: notice.to, title: notice.title }),
        Story.returned(Notifier.offered, undefined),
        Story.saga(HandOff, handOffId(todo.id, 1), { _tag: "Running" })
      ]),
      Story.provide(CurrentActor, { name: notice.to }),
      Story.when(new AnswerOffer({ id: a.id, accept: false })),
      Story.then(
        a,
        new OfferAnswered({
          list: home,
          handOff: handOffId(a.id, 1),
          title: notice.title,
          by: notice.to,
          accept: false
        })
      ),
      Story.then(
        a,
        new OfferWithdrawn({
          list: home,
          title: notice.title,
          owner: notice.from,
          to: notice.to,
          reason: "declined"
        })
      ),
      Story.provide(CurrentActor, { name: notice.from }),
      Story.when(new OfferTodo({ id: a.id, to: notice.to })),
      Story.then(
        a,
        new TodoOffered({
          list: home,
          handOff: handOffId(a.id, 2),
          title: notice.title,
          from: notice.from,
          to: notice.to
        })
      ),
      Story.call(Notifier.offered, { deliveryKey: handOffId(a.id, 2) }),
      Story.returned(Notifier.offered, undefined),
      Story.saga(HandOff, handOffId(a.id, 2), { _tag: "Running" })
    )
    assert.deepStrictEqual(received, [handOffId(a.id, 1), handOffId(b.id, 1), handOffId(a.id, 2)])
  })
)

it.effect("a canceled queued notification never sends or waits for the active delivery", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const canceled = yield* Deferred.make<void>()
    const delivered: Array<string> = []

    const receive = makeDemoReceiver((n) =>
      Effect.gen(function* () {
        yield* Deferred.succeed(started, undefined)
        yield* Deferred.await(release)
        delivered.push(n.deliveryKey)
      })
    )

    yield* Effect.gen(function* () {
      const active = yield* receive(notice).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* Deferred.await(started)

      const waiter = yield* receive({ ...notice, deliveryKey: "waiting-offer" }).pipe(
        Effect.forkScoped({ startImmediately: true })
      )

      yield* Fiber.interrupt(waiter).pipe(
        Effect.andThen(Deferred.succeed(canceled, undefined)),
        Effect.forkScoped({ startImmediately: true })
      )
      // Drain queued cancellation work without releasing the delivery or advancing time.
      yield* Effect.withFiber((fiber) => Effect.sync(() => fiber.currentDispatcher.flush()))
      assert.isTrue(
        yield* Deferred.isDone(canceled),
        "a queued send must cancel before delivery is released"
      )
      assert.deepStrictEqual(delivered, [])
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(active)
      yield* receive(notice)
      assert.deepStrictEqual(delivered, [notice.deliveryKey])
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)), Effect.scoped)
  })
)

it.effect(
  "canceling an active notification protects delivery and records its deduplication key",
  () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const canceled = yield* Deferred.make<void>()
      const delivered: Array<string> = []

      const receive = makeDemoReceiver((n) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(started, undefined)
          yield* Deferred.await(release)
          delivered.push(n.deliveryKey)
        })
      )

      yield* Effect.gen(function* () {
        const active = yield* receive(notice).pipe(Effect.forkScoped({ startImmediately: true }))
        yield* Deferred.await(started)

        const cancellation = yield* Fiber.interrupt(active).pipe(
          Effect.andThen(Deferred.succeed(canceled, undefined)),
          Effect.forkScoped({ startImmediately: true })
        )

        yield* Effect.withFiber((fiber) => Effect.sync(() => fiber.currentDispatcher.flush()))
        assert.isFalse(yield* Deferred.isDone(canceled))
        assert.deepStrictEqual(delivered, [])
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(cancellation)
        yield* receive(notice)
        assert.deepStrictEqual(delivered, [notice.deliveryKey])
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)), Effect.scoped)
    })
)
