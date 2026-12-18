import { HowItWorks } from "./learning/view.ts"
import { chaosLesson } from "./learning/labs.ts"
import { destinationTitle } from "./navigation.ts"
import { AppNavigation } from "./app-navigation.ts"
// Directly composed children stay reconstructible without rebuilding a live world.
import { Effect, Schema, Stream, SubscriptionRef } from "effect"
import { Command, Component, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Field, Input, Switch } from "effect/ui/kit"
import { sam } from "@todos/domain/people.ts"
import { AppRoute } from "./logic.ts"
import { Chaos, ChaosWorldLayer } from "./chaos-world.ts"
import type { Rule } from "./chaos-plan.ts"
import { Fault, Millis, Plan, Recording, parseRecording, scenarios } from "./chaos-plan.ts"
import { WebTodos } from "./web.ts"

const Trace = Schema.Struct({
  id: Schema.Int,
  side: Schema.Literals(["client", "backend", "control"]),
  text: Schema.String
})

const State = Schema.Struct({
  plan: Plan,
  offline: Schema.Boolean,
  paused: Schema.Boolean,
  pending: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      target: Schema.String,
      stage: Schema.Literals(["request", "reply"]),
      commandId: Schema.String
    })
  ),
  trace: Schema.Array(Trace),
  evidence: Schema.NullOr(
    Schema.Struct({
      todos: Schema.Array(
        Schema.Struct({ id: Schema.String, title: Schema.String, done: Schema.Boolean })
      ),
      history: Schema.Array(
        Schema.Struct({ todoId: Schema.String, change: Schema.String, title: Schema.String })
      ),
      events: Schema.Int,
      work: Schema.Struct({
        todos: Schema.Array(
          Schema.Struct({ id: Schema.String, title: Schema.String, done: Schema.Boolean })
        ),
        history: Schema.Array(
          Schema.Struct({ todoId: Schema.String, change: Schema.String, title: Schema.String })
        )
      })
    })
  ),
  inspectedAtCommit: Schema.NullOr(Schema.Int),
  observedCommit: Schema.Int,
  recordingFull: Schema.Boolean,
  replaying: Schema.Boolean,
  intermittent: Schema.Boolean
})

const Control = Schema.TaggedUnion({
  Arm: { plan: Plan },
  Network: { offline: Schema.Boolean },
  Pause: { paused: Schema.Boolean },
  Settle: { id: Schema.String, deliver: Schema.Boolean },
  Inspect: {},
  Export: {},
  Sample: { seed: Schema.Int },
  Intermittent: {}
})

class ChangeChaos extends Command.Service<ChangeChaos>()("ChangeChaos", {
  args: { action: Control },
  success: Schema.String,
  mode: "queue"
}) {
  static readonly layer = this.toLayer(
    Effect.map(Chaos, (world) => ({ action }) => {
      switch (action._tag) {
        case "Arm":
          return world.plan(action.plan).pipe(Effect.as(""))
        case "Network":
          return world.network(action.offline).pipe(Effect.as(""))
        case "Pause":
          return world.pause(action.paused).pipe(Effect.as(""))
        case "Settle":
          return world.settle(action.id, action.deliver).pipe(Effect.as(""))
        case "Inspect":
          return world.inspect.pipe(Effect.as(""))
        case "Export":
          return world.export
        case "Intermittent":
          return world.intermittent.pipe(Effect.as(""))
        case "Sample":
          return world.sample(action.seed).pipe(Effect.as(""))
      }
    })
  )
}

class ReadRecording extends Command.Service<ReadRecording>()("ReadRecording", {
  args: { text: Schema.String },
  success: Recording,
  error: Schema.String
}) {
  static readonly layer = this.toLayer(({ text }) =>
    parseRecording(text).pipe(Effect.mapError((error) => error.message))
  )
}

const ReplayEvent = UiSchema.TaggedEnum({ Replay: { recording: Recording } })

