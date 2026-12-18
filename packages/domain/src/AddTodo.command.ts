import { ListAccess } from "./ListAccess.middleware.ts"
import { Schema } from "effect"
import { ListId, NotListMember } from "./List.ts"
// One file per command: what you can ask for, what gets recorded if the answer
// is yes (events, past tense), and how it can be refused (rejections).
import * as Domain from "@alchemy.run/domain"
import { Actor } from "./Actor.ts"
import { Session } from "./Session.middleware.ts"
import { Title } from "./Title.ts"
import { TodoId } from "./Todo.id.ts"

// `by` is whoever sent it, and the todo is theirs.
export class TodoAdded extends Domain.Event("TodoAdded", {
  list: Schema.optionalKey(ListId),
  title: Title,
  by: Actor
}) {}

export class TodoIdTaken extends Domain.Rejection("TodoIdTaken", {}, { httpApiStatus: 409 }) {}

export class AddTodo extends Domain.Command(
  "AddTodo",
  {
    input: { list: Schema.optionalKey(ListId), id: TodoId, title: Title },
    events: [TodoAdded],
    rejects: [NotListMember, TodoIdTaken],
    // Who's asking: decide reads it as CurrentActor.
    middleware: [Session, ListAccess]
  },
  { description: "Add a todo. Pick any new id. It's yours." }
) {}
