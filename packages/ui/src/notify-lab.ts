// The handoff's external-delivery boundary, isolated from the authoritative app.
import type { Option } from "effect"
import { Context, Effect, Layer, Schema, SubscriptionRef } from "effect"
import { Activity, DurableDeferred, Workflow, WorkflowEngine } from "effect/workflow"
import { Actor } from "@todos/domain/Actor.ts"
import { HandOffId } from "@todos/domain/HandOff.id.ts"
import { makeDemoReceiver } from "@todos/domain/notification-delivery.ts"
import { Title } from "@todos/domain/Title.ts"

const payload = (offer: typeof HandOffId.Type, title: typeof Title.Type) => ({
  offer,
  title,
  from: Actor.make("sam"),
  to: Actor.make("alex")
})

const Phase = Schema.Literals(["starting", "ack lost", "waiting for recipient", "accepted"])

const Offer = Schema.Struct({
  offer: HandOffId,
  title: Title,
  key: Schema.NullOr(Schema.String),
  deliveries: Schema.Int,
  passes: Schema.Int,
  phase: Phase
})

const Delivery = Schema.Struct({ offer: HandOffId, title: Title, key: Schema.String })

export const NotificationState = Schema.Struct({
  offers: Schema.Array(Offer).check(Schema.isMaxLength(8)),
  naive: Schema.Array(Delivery).check(Schema.isMaxLength(16)),
  keyed: Schema.Array(Delivery).check(Schema.isMaxLength(8))
})

const Accepted = DurableDeferred.make("recipient accepts")

const Notice = Workflow.make("HandoffNoticeLab", {
  payload: { offer: HandOffId, title: Title, from: Actor, to: Actor },
  idempotencyKey: ({ offer }) => offer
})

export class NotificationLab extends Context.Service<
  NotificationLab,
  {
    readonly state: SubscriptionRef.SubscriptionRef<typeof NotificationState.Type>
    readonly start: (title: typeof Title.Type) => Effect.Effect<void>
    readonly resume: (offer: typeof HandOffId.Type) => Effect.Effect<void>
    readonly accept: (offer: typeof HandOffId.Type) => Effect.Effect<void>
    readonly poll: (
      offer: typeof HandOffId.Type
    ) => Effect.Effect<Option.Option<Workflow.Result<void, never>>>
  }
>()("NotificationLab") {}

export const NotificationLabLive = Layer.unwrap(
  Effect.gen(function* () {
    const engine = yield* WorkflowEngine.WorkflowEngine

    const state = yield* SubscriptionRef.make<typeof NotificationState.Type>({
      offers: [],
      naive: [],
      keyed: []
    })

    const withEngine = <A, E>(effect: Effect.Effect<A, E, WorkflowEngine.WorkflowEngine>) =>
      Effect.provideService(effect, WorkflowEngine.WorkflowEngine, engine)

    const id = (offer: typeof HandOffId.Type) =>
      Notice.executionId(payload(offer, Title.make("demo")))

    const change = (
      offer: typeof HandOffId.Type,
      f: (row: typeof Offer.Type) => typeof Offer.Type
    ) =>
      SubscriptionRef.update(state, (s) => ({
        ...s,
        offers: s.offers.map((row) => (row.offer === offer ? f(row) : row))
      }))

    const receive = makeDemoReceiver(
      ({ deliveryKey, title }) =>
        SubscriptionRef.update(state, (s) => {
          const match = s.offers.find((row) => row.key === deliveryKey)

          if (!match) {
            throw new Error("Unknown delivery key: " + deliveryKey)
          }

          const { offer } = match

          return { ...s, keyed: [...s.keyed, { offer, title, key: deliveryKey }] }
        }),
      8
    )

    const registered = Notice.toLayer(({ offer, title, from, to }) =>
      Effect.gen(function* () {
        yield* change(offer, (row) => ({ ...row, passes: row.passes + 1 }))
        yield* Activity.make({
          name: "notify",
          execute: Effect.gen(function* () {
            const key = yield* Activity.idempotencyKey("offered")

            // Both fake receivers see the same logical send. Only one deduplicates.
            const loseAck = yield* SubscriptionRef.modify(state, (s) => {
              const match = s.offers.find((row) => row.offer === offer)

              if (!match) {
                throw new Error("Unknown offer: " + offer)
              }

              const first = match.deliveries === 0
              const delivery = { offer, title, key }

              return [
                first,
                {
                  ...s,
                  naive: [...s.naive, delivery],
                  offers: s.offers.map((row) =>
                    row.offer === offer
                      ? { ...row, key, deliveries: row.deliveries + 1, phase: row.phase }
                      : row
                  )
                }
              ]
            })

            yield* receive({ deliveryKey: key, title, from, to }).pipe(Effect.orDie)
            yield* change(offer, (row) => ({
              ...row,
              phase: loseAck ? "ack lost" : "waiting for recipient"
            }))

            // The receiver acted, but this Activity has no completed result to record.
            // Public suspension is deliberate: there is no fabricated recorded failure.
            if (loseAck) {
              return yield* Workflow.suspend(yield* WorkflowEngine.WorkflowInstance)
            }
          })
        })
        yield* change(offer, (row) => ({ ...row, phase: "waiting for recipient" }))
        yield* DurableDeferred.await(Accepted)
        yield* change(offer, (row) => ({ ...row, phase: "accepted" }))
      })
    )

    return Layer.succeed(NotificationLab, {
      state,
      start: (title) =>
        Effect.gen(function* () {
          const offer = yield* SubscriptionRef.modify(state, (s) => {
            if (s.offers.length === 8) {
              return [null, s]
            }

            const offer = HandOffId.make("offer-" + (s.offers.length + 1))

            return [
              offer,
              {
                ...s,
                offers: [
                  ...s.offers,
                  { offer, title, key: null, deliveries: 0, passes: 0, phase: "starting" as const }
                ]
              }
            ]
          })

          if (offer !== null) {
            yield* withEngine(Notice.execute(payload(offer, title), { discard: true }))
          }
        }),
      resume: (offer) =>
        withEngine(Effect.flatMap(id(offer), (executionId) => Notice.resume(executionId))),
      accept: (offer) =>
        withEngine(
          Effect.flatMap(id(offer), (executionId) =>
            DurableDeferred.succeed(Accepted, {
              token: DurableDeferred.tokenFromExecutionId(Accepted, {
                workflow: Notice,
                executionId
              }),
              value: undefined
            })
          )
        ),
      poll: (offer) =>
        withEngine(Effect.flatMap(id(offer), (executionId) => Notice.poll(executionId)))
    }).pipe(Layer.provide(registered))
  })
).pipe(Layer.provide(WorkflowEngine.layerMemory))
