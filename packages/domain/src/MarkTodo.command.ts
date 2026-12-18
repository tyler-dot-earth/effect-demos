import { ListAccess } from "./ListAccess.middleware.ts"
import { ListId, NotListMember, ListChanged } from "./List.ts"
import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { Actor } from "./Actor.ts"
import { AlreadyOffered } from "./AlreadyOffered.rejection.ts"
import { NotYours } from "./NotYours.rejection.ts"
import { Session } from "./Session.middleware.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"
import { TodoNotFound } from "./TodoNotFound.rejection.ts"

export class TodoMarked extends Domain.Event("TodoMarked", {
  list: Schema.optionalKey(ListId),
  done: Schema.Boolean,
  title: Title,
  by: Actor
}) {}

export class MarkTodo extends Domain.Command(
  "MarkTodo",
  {
    input: { list: Schema.optionalKey(ListId), id: TodoId, done: Schema.Boolean },
    events: [TodoMarked],
    rejects: [NotListMember, ListChanged, TodoNotFound, NotYours, AlreadyOffered],
    middleware: [Session, ListAccess]
  },
  { description: "Tick one of your todos off, or untick it." }
) {}
