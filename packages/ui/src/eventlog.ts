import { HowItWorks } from "./learning/view.ts"
import { eventlogLesson } from "./learning/labs.ts"
import { AppNavigation } from "./app-navigation.ts"
import { Effect, Schema, SubscriptionRef } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Checkbox, Field, Input } from "effect/ui/kit"
import { Title, TitleFromInput } from "@todos/domain/Title.ts"
import {
  Device,
  Draft,
  EntryCollision,
  Exchange,
  initialDraft,
  editLimit,
  ReplicaLab,
  ReplicaLabLive,
  ReplicaState
} from "./eventlog-lab.ts"
import { seededTask, conflictTitles, describeExchange, sameTask } from "./eventlog-outcome.ts"

const act = (action: typeof Action.Type) => Message.Act({ action })

const Action = Schema.TaggedUnion({
  Read: {},
  Title: { device: Device, title: TitleFromInput },
  Done: { device: Device, done: Schema.Boolean },
  Example: {},
  Conflict: { base: Title },
  Sync: { first: Device }
})

const Reply = Schema.Struct({ state: ReplicaState, exchange: Schema.NullOr(Exchange) })

class EditReplica extends Command.Service<EditReplica>()("EditReplica", {
  args: { action: Action },
  success: Reply,
  error: EntryCollision,
  mode: "queue"
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      ReplicaLab,
      (lab) =>
        ({ action }) =>
          Effect.gen(function* () {
            let exchange: typeof Exchange.Type | null = null

            switch (action._tag) {
              case "Read":
                break
              case "Title":
                yield* lab.edit(action.device, { title: action.title })
                break
              case "Done":
                yield* lab.edit(action.device, { done: action.done })
                break
              case "Example":
                if ((yield* SubscriptionRef.get(lab.state)).edits + 2 > editLimit) {
                  break
                }

                yield* lab.edit("A", { title: Title.make("Oat milk") })
                yield* lab.edit("B", { done: true })
                break
              case "Conflict": {
                if ((yield* SubscriptionRef.get(lab.state)).edits + 2 > editLimit) {
                  break
                }

                const [a, b] = conflictTitles(action.base)
                yield* lab.edit("A", { title: Title.make(a) })
                yield* lab.edit("B", { title: Title.make(b) })
                break
              }

              case "Sync":
                exchange = yield* lab.sync(action.first)
                break
            }

            return { state: yield* SubscriptionRef.get(lab.state), exchange }
          })
    )
  )
}

const Submitted = Schema.NullOr(Schema.Struct({ device: Device, text: Schema.String }))

const Message = UiSchema.TaggedEnum({
  Title: { device: Device, value: Schema.String },
  Save: { device: Device },
  Discard: { device: Device },
  Act: { action: Action },
  Order: { first: Device },
  Finished: { reply: Reply, submitted: Submitted, base: Draft },
  Failed: { text: Schema.String }
})

const Model = Schema.Struct({
  state: Schema.NullOr(ReplicaState),
  draftA: Schema.NullOr(Schema.String),
  draftB: Schema.NullOr(Schema.String),
  shared: Draft,
  comparison: Schema.NullOr(Schema.Struct({ exchange: Exchange, base: Draft })),
  busy: Schema.Boolean,
  repeated: Schema.Boolean,
  first: Device,
  notice: Schema.String
})

const draftKey = (device: Device) => (device === "A" ? "draftA" : "draftB")

const send = (
  action: typeof Action.Type,
  base: typeof Draft.Type,
  submitted: typeof Submitted.Type = null
) =>
  EditReplica.make({ action }).pipe(
    Command.match({
      onSuccess: (reply) => Message.Finished({ reply, submitted, base }),
      onFailure: (error) =>
        Message.Failed({
          text: "That exchange was refused because an entry ID had different content: " + error.id
        })
    })
  )

const names = { A: "laptop", B: "phone" } as const

