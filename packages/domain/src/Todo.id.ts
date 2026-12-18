// A todo's identity. Branded, so a random string can't be passed as one.
import { Schema } from "effect"

export const TodoId = Schema.NonEmptyString.pipe(Schema.brand("TodoId"))

export type TodoId = typeof TodoId.Type

// The caller picks the id, so sending the same add twice can't make two todos.
export const newTodoId = (): TodoId => TodoId.make(crypto.randomUUID().slice(0, 8))