const PanelMessage = UiSchema.TaggedEnum({
  Observed: { state: State },
  Control: { action: Control },
  ChangedLatency: { value: Schema.String },
  ChangedSeed: { value: Schema.String },
  ChangedText: { value: Schema.String },
  Result: { text: Schema.String },
  Read: {},
  Invalid: { text: Schema.String },
  Replay: { recording: Recording },
  Scenario: {
    name: Schema.Literals([
      "retry across lists",
      "lost reply",
      "lost request",
      "reversed replies",
      "optimistic rollback",
      "duplicate delivery"
    ])
  }
})

const observe = Subscription.make(
  "chaos-status",
  Stream.unwrap(
    Effect.map(Chaos, (world) =>
      SubscriptionRef.changes(world.state).pipe(
        Stream.map((state) => PanelMessage.Observed({ state }))
      )
    )
  )
)

const change = (action: typeof Control.Type) =>
  ChangeChaos.make({ action }).pipe(Command.map((text) => PanelMessage.Result({ text })))

const ChaosPanel = Html.component({
  name: "ChaosPanel",
  restore: false,
  model: Schema.Struct({
    state: Schema.NullOr(State),
    latency: Schema.String,
    seed: Schema.String,
    text: Schema.String,
    notice: Schema.String
  }),
  message: PanelMessage,
  events: ReplayEvent,
  slots: ["todos"]
})
  .make({
    init: () => ({ state: null, latency: "0", seed: "17", text: "", notice: "" }),
    subscriptions: () => [observe],
    update: {
      Observed: ($, { state }) =>
        $.evolve({
          state,
          latency:
            $.model.state?.plan.latency !== state.plan.latency
              ? String(state.plan.latency)
              : $.model.latency
        }),
      Control: ($, { action }) => $.run(change(action)),
      ChangedLatency: ($, { value }) => {
        const parsed = Schema.decodeUnknownOption(Millis)(
          value.trim() === "" ? Number.NaN : Number(value)
        )

        return parsed._tag === "None"
          ? $.evolve({ latency: value, notice: "Latency must be 0–2000 ms" })
          : $.evolve({ latency: value, notice: "" }).run(
              change({
                _tag: "Arm",
                plan: { latency: parsed.value, rules: $.model.state?.plan.rules ?? [] }
              })
            )
      },
      ChangedSeed: ($, { value }) => $.evolve({ seed: value }),
      ChangedText: ($, { value }) => $.evolve({ text: value.slice(0, 65_536) }),
      Result: ($, { text }) =>
        text === ""
          ? $.model
          : $.evolve({ text, notice: "Recording ready to copy. Replay resets this sandbox" }),
      Read: ($) =>
        $.run(
          ReadRecording.make({ text: $.model.text }).pipe(
            Command.match({
              onSuccess: (recording) => PanelMessage.Replay({ recording }),
              onFailure: (text) => PanelMessage.Invalid({ text })
            })
          )
        ),
      Invalid: ($, { text }) => $.evolve({ notice: text }),
      Replay: ($, event) => $.emit(event),
      Scenario: ($, { name }) =>
        $.evolve({ latency: String(scenarios[name].plan.latency) }).run(
          change({ _tag: "Arm", plan: scenarios[name].plan })
        )
    },
    view: (h, model) => {
      const state = model.state
      const control = (action: typeof Control.Type) => PanelMessage.Control({ action })
      const seed = Number(model.seed)
      const armed = state?.plan.rules.map((r) => r.target + " " + r.fault).join(" → ") || "none"
      const pending = state?.pending ?? []

      return h.div.class("chaos-workspace").children(
        h.div
          .class("chaos-first-step")
          .children(
            h.p.class("lab-eyebrow").children("Try the current plan"),
            h.p
              .class("lab-guidance")
              .children(
                state === null
                  ? "Starting the isolated world…"
                  : state.offline
                    ? "This sandbox is offline. Restore its network below to continue."
                    : state?.paused
                      ? "List delivery is paused. Restore delivery below when you want to see new list updates."
                      : pending.length > 0
                        ? "A delivery is held. Release or drop it beside the backend evidence."
                        : state?.plan.rules[0]?.target === "MarkTodo"
                          ? "Check or uncheck a todo. If the list is empty, add one first."
                          : state?.plan.rules.length
                            ? "Add a title below. If its reply is missing, inspect saved state, then retry that same Add."
                            : "New changes use normal delivery. Retry an unanswered Add, or choose another scenario below."
              ),
            h.p
              .class("lab-muted")
              .children(
                "The todo UI shows what the client knows. Inspect saved state when you want separate backend evidence."
              )
          ),
        h.div.class("lab-split").children(
          h.slots.todos,
          h.aside
            .class("lab-card chaos-observation")
            .attr("aria-label", "Sandbox controls")
            .children(
              h.h2("What did the backend save?"),
              h.button
                .attr("aria-label", "Inspect saved state")
                .on("click", control({ _tag: "Inspect" }))
                .children("Inspect saved state"),
              state?.evidence
                ? h.div.attr("aria-label", "Backend evidence").children(
                    h.p
                      .class("lab-guidance")
                      .children(
                        state.evidence.events +
                          (state.evidence.events === 1 ? " committed event" : " committed events") +
                          " · " +
                          (state.evidence.todos.length + state.evidence.work.todos.length) +
                          (state.evidence.todos.length + state.evidence.work.todos.length === 1
                            ? " saved todo"
                            : " saved todos")
                      ),
                    h.p
                      .class("list-evidence")
                      .children(
                        "Home: " +
                          state.evidence.todos.length +
                          (state.evidence.todos.length === 1 ? " todo" : " todos") +
                          " · Work: " +
                          state.evidence.work.todos.length +
                          (state.evidence.work.todos.length === 1 ? " todo" : " todos")
                      ),
                    h.p
                      .class("lab-muted")
                      .attr("role", "status")
                      .children(
                        state.observedCommit > state.inspectedAtCommit!
                          ? "Newer commits observed. Inspect again for current evidence."
                          : "No newer commits observed since inspection began."
                      ),
                    h.ul
                      .class("chaos-saved")
                      .children(
                        [
                          ...state.evidence.todos.map((todo) => ({ ...todo, list: "Home" })),
                          ...state.evidence.work.todos.map((todo) => ({ ...todo, list: "Work" }))
                        ].map((todo) =>
                          h.li
                            .key(todo.list + todo.id)
                            .children(
                              h.span(todo.title),
                              h.small(todo.list + " · " + (todo.done ? "checked" : "not checked"))
                            )
                        )
                      ),
                    h.details
                      .class("lab-details")
                      .children(
                        h.summary("Raw backend evidence"),
                        h.pre(JSON.stringify(state.evidence, null, 2))
                      )
                  )
                : h.p
                    .class("lab-muted")
                    .children(
                      "Not inspected yet. This button reads the isolated backend only when you ask."
                    ),
              h.div
                .class("chaos-held")
                .children(
                  h.h3("Held deliveries"),
                  pending.length === 0 &&
                    h.p
                      .class("lab-muted")
                      .children(
                        "Nothing is held. Other scenarios can pause individual requests or replies here."
                      ),
                  h.ul
                    .attr("aria-label", "Held deliveries")
                    .children(
                      pending.map((item) =>
                        h.li
                          .key(item.id)
                          .children(
                            h.div(
                              h.strong(item.target === "AddTodo" ? "Add todo" : "Change check"),
                              h.small(item.id + " · " + item.stage)
                            ),
                            h.div
                              .class("chaos-controls")
                              .children(
                                h.button
                                  .on(
                                    "click",
                                    control({ _tag: "Settle", id: item.id, deliver: true })
                                  )
                                  .children("release " + item.id),
                                h.button
                                  .on(
                                    "click",
                                    control({ _tag: "Settle", id: item.id, deliver: false })
                                  )
                                  .children("drop " + item.id)
                              ),
                            h.details
                              .class("chaos-identity")
                              .children(h.summary("Command identity"), h.code(item.commandId))
                          )
                      )
                    )
                )
            )
        ),
        h.details.class("lab-details").children(
          h.summary("Try another delivery scenario"),

          h.p
            .class("lab-muted")
            .children(
              "Arming a scenario changes future calls. It does not clear existing todos or pending Adds. Reset for a fresh world."
            ),
          h.ul
            .class("chaos-scenarios")
            .children(
              Object.entries(scenarios).map(([name, scenario]) =>
                h.li
                  .key(name)
                  .children(
                    h.button
                      .on("click", PanelMessage.Scenario({ name: name as keyof typeof scenarios }))
                      .children(name),
                    h.p(scenario.help)
                  )
              )
            )
        ),
        h.details.class("lab-details").children(
          h.summary("Network and one-shot faults"),
          h.p("One-shot rules are claimed atomically, in order, by the next matching command."),
          state !== null &&
            h.div.class("chaos-controls").children(
              Switch(h, {
                props: { checked: state.offline },
                onToggle: ({ checked }) => control({ _tag: "Network", offline: checked }),
                view: (parts) =>
                  h.label(parts.root(h.button).children(state.offline ? "●" : "○"), "offline")
              }),
              Switch(h, {
                props: { checked: state.paused },
                onToggle: ({ checked }) => control({ _tag: "Pause", paused: checked }),
                view: (parts) =>
                  h.label(
                    parts.root(h.button).children(state.paused ? "●" : "○"),
                    "pause list delivery"
                  )
              }),
              Field(h, {
                key: "latency",
                view: (field) =>
                  field.root(h.div).children(
                    field.label(h.label).children("Steady latency ms"),
                    Input(h, {
                      element: field
                        .control(h.input)
                        .attrs({ type: "number", min: "0", max: "2000", step: "100" }),
                      props: { value: model.latency },
                      onUpdate: ({ value }) => PanelMessage.ChangedLatency({ value })
                    })
                  )
              }),
              h.button
                .attr("disabled", state.intermittent ? "" : undefined)
                .on("click", control({ _tag: "Intermittent" }))
                .children("3 jittered outages")
            ),
          state !== null &&
            (["AddTodo", "MarkTodo"] as const).map((target) =>
              h.details.class("lab-details chaos-faults").children(
                h.summary(
                  target === "AddTodo"
                    ? "Arm a fault for the next Add"
                    : "Arm a fault for the next check or uncheck"
                ),
                h.div.class("chaos-fault-list").children(
                  [...Fault.literals, ...(target === "MarkTodo" ? ["refuse" as const] : [])].map(
                    (fault) =>
                      h.button
                        .attr(
                          "aria-label",
                          target + " " + (fault === "refuse" ? "simulated refusal" : fault)
                        )
                        .on(
                          "click",
                          control({
                            _tag: "Arm",
                            plan: {
                              latency: state.plan.latency,
                              rules: [...state.plan.rules, { target, fault } as Rule].slice(-16)
                            }
                          })
                        )
                        .children(fault === "refuse" ? "simulated refusal" : fault)
                  )
                )
              )
            ),
          h.p.class("chaos-armed").children("Armed: " + armed),
          state !== null &&
            h.button
              .on(
                "click",
                control({ _tag: "Arm", plan: { latency: state.plan.latency, rules: [] } })
              )
              .children("clear armed rules")
        ),
        h.details.class("lab-details").children(
          h.summary("Boundary trace"),
          h.p
            .class("lab-muted")
            .children(
              "Client observations, actual backend replies and control actions stay separate in this bounded log."
            ),
          h.ol
            .class("chaos-trace")
            .attr("aria-label", "Boundary trace")
            .children(
              state?.trace.map((row) =>
                h.li.key(String(row.id)).children(h.small(String(row.side)), h.code(row.text))
              )
            )
        ),
        h.details.class("lab-details").children(
          h.summary("Seed, recording and replay"),
          h.div.class("chaos-controls").children(
            Field(h, {
              key: "seed",
              view: (field) =>
                field.root(h.div).children(
                  field.label(h.label).children("Scenario seed"),
                  Input(h, {
                    element: field.control(h.input).attr("type", "number"),
                    props: { value: model.seed },
                    onUpdate: ({ value }) => PanelMessage.ChangedSeed({ value })
                  })
                )
            }),
            h.button
              .attr("disabled", !Number.isSafeInteger(seed) ? "" : undefined)
              .on("click", control({ _tag: "Sample", seed: Number.isSafeInteger(seed) ? seed : 0 }))
              .children("sample Add plan"),
            h.button.on("click", control({ _tag: "Export" })).children("export recording")
          ),
          h.label.attr("for", h.id("recording")).children("Copy or paste recording JSON"),
          h.textarea
            .attrs({ id: h.id("recording"), rows: "5", maxlength: "65536" })
            .value(model.text)
            .on("input", ({ value }) => PanelMessage.ChangedText({ value })),
          h.button.on("click", PanelMessage.Read()).children("reset and replay recording"),
          h.p
            .attr("role", "status")
            .children(
              model.notice ||
                (state?.recordingFull
                  ? "Recording limit reached. Export contains a bounded prefix."
                  : state?.replaying
                    ? "replaying boundary actions…"
                    : "")
            ),
          h.p
            .class("lab-muted")
            .children(
              "Recording captures Add and Mark only. Move, remove and handoff commands obey offline mode but are not recorded. List selection and UI gestures are not replayed. It reproduces identities, choices, order and recorded waits. Drafts and toast timelines belong to the inspector. Reset before a new experiment."
            )
        )
      )
    }
  })
  .pipe(Component.provide([ChangeChaos.layer, ReadRecording.layer]))

