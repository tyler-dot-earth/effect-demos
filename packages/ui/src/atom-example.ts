import { HowItWorks } from "./learning/view.ts"
import { atomsLesson } from "./learning/atoms.ts"
import { destinationTitle } from "./navigation.ts"
import { AppNavigation } from "./app-navigation.ts"
// A deliberately small live Atom example, separate from the replayable lab.
import { Schema, Deferred, Effect, Layer } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { BrowserHost, Html } from "effect/ui/html"
import { sam } from "@todos/domain/people.ts"
import { AppRoute } from "./logic.ts"
import { WebTodos } from "./web.ts"
import { Chaos, ChaosWorldLayer } from "./chaos-world.ts"
import { ChaosAtomsLayer, ChaosReads } from "./chaos-atoms.ts"

const Action = Schema.TaggedUnion({ HoldNext: {}, TraceOnly: {}, Release: { id: Schema.String } })

class DemoControl extends Command.Service<DemoControl>()("AtomDemoControl", {
  args: { action: Action }
}) {
  static readonly layer = this.toLayer(
    Effect.map(Chaos, (world) => ({ action }) => {
      switch (action._tag) {
        case "HoldNext":
          return world.plan({ latency: 0, rules: [{ target: "AddTodo", fault: "hold-request" }] })
        case "TraceOnly":
          return world.tracePlan
        case "Release":
          return world.settle(action.id, true)
      }
    })
  )
}

const Message = UiSchema.TaggedEnum({ Changed: {}, Act: { action: Action } })

const controls = Html.component({
  name: "AtomDemoControls",
  model: Schema.Null,
  message: Message,
  reads: { controls: { provider: ChaosReads.Controls, onChange: () => Message.Changed() } }
})
  .make({
    init: () => null,
    update: ($, msg) =>
      msg._tag === "Act" ? $.run(DemoControl.make({ action: msg.action })) : $.model,
    view: (h) => {
      const rules = h.reads.controls?.plan.rules
      const heldNext = rules?.some((rule) => rule.fault === "hold-request")
      const lostNext = rules?.some((rule) => rule.fault === "drop-reply")

      return h.section
        .class("lab-card atom-start")
        .attr("aria-label", "Plan reader")
        .children(
          h.div(
            h.p.class("lab-eyebrow").children("1 · Plan reader"),
            h.h2("Hold an Add before it runs"),
            h.p
              .class("lab-guidance")
              .children(
                rules === undefined
                  ? "Starting the shared readers…"
                  : heldNext
                    ? "Hold is armed. Add a title below, then watch both readers change."
                    : lostNext
                      ? "By default, the first Add loses its reply. Choose Hold next Add to try this walkthrough instead."
                      : "Future Adds use normal delivery."
              ),
            h.small(
              "Armed: " +
                (rules === undefined
                  ? "starting…"
                  : rules.map((rule) => rule.fault).join(", ") || "none")
            )
          ),
          h.button
            .class("lab-primary")
            .on("click", Message.Act({ action: { _tag: "HoldNext" } }))
            .children("hold next Add")
        )
    }
  })
  .pipe(Component.provide(DemoControl.layer))

const count = Html.component({
  name: "AtomDemoCount",
  model: Schema.Null,
  message: Message,
  reads: { count: { provider: ChaosReads.Count, onChange: () => Message.Changed() } }
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.p
      .attr("aria-label", "Atom held count")
      .children(
        h.reads.count === null
          ? "starting…"
          : String(h.reads.count) + (h.reads.count === 1 ? " held delivery" : " held deliveries")
      )
})

const held = Html.component({
  name: "AtomDemoHeld",
  model: Schema.Null,
  message: Message,
  reads: { pending: { provider: ChaosReads.Pending, onChange: () => Message.Changed() } }
})
  .make({
    init: () => null,
    update: ($, msg) =>
      msg._tag === "Act" ? $.run(DemoControl.make({ action: msg.action })) : $.model,
    view: (h) =>
      h.div
        .class("atom-held")
        .children(
          h.reads.pending &&
            h.reads.pending.length > 0 &&
            h.p.class("lab-guidance").children("Release a held delivery to let it continue."),
          h.reads.pending?.length === 0 &&
            h.p
              .class("lab-muted")
              .children("Nothing is held. The list and count read the same underlying state."),
          h.ul
            .attr("aria-label", "Atom held deliveries")
            .children(
              h.reads.pending?.map((pending) =>
                h.li
                  .key(pending.id)
                  .children(
                    h.div(
                      h.strong(
                        pending.stage === "request"
                          ? "Add waiting to run"
                          : "Add waiting for its reply"
                      ),
                      h.small(pending.id)
                    ),
                    h.button
                      .on("click", Message.Act({ action: { _tag: "Release", id: pending.id } }))
                      .children("release " + pending.id)
                  )
              )
            )
        )
  })
  .pipe(Component.provide(DemoControl.layer))

