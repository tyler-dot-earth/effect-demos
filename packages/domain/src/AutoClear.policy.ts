// A policy is a standing rule: "whenever this happens, do that".
// Whenever a todo is ticked, ask for it to be cleared in 10 seconds.
// Whenever it's unticked, take the request back.
//
//   tick ──▶ schedule ClearTodo in 10s ──▶ ClearTodo
//                        ▲
//               untick cancels it here
//
// The request is saved with the todo, so restarting the server doesn't forget
// it. Only commands that never refuse can be scheduled, since nobody is there to
// hear a refusal when it fires: ClearTodo does nothing if the todo was unticked.
import * as Domain from "@alchemy.run/domain"
import { Effect } from "effect"
import { ClearTodo } from "./ClearTodo.command.ts"
import { TodoMarked } from "./MarkTodo.command.ts"
import { Todo } from "./Todo.aggregate.ts"

export const clearAfter = "10 seconds"

// The name of the request on its todo. Scheduling under the same name replaces
// the last one, so tick, untick, tick gets a fresh 10 seconds.
const clearing = "clear"

export class AutoClear extends Domain.Policy(
  "AutoClear",
  {
    from: Todo,
    on: [TodoMarked]
  },
  { description: "Ticked todos clear themselves unless unticked in time." }
) {}

export const AutoClearLive = AutoClear.toLayer(
  Effect.gen(function* () {
    const todos = yield* Todo

    return Effect.fn(function* ({ source, event }) {
      if (event.done) {
        yield* todos.schedule(new ClearTodo({ id: source.id }), {
          after: clearAfter,
          commandId: clearing
        })
      } else {
        yield* todos.unschedule(source.id, clearing).pipe(
          // Already fired (ClearTodo found it unticked and did nothing), or this
          // untick was delivered twice: either way there's nothing to take back.
          Effect.catchTags({
            AlreadyExecuted: () => Effect.void,
            AlreadyCancelled: () => Effect.void,
            NotScheduled: () => Effect.void
          })
        )
      }
    })
  })
)
