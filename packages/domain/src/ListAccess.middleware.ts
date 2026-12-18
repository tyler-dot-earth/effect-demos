// Runs before receipt replay. Domain decisions keep the same checks for internal callers.
import { Effect, Layer, Option, Schema } from "effect"
import { RpcMiddleware } from "effect/rpc"
import { CurrentActor } from "./CurrentActor.context.ts"
import { ListId, home, NotListMember, requireMember } from "./List.ts"

export class ListAccess extends RpcMiddleware.Service<ListAccess, { requires: CurrentActor }>()(
  "Todos/ListAccess",
  { error: NotListMember }
) {}

const Input = Schema.Struct({ input: Schema.Struct({ list: Schema.optionalKey(ListId) }) })
const MoveInput = Schema.Struct({ input: Schema.Struct({ to: ListId }) })

export const ListAccessLive = Layer.succeed(ListAccess, (effect, { payload, rpc }) =>
  Effect.gen(function* () {
    const actor = (yield* CurrentActor).name
    const request = Schema.decodeUnknownOption(Input)(payload)

    // The RPC's own schema has already checked the command envelope.
    if (Option.isNone(request)) {
      return yield* new NotListMember()
    }

    yield* requireMember(request.value.input.list ?? home, actor)

    if (rpc._tag === "MoveTodo") {
      const move = Schema.decodeUnknownOption(MoveInput)(payload)

      if (Option.isNone(move)) {
        return yield* new NotListMember()
      }

      yield* requireMember(move.value.input.to, actor)
    }

    return yield* effect
  })
)