class ReplayWorld extends Command.Service<ReplayWorld>()("ReplayWorld", {
  args: { recording: Recording },
  success: Schema.Void
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Chaos,
      (world) =>
        ({ recording }) =>
          world.replay(recording)
    )
  )
}

const WorldMessage = UiSchema.TaggedEnum({ Replay: { recording: Recording }, FinishedReplay: {} })

const WorldNoDeps = Html.component({
  name: "ChaosWorld",
  props: Schema.Struct({ generation: Schema.Int, replay: Schema.NullOr(Recording) }),
  model: Schema.Boolean,
  message: WorldMessage,
  events: ReplayEvent
})
  .make({
    init: ($) =>
      $.props.replay === null
        ? false
        : $.set(true).run(
            ReplayWorld.make({ recording: $.props.replay }).pipe(
              Command.map(() => WorldMessage.FinishedReplay())
            )
          ),
    update: {
      Replay: ($, event) => $.emit(event),
      FinishedReplay: ($) => $.set(false)
    },
    view: (h, replaying) =>
      h.div.attr("inert", replaying ? "" : undefined).children(
        ChaosPanel(h, {
          onEmit: (event) => event,
          slots: {
            todos: h.section
              .class("lab-card lab-todos")
              .attr("aria-label", "Sandbox todo app")
              .children(
                h.h2("Your sandbox todos"),
                WebTodos(h, {
                  props: {
                    route: AppRoute.Todos({}),
                    me: sam,
                    windowTitle: destinationTitle("chaos")
                  }
                })
              )
          }
        })
      )
  })
  .pipe(Component.provide(ReplayWorld.layer))

