// A bounded demo receiver, not an external exactly-once guarantee.
import { Effect, Schema, Semaphore } from "effect"
import { NotifierDown, OfferedNotice } from "./Notifier.external.ts"

export const demoInboxLimit = 256
const sameNotice = Schema.toEquivalence(OfferedNotice)

export const makeDemoReceiver = (
  deliver: (notice: typeof OfferedNotice.Type) => Effect.Effect<void, NotifierDown>,
  capacity = demoInboxLimit
) => {
  const accepted = new Map<string, typeof OfferedNotice.Type>()
  const lock = Semaphore.makeUnsafe(1)

  // Waiting for a permit stays interruptible. Once delivery starts, protect it
  // together with recording the accepted key so cancellation cannot cause a resend.
  return (notice: typeof OfferedNotice.Type) =>
    lock.withPermit(
      Effect.gen(function* () {
        const previous = accepted.get(notice.deliveryKey)

        if (previous) {
          return sameNotice(previous, notice) ? undefined : yield* new NotifierDown()
        }

        // Never evict a key and silently redeliver it. Saturation is a courtesy
        // notification failure, so the real offer remains available to its recipient.
        if (accepted.size >= capacity) {
          return yield* new NotifierDown()
        }

        yield* deliver(notice)
        accepted.set(notice.deliveryKey, { ...notice })
      }).pipe(Effect.uninterruptible)
    )
}
