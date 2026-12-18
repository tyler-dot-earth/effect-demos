import { Schema } from "effect"
import { ListId } from "./List.ts"
// Not in the Api: the HandOffs policy schedules it for a day after the offer.
// It never refuses. If the offer was answered by then, it does nothing.
import { Event as DomainEvent, Command as DomainCommand } from "@alchemy.run/domain"
import { HandOffId } from "./HandOff.id.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"

export class OfferLapsed extends DomainEvent("OfferLapsed", {
  list: Schema.optionalKey(ListId),
  handOff: HandOffId,
  title: Title
}) {}

export class ExpireOffer extends DomainCommand(
  "ExpireOffer",
  {
    input: { id: TodoId, handOff: HandOffId },
    events: [OfferLapsed]
  },
  { description: "Give up on an offer nobody answered." }
) {}
