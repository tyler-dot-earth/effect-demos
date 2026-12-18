// One offer of one todo. A todo can be offered more than once, so this is the
// todo's id and which offer it is: "milk#2".
import { Schema } from "effect"
import type { TodoId } from "./Todo.id.ts"

export const HandOffId = Schema.String.pipe(Schema.brand("HandOffId"))

export type HandOffId = typeof HandOffId.Type

export const handOffId = (todo: TodoId, nth: number) => HandOffId.make(`${todo}#${nth}`)
