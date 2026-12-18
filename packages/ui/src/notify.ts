import { HowItWorks } from "./learning/view.ts"
import { handoffsLesson } from "./learning/labs.ts"
import { AppNavigation } from "./app-navigation.ts"
// A replayable presentation of a scoped, disposable Workflow companion.
import { Effect, Schema, Stream, SubscriptionRef } from "effect"
import { Command, Component, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Field, Input } from "effect/ui/kit"
import { HandOffId } from "@todos/domain/HandOff.id.ts"
import { TitleFromInput } from "@todos/domain/Title.ts"
import { NotificationLab, NotificationLabLive, NotificationState } from "./notify-lab.ts"

const Action = Schema.TaggedUnion({
  Start: { title: TitleFromInput },
  Resume: { offer: HandOffId },
  Accept: { offer: HandOffId }
})

class Deliver extends Command.Service<Deliver>()("HandoffLab", {
  args: { action: Action },
  mode: "queue"
}) {
  static readonly layer = this.toLayer(
    Effect.map(NotificationLab, (lab) => ({ action }) => {
      switch (action._tag) {
        case "Start":
          return lab.start(action.title)
        case "Resume":
          return lab.resume(action.offer)
        case "Accept":
          return lab.accept(action.offer)
      }
    })
  )
}

const Message = UiSchema.TaggedEnum({
  Observed: { state: NotificationState },
  Title: { value: Schema.String },
  Act: { action: Action }
})

const observe = Subscription.make(
  "handoff inbox",
  Stream.unwrap(
    Effect.map(NotificationLab, (lab) =>
      SubscriptionRef.changes(lab.state).pipe(Stream.map((state) => Message.Observed({ state })))
    )
  )
)

