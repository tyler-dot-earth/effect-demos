// The Notifier's adapter for local dev: it writes the message to the log.
// A real one would send an email or a chat message here, and fail with
// NotifierDown when the vendor can't be reached.
import { Effect } from "effect"
import { makeDemoReceiver } from "./notification-delivery.ts"
import { Notifier } from "./Notifier.external.ts"

export const NotifierLog = Notifier.toLayer(
  Effect.sync(() => ({
    offered: makeDemoReceiver(({ to, from, title }) =>
      Effect.logInfo(`to ${to}: ${from} offered you "${title}"`)
    )
  }))
)

// One that tells nobody, for tests and the case gallery.
export const NotifierNowhere = Notifier.toLayer(Effect.succeed({ offered: () => Effect.void }))