const World = Component.provide(WorldNoDeps, {
  key: (props) => props.generation,
  layer: () => ChaosWorldLayer
})

export const ChaosMessage = UiSchema.TaggedEnum({ Reset: {}, Replay: { recording: Recording } })

export const ChaosApplication = Html.component({
  name: "ChaosApplication",
  props: Schema.Struct({}),
  model: Schema.Struct({ generation: Schema.Int, replay: Schema.NullOr(Recording) }),
  message: ChaosMessage
}).make({
  init: () => ({ generation: 0, replay: null }),
  update: {
    Reset: ($) => $.evolve({ generation: $.model.generation + 1, replay: null }),
    Replay: ($, { recording }) =>
      $.evolve({ generation: $.model.generation + 1, replay: recording })
  },
  view: (h, model) =>
    h.main
      .class("lab-page lab-chaos")
      .children(
        AppNavigation(h, { props: { page: "chaos" } }),
        h.header
          .class("lab-intro")
          .children(
            h.div
              .class("lab-title-row")
              .children(
                h.h1("Chaos"),
                h.button
                  .class("lab-reset")
                  .attr("aria-label", "Reset sandbox")
                  .on("click", ChaosMessage.Reset())
                  .children("Reset")
              ),
            h.p.class("lab-lead").children("What if an Add is saved, but its reply never arrives?"),
            h.p
              .class("lab-note")
              .children(
                "The real Todos UI in disposable memory. No live endpoint. Reset or reload discards this world."
              )
          ),
        World(h, { key: String(model.generation), props: model, onEmit: (event) => event }),
        HowItWorks(h, { props: chaosLesson })
      )
})
