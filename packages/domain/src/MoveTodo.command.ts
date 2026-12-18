import { ListAccess } from "./ListAccess.middleware.ts"
import { Event as DomainEvent, Command as DomainCommand } from "@alchemy.run/domain"
import { Schema } from "effect"
import { Actor } from "./Actor.ts"
import { AlreadyOffered } from "./AlreadyOffered.rejection.ts"
import { ListId, ListChanged, NotListMember } from "./List.ts"
import { NotYours } from "./NotYours.rejection.ts"
import { Session } from "./Session.middleware.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"
import { TodoNotFound } from "./TodoNotFound.rejection.ts"

export class TodoMoved extends DomainEvent("TodoMoved", {
  from: ListId,
  to: ListId,
  title: Title,
  done: Schema.Boolean,
  owner: Actor,
  by: Actor
}) {}

export class MoveTodo extends DomainCommand(
  "MoveTodo",
  {
    input: { id: TodoId, list: Schema.optionalKey(ListId), to: ListId },
    events: [TodoMoved],
    rejects: [TodoNotFound, NotYours, AlreadyOffered, NotListMember, ListChanged],
    middleware: [Session, ListAccess]
  },
  {
    description:
      "Move your todo from its expected list to another list you belong to. Same identity, no move while on offer."
  }
) {}