// Devices only change through these explicit commands. Replies contain actual
// projection snapshots, so no always-on subscription or second live store is needed.
const Panel = Html.component({
  name: "ReplicaPanel",
  props: Schema.Struct({ generation: Schema.Int }),
  model: Model,
  message: Message
})
  .make({
    init: ($) =>
      $.set({
        state: null,
        draftA: null,
        draftB: null,
        shared: initialDraft,
        comparison: null,
        busy: true,
        repeated: false,
        first: "A",
        notice: ""
      }).run(send({ _tag: "Read" }, initialDraft)),
    update: {
      Title: ($, { device, value }) =>
        ($.model.state?.edits ?? 0) >= editLimit
          ? $.model
          : $.evolve({
              [draftKey(device)]: value === $.model.state?.[device].fields?.title ? null : value,
              comparison: null,
              repeated: false
            }),
      Save: ($, { device }) => {
        const text = $.model[draftKey(device)]

        if (text === null || $.model.busy || ($.model.state?.edits ?? 0) >= editLimit) {
          return $.model
        }

        const title = Schema.decodeOption(TitleFromInput)(text)

        if (title._tag === "None") {
          return $.evolve({ notice: "Use a title with 1–80 characters." })
        }

        return $.evolve({ busy: true, comparison: null, notice: "" }).run(
          send({ _tag: "Title", device, title: title.value }, $.model.shared, { device, text })
        )
      },
      Discard: ($, { device }) => $.evolve({ [draftKey(device)]: null, notice: "" }),
      Order: ($, { first }) => $.evolve({ first }),
      Act: ($, { action }) => {
        if ($.model.busy) {
          return $.model
        }

        if (
          (action._tag === "Sync" || action._tag === "Example" || action._tag === "Conflict") &&
          ($.model.draftA !== null || $.model.draftB !== null)
        ) {
          return $.model
        }

        if (
          (action._tag === "Example" || action._tag === "Conflict") &&
          ($.model.state?.edits ?? 0) + 2 > editLimit
        ) {
          return $.model
        }

        return $.evolve({
          busy: true,
          comparison: action._tag === "Sync" ? $.model.comparison : null,
          repeated: false,
          notice: ""
        }).run(send(action, $.model.shared))
      },
      Finished: ($, { reply, submitted, base }) => {
        const drafts = { draftA: $.model.draftA, draftB: $.model.draftB }

        if (submitted && drafts[draftKey(submitted.device)] === submitted.text) {
          drafts[draftKey(submitted.device)] = null
        }

        const clean = drafts.draftA === null && drafts.draftB === null
        const merged = reply.exchange?.after.A.fields
        const previous = $.model.comparison

        const repeated =
          reply.exchange?.added === 0 &&
          previous !== null &&
          sameTask(previous.exchange.after.A.fields, reply.exchange.after.A.fields) &&
          sameTask(previous.exchange.after.B.fields, reply.exchange.after.B.fields) &&
          sameTask(previous.exchange.after.A.whole, reply.exchange.after.A.whole) &&
          sameTask(previous.exchange.after.B.whole, reply.exchange.after.B.whole)

        return $.evolve({
          ...drafts,
          state: reply.state,
          busy: false,
          shared:
            merged && sameTask(merged, reply.exchange.after.B.fields) ? merged : $.model.shared,
          repeated: repeated && clean,
          comparison:
            reply.exchange && clean
              ? repeated
                ? previous
                : { exchange: reply.exchange, base }
              : null
        })
      },
      Failed: ($, { text }) => $.evolve({ busy: false, notice: text })
    },
    view: (h, model) => {
      const { state, comparison, busy, shared } = model

      if (state === null) {
        return h.p.attr("role", "status").children("Preparing two private devices…")
      }

      const dirty = model.draftA !== null || model.draftB !== null
      const full = state.edits >= editLimit
      const pairFits = state.edits + 2 <= editLimit

      const task = (row: typeof Draft.Type, label: string) =>
        h.div
          .class("ev-task")
          .attr("aria-label", label)
          .children(
            h.span
              .class("ev-task-mark")
              .attrs({ "aria-hidden": "true", "data-done": row.done ? "true" : "false" })
              .children(row.done ? "✓" : ""),
            h.span.attrs({ "data-done": row.done ? "true" : "false" }).children(row.title),
            h.span.class("visually-hidden").children(row.done ? ", completed" : ", not completed")
          )

      const result = comparison && describeExchange(comparison.exchange, comparison.base)

      const changes = Device.literals.flatMap((device) => {
        const row = seededTask(state[device].fields)

        return [
          row.title !== shared.title
            ? "The " + names[device] + " renamed it to “" + row.title + "”."
            : "",
          row.done !== shared.done
            ? "The " + names[device] + (row.done ? " marked it done." : " marked it incomplete.")
            : ""
        ].filter(Boolean)
      })

      const comparisonView =
        comparison &&
        result &&
        h.section
          .class("ev-comparison")
          .attr("aria-label", "Sync result")
          .children(
            h.h2("Two rules, one set of edits"),
            h.div
              .class("ev-results")
              .children(
                h.div
                  .class("ev-result")
                  .children(
                    h.h3("Replace the whole task"),
                    task(seededTask(comparison.exchange.after.A.whole), "Whole task result"),
                    h.p(result.whole)
                  ),
                h.div
                  .class("ev-result ev-result-fields")
                  .children(
                    h.h3("Merge each field"),
                    task(seededTask(comparison.exchange.after.A.fields), "Field merge result"),
                    h.p(result.fields)
                  )
              ),
            h.details(
              h.summary("What was on each device before Sync?"),
              h.p("Laptop"),
              task(seededTask(comparison.exchange.before.A.fields), "Laptop before Sync"),
              h.p("Phone"),
              task(seededTask(comparison.exchange.before.B.fields), "Phone before Sync")
            )
          )

      return h.div(
        h.div
          .class("ev-start")
          .children(
            h.span("One shared task"),
            task(shared, "Last shared task"),
            h.small(
              comparison &&
                sameTask(comparison.exchange.after.A.fields, comparison.exchange.after.B.fields)
                ? "Both devices now show the field merge."
                : state.exchanges === 0
                  ? "Each device starts with this task."
                  : "Editors show each device’s saved fields."
            )
          ),
        h.div.class("ev-action").children(
          h.div(
            h.p
              .class("ev-step")
              .children(
                comparison && result
                  ? "3 · " + result.heading
                  : state.edits === 0
                    ? "1 · Make two different edits"
                    : "2 · Bring the devices together"
              ),
            h.p(
              dirty
                ? "Save or discard unsaved titles before syncing. Typing alone does not change the task."
                : comparison && result
                  ? model.repeated
                    ? "No new entries this time. Your previous result is kept below."
                    : result.note
                  : state.edits === 0
                    ? "Try the example, or rename on the laptop and complete the task on the phone."
                    : changes.length > 0
                      ? changes.join(" ")
                      : "There are no saved differences to exchange. Sync will use the saved tasks."
            )
          ),
          h.button
            .class(comparison ? "ev-sync-again" : "ev-primary")
            .attr("disabled", busy || dirty ? "" : undefined)
            .on(
              "click",
              act(
                state.edits === 0 && comparison === null
                  ? { _tag: "Example" }
                  : { _tag: "Sync", first: model.first }
              )
            )
            .children(
              busy
                ? "Working…"
                : state.edits === 0 && comparison === null
                  ? "Try example edits"
                  : comparison
                    ? "Sync again"
                    : "Sync devices"
            )
        ),
        model.notice !== "" && h.p.attr("role", "alert").children(model.notice),
        full &&
          h.p
            .attr("role", "status")
            .children(`This world has reached ${editLimit} edits. Reset to explore more.`),
        comparisonView,
        h.div.class("ev-devices").children(
          Device.literals.map((device) => {
            const row = seededTask(state[device].fields),
              text = model[draftKey(device)] ?? row.title

            const invalid = Schema.decodeOption(TitleFromInput)(text)._tag === "None"
            const unsaved = model[draftKey(device)] !== null

            const changedTitle = row.title !== shared.title,
              changedDone = row.done !== shared.done

            return h.section
              .key(device)
              .class("ev-device ev-device-" + device)
              .attr("aria-label", "Device " + device)
              .children(
                h.header
                  .class("ev-device-heading")
                  .children(
                    h.span.class("ev-icon ev-icon-" + device).attr("aria-hidden", "true"),
                    h.div(h.h2(device === "A" ? "Your laptop" : "Your phone"))
                  ),
                h.label.class("ev-editable-task").children(
                  Checkbox(h, {
                    key: device,
                    props: { checked: row.done, disabled: busy || full },
                    onEmit: ({ checked }) => act({ _tag: "Done", device, done: checked }),
                    view: (parts) =>
                      parts
                        .root(h.button.attr("aria-label", "Complete task on " + names[device]))
                        .children(
                          parts
                            .indicator(h.span.attr("aria-hidden", "true"))
                            .children(parts.checked ? "✓" : "")
                        )
                  }),
                  h.span.attr("data-done", row.done ? "true" : "false").children(row.title)
                ),
                h.div
                  .class("ev-changes")
                  .attr("aria-label", "Saved changes on " + names[device])
                  .children(
                    changedTitle && h.span("Renamed here"),
                    changedDone && h.span(row.done ? "Completed here" : "Marked incomplete here"),
                    !changedTitle && !changedDone && h.span("Matches shared task")
                  ),
                h.form
                  .class("ev-title-form")
                  .on("submit", Message.Save({ device }))
                  .children(
                    Field(h, {
                      key: device,
                      view: (field) =>
                        field.root(h.div).children(
                          field.label(h.label).children("Task title on " + names[device]),
                          Input(h, {
                            element: field.control(h.input).attrs({
                              maxlength: "80",
                              readonly: full ? "" : undefined,
                              "aria-invalid": invalid ? "true" : undefined,
                              "aria-describedby":
                                unsaved || full || invalid ? h.id("draft", device) : undefined
                            }),
                            props: { value: text },
                            onUpdate: ({ value }) => Message.Title({ device, value })
                          })
                        )
                    }),
                    h.button
                      .attrs({
                        type: "submit",
                        disabled:
                          busy ||
                          full ||
                          !unsaved ||
                          Schema.decodeOption(TitleFromInput)(text)._tag === "None"
                            ? ""
                            : undefined
                      })
                      .children("Save title on " + names[device])
                  ),
                (unsaved || full || invalid) &&
                  h.p
                    .class("ev-draft-status")
                    .attr("id", h.id("draft", device))
                    .children(
                      full
                        ? "Edit limit reached. Any unsaved text is kept. Copy it or discard it before Reset."
                        : invalid
                          ? "Enter a title with 1–80 characters before saving."
                          : unsaved
                            ? "Unsaved title. Sync will wait."
                            : "Title saved on this device."
                    ),
                unsaved &&
                  h.button
                    .class("ev-link-button")
                    .on("click", Message.Discard({ device }))
                    .children("Discard edit on " + names[device])
              )
          })
        ),
        h.details.class("ev-details").children(
          h.summary("Explore conflicts and delivery order"),
          h.p(
            "Save different titles on both devices before syncing. The higher entry ID wins the same field. That order is stable for the entries, but is not a guarantee about wall-clock time."
          ),
          h.button
            .attr("disabled", busy || dirty || !pairFits ? "" : undefined)
            .on("click", act({ _tag: "Conflict", base: shared.title }))
            .children("Try a title conflict"),
          !pairFits &&
            h.p("A title conflict needs two edit slots. Reset to try the pair together."),
          h.div
            .class("ev-order")
            .attr("role", "group")
            .attr("aria-label", "Delivery order")
            .children(
              Device.literals.map((first) =>
                h.button
                  .attr("aria-pressed", model.first === first ? "true" : "false")
                  .on("click", Message.Order({ first }))
                  .children(names[first] + " batch first")
              )
            ),
          h.p("Delivery order chooses which batch is imported first, not which edit wins."),
          h.button
            .attr("disabled", busy || dirty ? "" : undefined)
            .on("click", act({ _tag: "Sync", first: model.first }))
            .children("Sync without example edits"),
          h.details(
            h.summary("Actual entry IDs and raw projection state"),
            h.pre(JSON.stringify(state, null, 2))
          ),
          h.p(`${state.edits} of ${editLimit} edits · ${state.exchanges} exchanges`)
        )
      )
    }
  })
  .pipe(Component.provide(EditReplica.layer))

const World = Component.provide(Panel, {
  key: (props) => props.generation,
  layer: () => ReplicaLabLive
})

const AppMessage = UiSchema.TaggedEnum({ Reset: {} })

export const EventLogLab = Html.component({
  name: "EventLogLab",
  model: Schema.Struct({ generation: Schema.Int }),
  message: AppMessage
}).make({
  init: () => ({ generation: 0 }),
  update: ($) => $.evolve({ generation: $.model.generation + 1 }),
  view: (h, model) =>
    h.main
      .class("eventlog-lab")
      .children(
        AppNavigation(h, { props: { page: "eventlog" } }),
        h.header
          .class("ev-topbar")
          .children(
            h.button.class("ev-reset").on("click", AppMessage.Reset()).children("Reset experiment")
          ),
        h.div
          .class("ev-intro")
          .children(
            h.p.class("ev-eyebrow").children("THE OFFLINE DRAFT EXPERIMENT"),
            h.h1("Can both edits survive?"),
            h.p("One task, two devices. Make different edits, then bring them together.")
          ),
        World(h, { key: String(model.generation), props: model }),
        HowItWorks(h, { props: eventlogLesson })
      )
})
