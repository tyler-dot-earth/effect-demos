// The contract, in plain effect/rpc. The server and every client import this,
// so neither can drift from it.
import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

export const Surface = Schema.Literals(["web", "terminal"])

export type Surface = typeof Surface.Type

export const Watching = Schema.Struct({ web: Schema.Int, terminal: Schema.Int })

export interface Watching extends Schema.Schema.Type<typeof Watching> {}

export class PresenceRpcs extends RpcGroup.make(
  // `stream: true`: one request, many answers.
  Rpc.make("Join", { payload: { surface: Surface }, success: Watching, stream: true })
) {}
