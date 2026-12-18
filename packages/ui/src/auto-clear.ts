// A DOM-only estimate. The domain alone schedules and clears todos.
import { Clock, Duration, Effect, Schema, Stream } from "effect"
import { Component, Mount } from "effect/ui"
import { clearAfter } from "@todos/domain/AutoClear.policy.ts"

const windowMillis = Duration.toMillis(clearAfter)
export const clearHint = `Auto-clears about ${clearAfter} after checking. Remaining time is an estimate and may be unknown.`

export const ObserveAutoClear = Mount.make(
  "ObserveAutoClear",
  {
    args: {
      todos: Schema.Array(Schema.Struct({ id: Schema.String, done: Schema.Boolean })),
      visible: Schema.Boolean
    },
    // Frozen paint has no observation clock or historical deadline. Keep its marker still.
    paint: (node: HTMLElement) => node.setAttribute("data-clear-replay", "true")
  },
  (node: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock
      const observed = new Map<string, { done: boolean; since: number | null }>()
      const animations = new Map<HTMLElement, Animation>()

      const motion = node.ownerDocument.defaultView?.matchMedia?.(
        "(prefers-reduced-motion: reduce)"
      )

      const easing = () => (motion?.matches ? "steps(10, end)" : "linear")

      const changedMotion = () => {
        for (const animation of animations.values()) {
          animation.effect?.updateTiming({ easing: easing() })
        }
      }

      motion?.addEventListener("change", changedMotion)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          motion?.removeEventListener("change", changedMotion)

          for (const animation of animations.values()) {
            animation.cancel()
          }
        })
      )
      yield* Stream.runForEach(changes, ({ todos, visible }) =>
        Effect.sync(() => {
          const now = clock.currentTimeMillisUnsafe()
          const ids = new Set(todos.map((todo) => todo.id))

          for (const id of observed.keys()) {
            if (!ids.has(id)) {
              observed.delete(id)
            }
          }

          for (const todo of todos) {
            const previous = observed.get(todo.id)

            // A first sighting already checked has no known start, never a fresh full window.
            const since = !todo.done
              ? null
              : previous?.done
                ? previous.since
                : previous
                  ? now
                  : null

            observed.set(todo.id, { done: todo.done, since })
          }

          for (const [bar, animation] of animations) {
            if (!visible || !node.contains(bar)) {
              animation.cancel()
              animations.delete(bar)
            }
          }

          if (!visible) {
            return
          }

          for (const bar of node.querySelectorAll<HTMLElement>("[data-clear-id]")) {
            const id = bar.dataset.clearId
            const since = id === undefined ? undefined : observed.get(id)?.since

            if (
              since === null ||
              since === undefined ||
              animations.has(bar) ||
              typeof bar.animate !== "function"
            ) {
              continue
            }

            const animation = bar.animate(
              [{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }],
              {
                duration: windowMillis,
                fill: "both",
                easing: easing()
              }
            )

            // Untick/unmount cancellation rejects the native finished promise by design.
            void animation.finished.catch(() => {})
            // Imperative Web Animations keep their timeline when inspector paint hides the live root.
            animation.currentTime = Math.min(windowMillis, Math.max(0, now - since))
            animations.set(bar, animation)
            bar.dataset.clearState = "observed"
          }
        })
      )

      return Component.noop
    })
)
