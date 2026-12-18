import { home, work, lists, listOf, listName, isMember } from "@todos/domain/List.ts"
// The browser view; shared todo behavior lives in logic.ts.
import { Match, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component } from "effect/ui"
import { Html } from "effect/ui/html"
import { Checkbox, Field, fieldValidationProps, Form, Tabs, ToastProvider } from "effect/ui/kit"
import { newTodoId } from "@todos/domain/Todo.id.ts"
import { DraftServices, NoDraftServices } from "./drafts.ts"
import { SavedDraftShelf } from "./draft-shelf.ts"
import { TodosUi } from "./data.ts"
import { clearHint, ObserveAutoClear } from "./auto-clear.ts"
import { SweepConfirmation, WebFeedbackLogic } from "./web-feedback.ts"
import {
  AddForm,
  addStatus,
  canChange,
  canOffer,
  describeEntry,
  describeOwner,
  describeWatching,
  explainProblem,
  HistoryLogic,
  historyIn,
  historyStatusIn,
  historyStatusText,
  HistoryMessage,
  olderIn,
  offeredToMe,
  Page,
  pageOf,
  listOn,
  listReadProblem,
  timeOf,
  TodoLogic,
  TodoMessage,
  todosIn
} from "./logic.ts"

// The history page. It's its own component, so it only asks for the history,
// and follows it, while it's on screen.
export const WebHistory = Html.component(HistoryLogic).make({
  view: (h) => {
    const status = historyStatusIn(h.queries.history)
    const failed = status === "failed" || status === "stale"

    return h.section(
      status !== "ready" &&
        h.p
          .attr("role", failed || status === "denied" ? "alert" : "status")
          .children(
            status === "denied"
              ? explainProblem(listReadProblem(h.queries.history)!)
              : historyStatusText[status]
          ),
      failed && h.button.on("click", HistoryMessage.RequestedRetry()).children("try history again"),
      h.ol(
        historyIn(h.queries.history).map((entry) =>
          h.li.key(entry.id).children(h.span(describeEntry(entry)), h.time(timeOf(entry)))
        )
      ),
      Match.value(olderIn(h.queries.history)).pipe(
        Match.when("more", () =>
          h.button.on("click", HistoryMessage.RequestedOlder()).children("older")
        ),
        Match.when("loading", () => h.p("loading older…")),
        Match.when("failed", () =>
          h.button
            .on("click", HistoryMessage.RequestedOlder())
            .children("couldn't load older. try again")
        ),
        Match.orElse(() => null)
      )
    )
  }
})

