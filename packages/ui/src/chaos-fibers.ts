// beta.88 detaches domain timers and policy fibers. Install only around the
// in-process domain client, never the UI or inspector. Callbacks only observe;
// the owning Layer finalizer interrupts through public Effect APIs.
import { Effect, Fiber, Layer, Supervisor } from "effect"

export const DisposableDomainFibers = Layer.unwrap(
  Effect.gen(function* () {
    const live = new Set<Fiber.Fiber<unknown, unknown>>()

    const supervisor: Supervisor.Supervisor = {
      onStart: (fiber) => {
        live.add(fiber)
      },
      onEnd: (fiber) => {
        live.delete(fiber)
      },
      onBlock: () => {},
      onUnblock: () => {}
    }

    yield* Effect.addFinalizer(() =>
      Effect.withFiber((current) =>
        Fiber.interruptAll([...live].filter((fiber) => fiber.id !== current.id))
      )
    )

    return Supervisor.layer(supervisor)
  })
)