const Panel = Html.component({
  name: "HandoffLabPanel",
  props: Schema.Struct({ generation: Schema.Int }),
  model: Schema.Struct({ title: Schema.String, state: NotificationState }),
  message: Message
})
  .make({
    init: () => ({ title: "buy milk", state: { offers: [], naive: [], keyed: [] } }),
    subscriptions: () => [observe],
    update: {
      Observed: ($, { state }) => $.evolve({ state }),
      Title: ($, { value }) => $.evolve({ title: value }),
      Act: ($, { action }) => $.run(Deliver.make({ action }))
    },
    view: (h, { title, state }) => {
      const parsed = Schema.decodeOption(TitleFromInput)(title)

      const inbox = (kind: "naive" | "keyed") => {
        const deliveries = state[kind]

        return h.section
          .class("lab-card inbox inbox-" + kind)
          .attr("aria-label", kind === "naive" ? "Alex’s naive inbox" : "Alex’s keyed inbox")
          .children(
            h.h2((kind === "naive" ? "Naive inbox: " : "Keyed inbox: ") + deliveries.length),
            h.p
              .class("lab-muted")
              .children(kind === "naive" ? "Keeps every send" : "Keeps one copy per delivery key"),
            deliveries.length === 0
              ? h.p.class("inbox-empty").children("Nothing received yet")
              : h.ul.children(
                  deliveries.map((delivery, i) =>
                    h.li
                      .key(String(i))
                      .children(
                        h.span(delivery.title),
                        h.small(
                          "Offer " +
                            (state.offers.findIndex((offer) => offer.offer === delivery.offer) + 1)
                        )
                      )
                  )
                )
          )
      }

      const offerView = (row: (typeof state.offers)[number], index: number) => {
        const naive = state.naive.filter((delivery) => delivery.offer === row.offer).length
        const keyed = state.keyed.filter((delivery) => delivery.offer === row.offer).length
        const replayed = row.passes > row.deliveries

        const explanation =
          row.phase === "starting"
            ? "Delivering this offer to the demo inboxes…"
            : row.phase === "ack lost"
              ? "Both inboxes received this offer, but the acknowledgment was lost. Retry the same send."
              : row.phase === "accepted"
                ? "Alex accepted this offer. Its workflow is complete."
                : replayed
                  ? "Replay reused the recorded notification result. It did not send this notification again."
                  : `The retry sent this offer again with the same key. The naive inbox kept ${naive} copies. The keyed inbox kept ${keyed}.`

        return h.li
          .key(row.offer)
          .class("lab-card handoff-offer")
          .children(
            h.div
              .class("handoff-result")
              .children(
                h.p.class("lab-eyebrow").children("Offer " + (index + 1)),
                h.h2(row.title),
                h.p.class("lab-guidance").attr("role", "status").children(explanation),
                state.offers.length > 1 &&
                  h.p
                    .class("lab-muted")
                    .children(
                      `This offer · ${naive} in the naive inbox · ${keyed} in the keyed inbox`
                    )
              ),
            h.div.class("handoff-actions").children(
              h.button
                .class(row.phase !== "accepted" ? "lab-primary" : "")
                .attr(
                  "disabled",
                  row.phase === "starting" || row.phase === "accepted" ? "" : undefined
                )
                .attr(
                  "aria-label",
                  (row.phase === "ack lost" ? "Retry same send" : "Replay recorded step") +
                    " · offer " +
                    (index + 1)
                )
                .on("click", Message.Act({ action: { _tag: "Resume", offer: row.offer } }))
                .children(row.phase === "ack lost" ? "Retry same send" : "Replay recorded step"),
              h.button
                .attr("disabled", row.phase !== "waiting for recipient" ? "" : undefined)
                .attr("aria-label", "Accept offer " + (index + 1))
                .on("click", Message.Act({ action: { _tag: "Accept", offer: row.offer } }))
                .children("Accept offer")
            ),
            h.details
              .class("lab-details")
              .children(
                h.summary("Delivery details"),
                h.p(
                  row.offer +
                    " · " +
                    row.phase +
                    " · workflow passes " +
                    row.passes +
                    " · sends " +
                    row.deliveries
                ),
                h.p("Stable delivery key: ", h.code(row.key ?? "not computed yet"))
              )
          )
      }

      const form = h.section.class("lab-card handoff-start").children(
        h.div(
          h.p
            .class("lab-eyebrow")
            .children(state.offers.length === 0 ? "1 · Start here" : "Try another offer"),
          h.h2(state.offers.length === 0 ? "Send an offer to Alex" : "Send another offer"),
          h.p
            .class("lab-muted")
            .children("Both demo inboxes receive it, then this workflow loses the acknowledgment.")
        ),
        h.div.class("handoff-form").children(
          Field(h, {
            view: (field) =>
              field.root(h.div).children(
                field.label(h.label).children("Offer title"),
                Input(h, {
                  element: field.control(h.input),
                  props: { value: title },
                  onUpdate: ({ value }) => Message.Title({ value })
                })
              )
          }),
          h.button
            .class("lab-primary")
            .attr("disabled", parsed._tag === "None" || state.offers.length >= 8 ? "" : undefined)
            .on(
              "click",
              Message.Act({
                action: { _tag: "Start", title: parsed._tag === "Some" ? parsed.value : "demo" }
              })
            )
            .children("Send offer and lose reply")
        ),
        parsed._tag === "None" &&
          h.p.class("lab-muted").children("Enter a title of 1–80 characters."),
        state.offers.length === 8 && h.p("Eight offers per world. Reset to start again.")
      )

      const latest = state.offers.at(-1)

      return h.div.class("handoff-workspace").children(
        latest === undefined
          ? form
          : h.ol
              .class("handoff-offers")
              .attr("aria-label", "Notification offers")
              .children(offerView(latest, state.offers.length - 1)),
        h.div
          .class("inbox-comparison")
          .attr("aria-label", "Compare Alex’s inboxes")
          .children(inbox("naive"), inbox("keyed")),
        latest === undefined &&
          h.p
            .class("lab-guidance")
            .children(
              "Send the ready-made offer, then retry its lost acknowledgment. Compare the two inboxes."
            ),
        state.offers.length > 1 &&
          h.details
            .class("lab-details")
            .children(
              h.summary("Earlier offers (" + (state.offers.length - 1) + ")"),
              h.ol
                .class("handoff-offers")
                .attr("aria-label", "Earlier notification offers")
                .children(state.offers.slice(0, -1).map(offerView))
            ),
        latest !== undefined &&
          h.details
            .class("lab-details handoff-new")
            .children(h.summary("Send another offer"), form),
        HowItWorks(h, { props: handoffsLesson })
      )
    }
  })
  .pipe(Component.provide(Deliver.layer))

const World = Component.provide(Panel, {
  key: (props: { generation: number }) => props.generation,
  layer: () => NotificationLabLive
})

const AppMessage = UiSchema.TaggedEnum({ Reset: {} })

export const HandoffLab = Html.component({
  name: "HandoffLab",
  model: Schema.Struct({ generation: Schema.Int }),
  message: AppMessage
}).make({
  init: () => ({ generation: 0 }),
  update: ($) => $.evolve({ generation: $.model.generation + 1 }),
  view: (h, model) =>
    h.main
      .class("lab-page lab-handoffs")
      .children(
        AppNavigation(h, { props: { page: "handoff" } }),
        h.header
          .class("lab-intro")
          .children(
            h.div
              .class("lab-title-row")
              .children(
                h.h1("Handoffs"),
                h.button
                  .class("lab-reset")
                  .attr("aria-label", "Reset notification lab")
                  .on("click", AppMessage.Reset())
                  .children("Reset")
              ),
            h.p
              .class("lab-lead")
              .children("What happens when a delivered offer gets no acknowledgment?"),
            h.p
              .class("lab-note")
              .children("Two fake inboxes for Alex. No notifications leave this page.")
          ),
        World(h, { key: String(model.generation), props: model })
      )
})
