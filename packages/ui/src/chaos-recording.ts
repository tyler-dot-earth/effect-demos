// One bounded owner for captured actions and request identities.
import { Clock, Effect, Ref } from "effect"
import { recordingLimits } from "./chaos-plan.ts"
import type { Action, Plan, Recording } from "./chaos-plan.ts"

type Capture = {
  readonly steps: Recording["steps"]
  readonly sealed: boolean
  readonly nextId: number
}

const append = (capture: Capture, at: number, action: Action): Capture => {
  if (capture.sealed) {
    return capture
  }

  const steps = [...capture.steps, { at, action }]
  const bytes = new TextEncoder().encode(JSON.stringify({ version: 1, steps }, null, 2)).byteLength

  return steps.length > recordingLimits.actions ||
    at > recordingLimits.millis ||
    bytes > recordingLimits.bytes
    ? { ...capture, sealed: true }
    : { ...capture, steps }
}

export const makeRecording = (initial: Plan) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock
    const started = clock.currentTimeMillisUnsafe()

    const capture = yield* Ref.make<Capture>({
      steps: [{ at: 0, action: { _tag: "Plan", plan: initial } }],
      sealed: false,
      nextId: 0
    })

    return {
      record: (action: Action) =>
        Ref.modify(capture, (current) => {
          const next = append(
            current,
            Math.max(0, clock.currentTimeMillisUnsafe() - started),
            action
          )

          return [next.sealed, next]
        }),
      load: (recording: Recording) =>
        Ref.update(capture, (current) => ({ ...current, steps: recording.steps, sealed: false })),
      nextId: Ref.modify(capture, (current) => {
        let nextId = current.nextId

        // A recording has at most 128 actions; no lifetime seen-ID collection.
        const reserved = new Set(
          current.steps.flatMap(({ action }) => (action._tag === "Call" ? [action.id] : []))
        )

        let id: string

        do {
          id = "request-" + ++nextId
        } while (reserved.has(id))

        return [id, { ...current, nextId }]
      }),
      export: Ref.get(capture).pipe(
        Effect.map(({ steps }) => JSON.stringify({ version: 1, steps }, null, 2))
      )
    }
  })
