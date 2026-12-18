import { Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Actor } from "@todos/domain/Actor.ts"
import { TitleFromInput } from "@todos/domain/Title.ts"
import { DraftCount, DraftList, RemoveDraft, SaveDraft } from "./drafts.ts"

const Event = UiSchema.TaggedEnum({ Title: { expected: Schema.String, value: Schema.String } })

const Message = UiSchema.TaggedEnum({
  Save: {},
  Saved: { expected: Schema.String },
  Resume: { title: Schema.String },
  Remove: { id: Schema.String },
  Failed: { reason: Schema.String },
  Removed: {}
})

export const SavedDraftShelf = Html.component({
  name: "SavedDraftShelf",
  props: Schema.Struct({ actor: Actor, title: Schema.String }),
  model: Schema.Struct({ error: Schema.NullOr(Schema.String), saving: Schema.Boolean }),
  message: Message,
  events: Event,
  queries: {
    list: { query: DraftList, args: () => ({}) },
    count: { query: DraftCount, args: () => ({}) }
  }
}).make({
  init: () => ({ error: null, saving: false }),
  update: {
    Save: ($) =>
      $.model.saving
        ? $.model
        : $.evolve({ error: null, saving: true }).run(
            SaveDraft.make({ actor: $.props.actor, value: $.props.title }).pipe(
              Command.match({
                onSuccess: () => Message.Saved({ expected: $.props.title }),
                onFailure: ({ reason }) => Message.Failed({ reason })
              })
            )
          ),
    Saved: ($, { expected }) =>
      $.evolve({ saving: false }).emit(Event.Title({ expected, value: "" })),
    Resume: ($, { title }) =>
      $.props.title === ""
        ? $.evolve({ error: null }).emit(Event.Title({ expected: "", value: title }))
        : $.model,
    Remove: ($, { id }) =>
      $.run(
        RemoveDraft.make({ actor: $.props.actor, id }).pipe(
          Command.match({
            onSuccess: () => Message.Removed(),
            onFailure: ({ reason }) => Message.Failed({ reason })
          })
        )
      ),
    Removed: ($) => $.evolve({ error: null }),
    Failed: ($, { reason }) => $.evolve({ error: reason, saving: false })
  },
  view: (h, model) => {
    const status = AsyncResult.isSuccess(h.queries.count) ? h.queries.count.value : null
    const rows = AsyncResult.isSuccess(h.queries.list) ? h.queries.list.value : []
    const valid = Option.isSome(Schema.decodeUnknownOption(TitleFromInput)(h.props.title))

    return h.details.class("saved-drafts").children(
      h.summary("Local drafts (" + (status?.count ?? 0) + ")"),
      h.p(
        "Only in this page’s memory for this actor. Leaving or reloading clears drafts. Resuming keeps a copy until you remove it."
      ),
      status?.available === false
        ? h.p("Local drafts need Web Crypto. Todos still work without the shelf.")
        : h.div(
            h.button
              .attr("type", "button")
              .attr(
                "disabled",
                model.saving ||
                  !valid ||
                  status === null ||
                  status.count >= 5 ||
                  status.remaining === 0
                  ? ""
                  : undefined
              )
              .on("click", Message.Save())
              .children("Set title aside"),
            !valid && h.small("Enter a valid New todo title to set it aside."),
            status?.count === 5 && h.p("Five drafts are saved. Remove one to make room."),
            status?.remaining === 0 &&
              h.p("Shelf limit reached. Resume or copy titles before reloading for a fresh shelf."),
            h.props.title !== "" &&
              rows.length > 0 &&
              h.p("Keep your current title or set it aside before resuming another."),
            h.ul(
              rows.map((row) =>
                h.li.key(row.id).children(
                  h.span(row.title),
                  h.button
                    .attr("type", "button")
                    .attr("aria-label", "Resume draft " + row.title)
                    .attr("disabled", h.props.title !== "" ? "" : undefined)
                    .on("click", Message.Resume({ title: row.title }))
                    .children("Resume"),
                  h.button
                    .attr("type", "button")
                    .attr("aria-label", "Remove draft " + row.title)
                    .on("click", Message.Remove({ id: row.id }))
                    .children("Remove")
                )
              )
            )
          ),
      model.error !== null && h.p.attr("role", "alert").children(model.error)
    )
  }
})
