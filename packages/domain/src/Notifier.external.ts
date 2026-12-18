// Telling someone a todo is on offer happens outside the model: email, a chat
// message, a push. The model only says what it asks for. An adapter does it
// (src/notifier.ts logs it), and stories answer it themselves.
import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { Actor } from "./Actor.ts"
import { Title } from "./Title.ts"

export class NotifierDown extends Schema.TaggedError<NotifierDown>()("NotifierDown", {}) {}

export const OfferedNotice = Schema.Struct({
  deliveryKey: Schema.NonEmptyString,
  to: Actor,
  from: Actor,
  title: Title
})

export class Notifier extends Domain.ExternalSystem(
  "Notifier",
  {
    offered: { args: OfferedNotice.fields, error: NotifierDown }
  },
  { description: "Tells someone about a todo offered to them." }
) {}
