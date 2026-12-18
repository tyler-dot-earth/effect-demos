// Who did something: a name, as people type it. There are no accounts here,
// so a name is all a person is.
import { Schema } from "effect"

export const maxActor = 32
export const Actor = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxActor))

export type Actor = typeof Actor.Type

// What a shell or a form gives: trimmed first, then checked.
export const ActorFromInput = Schema.Trim.pipe(Schema.decodeTo(Actor))

// Whoever didn't say.
export const guest = Schema.decodeSync(Actor)("guest")
