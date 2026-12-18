import { ListAccess } from "./ListAccess.middleware.ts"
import { ListId, NotListMember, ListChanged } from "./List.ts"
// The person a todo was offered to says yes or no.
import { Event as DomainEvent, Rejection, Command as DomainCommand } from "@alchemy.run/domain"
import { Schema } from "effect"
import { Actor } from "./Actor.ts"
import { HandOffId } from "./HandOff.id.ts"
import { Session } from "./Session.middleware.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"
import { TodoNotFound } from "./TodoNotFound.rejection.ts"

export class OfferAnswered extends DomainEvent("OfferAnswered", {
  list: Schema.optionalKey(ListId),
  handOff: HandOffId,
  title: Title,
  by: Actor,
  accept: Schema.Boolean
}) {}

// Not offered to you, or already answered.
export class NoOfferForYou extends Rejection("NoOfferForYou", {}, { httpApiStatus: 409 }) {}

export class AnswerOffer extends DomainCommand(
  "AnswerOffer",
  {
    input: { list: Schema.optionalKey(ListId), id: TodoId, accept: Schema.Boolean },
    events: [OfferAnswered],
    rejects: [NotListMember, ListChanged, TodoNotFound, NoOfferForYou],
    middleware: [Session, ListAccess]
  },
  { description: "Take a todo someone offered you, or turn it down." }
) {}
