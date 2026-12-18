import { ListAccess } from "./ListAccess.middleware.ts"
import { Schema } from "effect"
import { ListId, NotListMember, ListChanged } from "./List.ts"
import { Event as DomainEvent, Command as DomainCommand } from "@alchemy.run/domain"
import { Actor } from "./Actor.ts"
import { AlreadyOffered } from "./AlreadyOffered.rejection.ts"
import { NotYours } from "./NotYours.rejection.ts"
import { Session } from "./Session.middleware.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"
import { TodoNotFound } from "./TodoNotFound.rejection.ts"

export class TodoRemoved extends DomainEvent("TodoRemoved", {
  list: Schema.optionalKey(ListId),
  title: Title,
  by: Actor
}) {}

export class RemoveTodo extends DomainCommand(
  "RemoveTodo",
  {
    input: { list: Schema.optionalKey(ListId), id: TodoId },
    events: [TodoRemoved],
    rejects: [NotListMember, ListChanged, TodoNotFound, NotYours, AlreadyOffered],
    middleware: [Session, ListAccess]
  },
  { description: "Remove one of your todos for good." }
) {}
