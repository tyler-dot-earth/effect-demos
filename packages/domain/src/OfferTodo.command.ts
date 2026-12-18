import { ListAccess } from "./ListAccess.middleware.ts"
import { Schema } from "effect"
import { ListId, NotListMember, ListChanged } from "./List.ts"
// Hand a todo to someone. It isn't theirs until they say yes: the HandOff saga
// tells them, waits for an answer (a day at most), and settles it.
import * as Domain from "@alchemy.run/domain"
import { Actor } from "./Actor.ts"
import { AlreadyOffered } from "./AlreadyOffered.rejection.ts"
import { HandOffId } from "./HandOff.id.ts"
import { NotYours } from "./NotYours.rejection.ts"
import { Session } from "./Session.middleware.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"
import { TodoNotFound } from "./TodoNotFound.rejection.ts"

export class TodoOffered extends Domain.Event("TodoOffered", {
  list: Schema.optionalKey(ListId),
  handOff: HandOffId,
  title: Title,
  from: Actor,
  to: Actor
}) {}

export class AlreadyYours extends Domain.Rejection("AlreadyYours", {}, { httpApiStatus: 409 }) {}

// Ticked off: it's about to clear itself, so there's nothing to hand over.
export class AlreadyDone extends Domain.Rejection("AlreadyDone", {}, { httpApiStatus: 409 }) {}

export class OfferTodo extends Domain.Command(
  "OfferTodo",
  {
    input: { list: Schema.optionalKey(ListId), id: TodoId, to: Actor },
    events: [TodoOffered],
    rejects: [
      NotListMember,
      ListChanged,
      TodoNotFound,
      NotYours,
      AlreadyOffered,
      AlreadyYours,
      AlreadyDone
    ],
    middleware: [Session, ListAccess]
  },
  { description: "Offer one of your todos to someone else." }
) {}
