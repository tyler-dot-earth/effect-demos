// Connects the todo to its HandOff saga.
//
//   TodoOffered   ──▶ start the saga, and set a deadline a day out
//   OfferAnswered ──▶ tell the saga the answer, and call the deadline off
//   OfferLapsed   ──▶ (the deadline fired) tell the saga it lapsed
//
// The deadline is a scheduled ExpireOffer on the todo, so it survives
// restarts the same way AutoClear's timer does.
import * as Domain from "@alchemy.run/domain"
import { Effect } from "effect"
import { OfferAnswered } from "./AnswerOffer.command.ts"
import { ExpireOffer, OfferLapsed } from "./ExpireOffer.command.ts"
import { Answer, HandOff } from "./HandOff.saga.ts"
import { TodoOffered } from "./OfferTodo.command.ts"
import { Todo } from "./Todo.aggregate.ts"

export const offerLasts = "1 day"

// One deadline per todo: a todo is only ever on offer to one person.
const deadline = "expire offer"

export class HandOffs extends Domain.Policy(
  "HandOffs",
  {
    from: Todo,
    on: [TodoOffered, OfferAnswered, OfferLapsed]
  },
  { description: "Runs a hand-off for each offer, with a deadline." }
) {}

export const HandOffsLive = HandOffs.toLayer(
  Effect.gen(function* () {
    const todos = yield* Todo
    const handOffs = yield* HandOff

    return Effect.fn(function* ({ source, event }) {
      switch (event._tag) {
        case "TodoOffered": {
          // Starting again with the same key returns the same run, so a
          // redelivered event can't start two.
          yield* handOffs.start(event.handOff, {
            todo: source.id,
            from: event.from,
            to: event.to,
            title: event.title
          })
          yield* todos.schedule(new ExpireOffer({ id: source.id, handOff: event.handOff }), {
            after: offerLasts,
            commandId: deadline
          })

          return
        }

        case "OfferAnswered": {
          yield* handOffs.get(event.handOff).signal(Answer, event.accept ? "accepted" : "declined")
          yield* todos.unschedule(source.id, deadline).pipe(
            // Fired already (ExpireOffer found it answered and did nothing),
            // or this answer was delivered twice.
            Effect.catchTags({
              AlreadyExecuted: () => Effect.void,
              AlreadyCancelled: () => Effect.void,
              NotScheduled: () => Effect.void
            })
          )

          return
        }

        case "OfferLapsed":
          return yield* handOffs.get(event.handOff).signal(Answer, "lapsed")
      }
    })
  })
)
