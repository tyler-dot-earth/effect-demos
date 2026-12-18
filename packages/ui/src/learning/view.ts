// Static teaching data only. No queries, subscriptions, fetches or app services.
import { Schema } from "effect"
import { Html } from "effect/ui/html"

export const Reference = Schema.Struct({ label: Schema.String, href: Schema.String })

export const Lesson = Schema.Struct({
  id: Schema.String,
  lead: Schema.String,
  primary: Reference,
  steps: Schema.Array(
    Schema.Struct({ title: Schema.String, text: Schema.String, links: Schema.Array(Reference) })
  ),
  limits: Schema.String
})

export type Lesson = typeof Lesson.Type

export const HowItWorks = Html.component({
  name: "HowItWorks",
  props: Lesson,
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const reference = (doc: typeof Reference.Type) =>
      h.a
        .attrs({
          href: doc.href,
          target: "_blank",
          rel: "external noopener noreferrer",
          referrerpolicy: "no-referrer",
          "aria-label": doc.label + " (opens in a new tab)"
        })
        .children(doc.label, h.span.attr("aria-hidden", "true").children(" ↗"))

    return h.details
      .class("how-it-works")
      .attrs({ id: "learn-" + h.props.id, "data-lesson": h.props.id })
      .children(
        h.summary("How it works"),
        h.div
          .class("learning-body")
          .children(
            h.p(h.props.lead),
            h.p.class("learning-primary").children(reference(h.props.primary)),
            h.ol
              .class("learning-steps")
              .children(
                h.props.steps.map((step, index) =>
                  h.li
                    .key(String(index))
                    .children(
                      h.h3(step.title),
                      h.p(step.text),
                      h.div.class("learning-links").children(step.links.map(reference))
                    )
                )
              ),
            h.p.class("learning-limit").children(h.strong("Limits. "), h.props.limits),
            h.small(
              "Pinned here: Effect 4.2.1 and Alchemy Domain beta.88. References open in a separate tab."
            )
          )
      )
  }
})