// The screen, with nothing plugged in. Scenes and cases use this one.
const WebTodosViewLive = Html.component(TodoLogic).make({
  view: (h, model) =>
    h.div
      .class("todos-view multi-list-todos")
      .onMount(
        ObserveAutoClear({
          todos: todosIn(h.queries.todos).map(({ id, done }) => ({ id, done })),
          visible: pageOf(model.route) === "Todos"
        })
      )
      .children(
        h.div
          .class("session-info")
          .children(
            h.p(`you're ${model.me}`),
            h.p(model.watching === null ? "" : `watching now: ${describeWatching(model.watching)}`)
          ),
        h.div
          .class("list-picker")
          .attr("aria-label", "Todo lists")
          .children(
            lists.map((list) =>
              h.button
                .attr("aria-pressed", list.id === listOn(model.route) ? "true" : "false")
                .on("click", TodoMessage.ChoseList({ list: list.id }))
                .children(list.name)
            ),
            isMember(listOn(model.route), model.me) &&
              h.small(
                listOn(model.route) === work
                  ? "Work is shared by sam and alex."
                  : "Home is open to every demo actor."
              ),
            h.props.actorLinks &&
              isMember(listOn(model.route), model.me) &&
              h.small(
                "Try Work as ",
                ...["sam", "alex", "guest"].map((name, i) =>
                  h.span.key(name).children(
                    i > 0 ? " · " : "",
                    h.a
                      .attrs({
                        href:
                          "/?as=" +
                          name +
                          "&list=work" +
                          (pageOf(model.route) === "History" ? "&tab=history" : ""),
                        target: "_blank",
                        rel: "external noopener noreferrer"
                      })
                      .children(name)
                  )
                ),
                " (new tabs)"
              )
          ),
        !isMember(listOn(model.route), model.me) &&
          h.p
            .class("list-access")
            .attr("role", "status")
            .children(
              "Work is shared by sam and alex. You are " + model.me + ". ",
              h.props.actorLinks
                ? h.span(
                    "Try ",
                    h.a
                      .attrs({
                        href:
                          "/?as=sam&list=work" +
                          (pageOf(model.route) === "History" ? "&tab=history" : ""),
                        target: "_blank",
                        rel: "external noopener noreferrer"
                      })
                      .children("Work as sam (new tab)"),
                    " or ",
                    h.a
                      .attrs({
                        href:
                          "/?as=alex&list=work" +
                          (pageOf(model.route) === "History" ? "&tab=history" : ""),
                        target: "_blank",
                        rel: "external noopener noreferrer"
                      })
                      .children("Work as alex (new tab)"),
                    ". Demo names are simulated identity, not sign-in."
                  )
                : "Choose Home to return to a list you can use."
            ),
        model.adds.map((add) =>
          h.div.key(add.input.id).children(
            h.p
              .attr(
                "role",
                add.state._tag === "Sending" || add.state._tag === "TimedOut" ? "status" : "alert"
              )
              .children(add.input.title + ": " + addStatus(add)),
            h.small("Original list: " + listName(listOf(add.input))),
            h.details
              .class("add-identity")
              .children(
                h.summary("Original Add identity"),
                h.p("Title: ", add.input.title),
                h.p("Todo ID: ", h.code(add.input.id)),
                h.p("Command ID: ", h.code(add.state.commandId ?? "awaiting reply"))
              ),
            add.state._tag === "Unknown" &&
              h.button
                .class("retry-add")
                .on("click", TodoMessage.RequestedRetryAdd({ id: add.input.id }))
                .children("retry add: " + add.input.title)
          )
        ),
        model.error !== null && h.p.attr("role", "alert").children(explainProblem(model.error)),
        // The kit's Tabs: roles, ids, arrow keys and focus come from it. Which
        // page is up comes from the route, so the back button works too.
        Tabs(h, {
          props: { value: pageOf(model.route), tabs: Page.literals.map((value) => ({ value })) },
          onEmit: {
            Selected: ({ value }) => {
              const page = Page.literals.find((page) => page === value)

              return page && TodoMessage.ChosePage({ page })
            }
          },
          view: (tabs) =>
            tabs.root(h.div).children(
              tabs
                .list(h.nav)
                .children(
                  Page.literals.map((page) =>
                    tabs.tab({ element: h.button, value: page }).children(page.toLowerCase())
                  )
                ),
              tabs.panel({ element: h.section, value: "Todos" })?.children(
                // The kit's Form and Field: the label, aria-invalid and the
                // error's alert come from them, and after a refused submit focus
                // lands on the input. Whether it's invalid comes from AddForm,
                // in the model.
                Form(h, {
                  onEmit: () => TodoMessage.RequestedAdd({ id: newTodoId() }),
                  view: (form) => {
                    const title = AddForm.validate(model.form).fields.title

                    return form.root(h.form.class("add-form")).children(
                      Field(h, {
                        props: fieldValidationProps(title),
                        view: (field) =>
                          field.root(h.div.class("add-field")).children(
                            field.label(h.label).children("New todo"),
                            field
                              .control(h.input)
                              .attr("placeholder", "what needs doing?")
                              .value(model.form.values.title)
                              .on("input", ({ value }) => TodoMessage.ChangedDraft({ value })),
                            title._tag === "Invalid" && field.error(h.p)?.children(title.errors[0])
                          )
                      }),
                      h.button
                        .attrs({
                          type: "submit",
                          disabled: isMember(listOn(model.route), model.me) ? undefined : ""
                        })
                        .children("add")
                    )
                  }
                }),
                h.props.drafts &&
                  SavedDraftShelf(h, {
                    props: { actor: model.me, title: model.form.values.title },
                    onEmit: {
                      Title: ({ expected, value }) =>
                        TodoMessage.ChangedDraftIfCurrent({ expected, value })
                    }
                  }),
                h.div
                  .class("query-status")
                  .attr("role", "status")
                  .children(
                    AsyncResult.isInitial(h.queries.todos) ? h.p("loading todos…") : null,
                    AsyncResult.isFailure(h.queries.todos)
                      ? h.p(
                          listReadProblem(h.queries.todos) === null
                            ? "can't reach the server. retrying…"
                            : explainProblem(listReadProblem(h.queries.todos)!)
                        )
                      : null
                  ),
                h.ul(
                  todosIn(h.queries.todos).map((todo) => {
                    const mine = canChange(todo, model.me)
                    const owner = describeOwner(todo, model.me)

                    const giving =
                      model.offering?.id === todo.id &&
                      listOf(model.offering) === listOn(model.route)
                        ? model.offering
                        : null

                    return h.li
                      .key(todo.id)
                      .class("todo-row")
                      .children(
                        Checkbox(h, {
                          key: todo.id,
                          props: { checked: todo.done, disabled: !mine },
                          onEmit: {
                            Toggled: ({ checked }) =>
                              TodoMessage.RequestedToggle({ id: todo.id, done: checked })
                          },
                          view: (checkbox) =>
                            h.label(
                              checkbox
                                .root(h.button.class("todo-check"))
                                .attr(
                                  "aria-describedby",
                                  todo.done ? h.id("clear", todo.id) : undefined
                                )
                                .children(
                                  checkbox
                                    .indicator(h.span.attr("aria-hidden", "true"))
                                    .children(checkbox.checked ? "✓" : "○")
                                ),
                              h.span(todo.title)
                            )
                        }),
                        owner !== "" && h.small(` ${owner}`),
                        mine &&
                          h.button
                            .attr("aria-label", `remove ${todo.title}`)
                            .on("click", TodoMessage.RequestedRemove({ id: todo.id }))
                            .children("×"),
                        mine &&
                          isMember(listOn(model.route) === home ? work : home, model.me) &&
                          h.button
                            .attr(
                              "aria-label",
                              "move " +
                                todo.title +
                                " to " +
                                listName(listOn(model.route) === home ? work : home)
                            )
                            .on(
                              "click",
                              TodoMessage.RequestedMove({
                                id: todo.id,
                                to: listOn(model.route) === home ? work : home
                              })
                            )
                            .children(
                              "move to " + listName(listOn(model.route) === home ? work : home)
                            ),
                        canOffer(todo, model.me) &&
                          giving === null &&
                          h.button
                            .attr("aria-label", `give ${todo.title} to someone`)
                            .on("click", TodoMessage.StartedOffer({ id: todo.id }))
                            .children("give"),
                        giving !== null &&
                          h.span(
                            h.input
                              .attr("aria-label", `give ${todo.title} to`)
                              .attr("placeholder", "who?")
                              .value(giving.to)
                              .on("input", ({ value }) => TodoMessage.ChangedOfferTo({ value })),
                            h.button.on("click", TodoMessage.RequestedOffer()).children("offer"),
                            h.button.on("click", TodoMessage.CancelledOffer()).children("cancel")
                          ),
                        todo.done &&
                          h.span
                            .class("clear-bar")
                            .attrs({
                              "data-clear-id": todo.id,
                              "data-clear-state": "unknown",
                              "aria-hidden": "true"
                            })
                            .children(),
                        todo.done &&
                          h.span
                            .class("visually-hidden")
                            .attr("id", h.id("clear", todo.id))
                            .children(clearHint),
                        offeredToMe(todo, model.me) &&
                          h.span(
                            h.button
                              .on(
                                "click",
                                TodoMessage.RequestedAnswer({ id: todo.id, accept: true })
                              )
                              .children("take it"),
                            h.button
                              .on(
                                "click",
                                TodoMessage.RequestedAnswer({ id: todo.id, accept: false })
                              )
                              .children("decline")
                          )
                      )
                  })
                )
              ),
              tabs
                .panel({ element: h.div, value: "History" })
                ?.children(
                  WebHistory(h, { key: listOn(model.route), props: { list: listOn(model.route) } })
                )
            )
        })
      )
})

