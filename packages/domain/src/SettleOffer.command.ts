import { ListId } from "./List.ts"
// Not in the Api: the HandOff saga sends it, last. It never refuses. It's
// about one offer, so a late settle for an old offer does nothing.
import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { Actor } from "./Actor.ts"
import { HandOffId } from "./HandOff.id.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"

export const Outcome = Schema.Literals(["accepted", "declined", "lapsed"])

export type Outcome = typeof Outcome.Type

export class TodoHandedOver extends Domain.Event("TodoHandedOver", {
  list: Schema.optionalKey(ListId),
  title: Title,
  from: Actor,
  to: Actor
}) {}

export class OfferWithdrawn extends Domain.Event("OfferWithdrawn", {
  list: Schema.optionalKey(ListId),
  title: Title,
  owner: Actor,
  to: Actor,
  reason: Schema.Literals(["declined", "lapsed"])
}) {}

export class SettleOffer extends Domain.Command(
  "SettleOffer",
  {
    input: { id: TodoId, handOff: HandOffId, outcome: Outcome },
    events: [TodoHandedOver, OfferWithdrawn]
  },
  { description: "Hand the todo over, or put it back with its owner." }
) {}
