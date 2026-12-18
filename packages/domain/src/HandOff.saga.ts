// A saga is a process that takes time: here, handing a todo to someone.
//
//   offered ──▶ tell them ──▶ wait for an answer ──▶ yes ──▶ hand it over
//                                    │
//                                    └─ no, or a day passes ──▶ put it back
//
// Completed step results are kept, so a run that's stopped halfway
// (a deploy, a crash) picks up where it was. Waiting a day costs nothing:
// the run sleeps until the answer arrives. An external delivery before its
// step result is recorded can repeat.
import { Saga } from "@alchemy.run/domain"
import { Cause, Effect, Option, Schema } from "effect"
import { Activity, DurableDeferred } from "effect/workflow"
import { Actor } from "./Actor.ts"
import { HandOffId } from "./HandOff.id.ts"
import { Notifier, NotifierDown } from "./Notifier.external.ts"
import { SettleOffer } from "./SettleOffer.command.ts"
import type { Outcome } from "./SettleOffer.command.ts"
import { Title } from "./Title.ts"
import { Todo } from "./Todo.aggregate.ts"
import { TodoId } from "./Todo.id.ts"

// What the run waits on. The HandOffs policy fills it in: with the answer,
// or with "lapsed" when the day is up.
export const Answer = DurableDeferred.make("answer", {
  success: Schema.Literals(["accepted", "declined", "lapsed"])
})

// How a run that ends without a hand-over is refused.
export class TurnedDown extends Schema.TaggedError<TurnedDown>()("TurnedDown", {
  reason: Schema.Literals(["declined", "lapsed"])
}) {}

export class HandOff extends Saga(
  "HandOff",
  {
    key: HandOffId,
    input: { todo: TodoId, from: Actor, to: Actor, title: Title },
    rejects: [TurnedDown]
  },
  { description: "Offers a todo to someone, and hands it over if they say yes." }
) {}

// Why the todo goes back, from how the run failed. Stopped by hand counts as
// lapsed: nobody said yes.
const reasonOf = (cause: Cause.Cause<TurnedDown>): Exclude<Outcome, "accepted"> =>
  Option.match(Cause.findErrorOption(cause), {
    onNone: () => "lapsed",
    onSome: (error) => error.reason
  })

export const HandOffLive = HandOff.toLayer(
  Effect.gen(function* () {
    const todos = yield* Todo
    const notifier = yield* Notifier

    return Effect.fn(function* ({
      key,
      todo,
      from,
      to,
      title
    }: {
      key: HandOffId
      todo: TodoId
      from: Actor
      to: Actor
      title: typeof Title.Type
    }) {
      // SettleOffer never refuses, so there's nothing to handle but a crash.
      const settle = (outcome: Outcome) =>
        Activity.make({
          name: `settle ${outcome}`,
          execute: todos
            .send(new SettleOffer({ id: todo, handOff: key, outcome }))
            .pipe(Effect.asVoid, Effect.orDie)
        })

      // Telling them is a courtesy: the offer is on their list either way.
      // So a notifier that's down is logged, not a reason to call it off. (It
      // can't be: a step can run twice, and the first time may have got
      // through.)
      yield* Activity.make({
        name: "notify",
        error: NotifierDown,
        execute: notifier.offered({ deliveryKey: key, to, from, title })
      }).pipe(
        Effect.catchTag("NotifierDown", () =>
          Effect.logWarning(`couldn't tell ${to} about ${title}`)
        ),
        // From here, however this run ends short of a yes (turned down,
        // lapsed, stopped by hand) puts the todo back with its owner.
        HandOff.withCompensation((_, cause) => settle(reasonOf(cause)))
      )

      const answer = yield* DurableDeferred.await(Answer)

      if (answer !== "accepted") {
        return yield* new TurnedDown({ reason: answer })
      }

      yield* settle("accepted")
    })
  })
)