// Standalone scenes have no local journal. The live shell supplies its own services.
export const WebTodosView = WebTodosViewLive.pipe(Component.provide(NoDraftServices))

// Both kinds of confirmation use the same kit provider and rendering.
const WebFeedback = Html.component(WebFeedbackLogic)
  .make({
    view: (h) => WebTodosViewLive(h, { props: h.props, onEmit: (event) => event })
  })
  .pipe(Component.provide(SweepConfirmation))

// The kit owns the toast list, polite announcements, dismissal, and timers.
export const WebTodosShell = Html.component({
  name: "WebTodosShell",
  props: TodoLogic.props,
  model: Schema.Null,
  message: Schema.Never
})
  .make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      ToastProvider(h, {
        view: (toasts) =>
          h.div(
            WebFeedback(h, { props: h.props }),
            toasts.viewport(h.div.class("toasts").attr("aria-label", "Notifications")).children(
              toasts.toasts.map((toast) =>
                toasts.root({ element: h.div.class("toast"), toast }).children(
                  toasts.title({ element: h.strong, toast }).children(toast.title),
                  toast.description !== undefined &&
                    toasts
                      .description({ element: h.p.class("toast-list"), toast })
                      .children(toast.description),
                  toasts
                    .close({
                      element: h.button.attr("aria-label", "dismiss " + toast.title),
                      toast
                    })
                    .children("×")
                )
              )
            )
          )
      })
  })
  .pipe((component) =>
    Component.provide(
      component,
      {
        key: (props) => (props.drafts ? props.me : null),
        layer: (actor) => (actor === null ? NoDraftServices : DraftServices(actor))
      },
      { server: false }
    )
  )

// Each web app mount owns its shelf. Cases never build a journal.
// Queries record Atom-derived values, so frozen paint needs no live registry.
// The app: the screen, talking to the real server.
export const WebTodos = WebTodosShell.pipe(Component.provide(TodosUi.layer))