const Filter = Schema.Literals(["all", "client", "backend", "control"])
const TraceMessage = UiSchema.TaggedEnum({ Changed: {}, Log: {}, Filter: { value: Filter } })

const trace = Html.component({
  name: "AtomDemoTrace",
  model: Schema.Struct({ filter: Filter }),
  message: TraceMessage,
  reads: { trace: { provider: ChaosReads.Trace, onChange: () => TraceMessage.Changed() } }
})
  .make({
    init: () => ({ filter: "all" }),
    update: ($, msg) =>
      msg._tag === "Filter"
        ? $.evolve({ filter: msg.value })
        : msg._tag === "Log"
          ? $.run(DemoControl.make({ action: { _tag: "TraceOnly" } }))
          : $.model,
    view: (h, model) =>
      h.div.class("atom-trace-reader").children(
        h.p("Filter the trace below. This does not change the sandbox."),
        h.button.on("click", TraceMessage.Log()).children("log current plan (trace only)"),
        h.div.class("chaos-controls").children(
          Filter.literals.map((value) =>
            h.button
              .attr("aria-pressed", model.filter === value ? "true" : "false")
              .on("click", TraceMessage.Filter({ value }))
              .children("trace " + value)
          )
        ),
        h.ol
          .class("chaos-trace")
          .attr("aria-label", "Atom boundary trace")
          .children(
            h.reads.trace
              ?.filter((row) => model.filter === "all" || row.side === model.filter)
              .map((row) => h.li.key(String(row.id)).children(h.small(row.side), h.code(row.text)))
          )
      )
  })
  .pipe(Component.provide(DemoControl.layer))

// These exported readers are also exercised directly with real registries in tests.
export const AtomDemoReaders = { controls, count, held, trace }

const Data = Html.component({
  name: "AtomDemoData",
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div.class("atom-workspace").children(
      controls(h, {}),
      h.div.class("lab-split").children(
        h.section
          .class("lab-card lab-todos")
          .attr("aria-label", "Atom demo todo app")
          .children(
            h.p.class("lab-eyebrow").children("2 · The real Todos UI"),
            h.h2("Add a title"),
            WebTodos(h, {
              props: { route: AppRoute.Todos({}), me: sam, windowTitle: destinationTitle("atoms") }
            })
          ),
        h.aside
          .class("lab-card atom-readers")
          .children(
            h.p.class("lab-eyebrow").children("3 · Two independent readers"),
            h.h2("Watch, then release"),
            h.div.class("atom-count").children(h.small("Count reader"), count(h, {})),
            h.div.class("atom-list").children(h.h3("List reader"), held(h, {}))
          )
      ),
      h.details
        .class("lab-details atom-trace")
        .children(h.summary("Trace reader and local filter"), trace(h, {})),
      HowItWorks(h, { props: atomsLesson })
    )
})

class ResetSandbox extends Command.Service<ResetSandbox>()("ResetAtomSandbox", { args: {} }) {}

const AppMessage = UiSchema.TaggedEnum({ Reset: {} })

export const AtomExample = Html.component({
  name: "AtomExample",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: AppMessage
}).make({
  init: () => null,
  update: ($) => $.run(ResetSandbox.make({})),
  view: (h) =>
    h.main
      .class("lab-page lab-atoms")
      .children(
        AppNavigation(h, { props: { page: "atoms" } }),
        h.header
          .class("lab-intro")
          .children(
            h.div
              .class("lab-title-row")
              .children(
                h.h1("Atoms"),
                h.button
                  .class("lab-reset")
                  .attr("aria-label", "Reset Atom sandbox")
                  .on("click", AppMessage.Reset())
                  .children("Reset")
              ),
            h.p.class("lab-lead").children("Can one state update several readers?"),
            h.p
              .class("lab-note")
              .children(
                "A disposable offline world. Hold an Add, watch the count and list, then release it."
              )
          ),
        Data(h, {})
      )
})

// Build services before mounting readers, as in the pinned sharing-atoms guide.
// Reset closes this entire scope, then mounts a fresh world and registry.
export const mountAtomExample = (container: HTMLElement) =>
  Effect.forever(
    Effect.scoped(
      Effect.gen(function* () {
        const reset = yield* Deferred.make<void>()
        yield* BrowserHost.mountEffect(AtomExample, {}, container).pipe(
          Effect.andThen(Deferred.await(reset)),
          Effect.provide(
            Layer.merge(
              ResetSandbox.toLayer(Effect.succeed(() => Deferred.succeed(reset, undefined))),
              ChaosAtomsLayer.pipe(
                Layer.provideMerge(ChaosWorldLayer),
                Layer.provideMerge(AtomRegistry.layer)
              )
            )
          )
        )
      })
    )
  )
