import { home, work, listName } from "@todos/domain/List.ts"
// The terminal view. Same logic as the web one; this adds what only a terminal
// needs: which row is highlighted, which box has the keyboard, and quitting.
import { OpenTui, OpenTuiCommand, OpenTuiSubscription } from "@effect/ui-opentui"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { newTodoId } from "@todos/domain/Todo.id.ts"
import { TodosUi } from "./data.ts"
import {
  AddForm,
  addStatus,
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
  pageOf,
  listOn,
  listReadProblem,
  timeOf,
  TodoLogic,
  TodoMessage,
  todosIn
} from "./logic.ts"

export const TuiMessage = UiSchema.TaggedEnum({
  Highlighted: { index: Schema.Number },
  SwitchedFocus: {},
  RequestedQuit: {}
})

// The history page, as in the browser: its own component, so it only asks for
// the history while it's up. When there's an older page, the last row says so,
// and enter on it loads it.
const olderRow = {
  more: "older…",
  loading: "loading older…",
  failed: "couldn't load older. enter to try again"
}

export const TuiHistory = OpenTui.component(HistoryLogic).make({
  view: (h) => {
    const status = historyStatusIn(h.queries.history)
    const failed = status === "failed" || status === "stale"
    const entries = historyIn(h.queries.history)
    const older = olderIn(h.queries.history)

    return h.select
      .style({ flexGrow: 1, marginTop: 1 })
      .prop("showDescription", false)
      .options([
        ...entries.map((entry) => ({
          name: `${timeOf(entry)}  ${describeEntry(entry)}`,
          description: ""
        })),
        ...(status === "ready"
          ? []
          : [
              {
                name:
                  historyStatusText[status] +
                  (status === "denied" ? " Ctrl+L returns to Home." : "") +
                  (failed ? ". enter to try again" : ""),
                description: ""
              }
            ]),
        ...(older === "none" ? [] : [{ name: olderRow[older], description: "" }])
      ])
      .on("itemSelected", ({ index }) => {
        if (failed && index === entries.length) {
          return HistoryMessage.RequestedRetry()
        }

        const olderIndex = entries.length + (status === "ready" ? 0 : 1)

        if (index === olderIndex && (older === "more" || older === "failed")) {
          return HistoryMessage.RequestedOlder()
        }

        return undefined
      })
      .focused(true)
  }
})

// The screen, with nothing plugged in. Cases use this one.
export const TuiTodosView = OpenTui.component(TodoLogic, {
  model: Schema.Struct({ highlighted: Schema.Number, focus: Schema.Literals(["draft", "list"]) }),
  message: TuiMessage
}).make({
  init: () => ({ highlighted: 0, focus: "draft" as const }),
  update: {
    Highlighted: ($, { index }) => $.evolve({ highlighted: index }),
    SwitchedFocus: ($) => $.evolve({ focus: (focus) => (focus === "draft" ? "list" : "draft") }),
    RequestedQuit: ($) => $.run(OpenTuiCommand.quit())
  },
  subscriptions: ($) => [
    OpenTuiSubscription.shortcuts([
      { key: "tab", message: TuiMessage.SwitchedFocus(), whileTyping: true },
      // The page is shared with the web UI, so this sends a shared message.
      {
        key: "r",
        ctrl: true,
        message: TodoMessage.ChosePage({
          page: pageOf($.model.route) === "Todos" ? "History" : "Todos"
        }),
        whileTyping: true
      },
      {
        key: "l",
        ctrl: true,
        message: TodoMessage.ChoseList({ list: listOn($.model.route) === home ? work : home }),
        whileTyping: true
      },
      { key: "escape", message: TuiMessage.RequestedQuit(), whileTyping: true }
    ])
  ],
  view: (h, model) => {
    const todos = todosIn(h.queries.todos)

    // The list can shrink under the cursor, so keep it on a real row.
    const retries = model.adds.filter(
      (add) =>
        add.state._tag === "Unknown" ||
        (add.state._tag === "Sending" && add.state.commandId !== null)
    )

    const highlighted = Math.min(model.highlighted, Math.max(todos.length + retries.length - 1, 0))
    const title = AddForm.validate(model.form).fields.title

    const status = AsyncResult.isInitial(h.queries.todos)
      ? "connecting…"
      : AsyncResult.isFailure(h.queries.todos)
        ? listReadProblem(h.queries.todos) === null
          ? "can't reach the server, retrying…"
          : explainProblem(listReadProblem(h.queries.todos)!) + " · Ctrl+L: Home"
        : model.watching === null
          ? "live"
          : `live · ${describeWatching(model.watching)}`

    return h.box
      .style({ border: true, flexDirection: "column", padding: 1, height: "100%" })
      .title(` effect todos · ${listName(listOn(model.route))} · ${model.me} · ${status} `)
      .children(
        ...(pageOf(model.route) === "History"
          ? [
              h.text(h.b("history"), ", newest first"),
              TuiHistory(h, { key: listOn(model.route), props: { list: listOn(model.route) } }),
              h.text(h.b("ctrl+r"), " back to todos  ", h.b("esc"), " quit")
            ]
          : [
              h.input
                .placeholder("what needs doing?")
                .value(model.form.values.title)
                .focused(model.focus === "draft")
                .on("input", ({ value }) => TodoMessage.ChangedDraft({ value }))
                .on("enter", () => TodoMessage.RequestedAdd({ id: newTodoId() })),
              h.select
                .style({ flexGrow: 1, marginTop: 1 })
                .prop("showDescription", false)
                .options([
                  ...todos.map((todo) => {
                    const owner = describeOwner(todo, model.me)

                    return {
                      name: `${todo.done ? "✓" : "○"} ${todo.title}${owner === "" ? "" : `  (${owner})`}`,
                      description: ""
                    }
                  }),
                  ...retries.map((add) => ({
                    name:
                      (add.state._tag === "Unknown" ? "retry add: " : "retrying add: ") +
                      add.input.title,
                    description: ""
                  }))
                ])
                .selectedIndex(highlighted)
                .focused(model.focus === "list")
                .on("selectionChanged", ({ index }) => TuiMessage.Highlighted({ index }))
                .on("itemSelected", ({ index }) => {
                  const retry = retries[index - todos.length]

                  if (retry) {
                    return retry.state._tag === "Unknown"
                      ? TodoMessage.RequestedRetryAdd({ id: retry.input.id })
                      : undefined
                  }

                  const todo = todos[index]

                  return todo
                    ? TodoMessage.RequestedToggle({ id: todo.id, done: !todo.done })
                    : undefined
                })
                .on("keydown", ({ key }) => {
                  const todo = todos[highlighted]

                  if (!todo) {
                    return undefined
                  }

                  if (key === "d") {
                    return TodoMessage.RequestedRemove({ id: todo.id })
                  }

                  // An offer to you: y takes it, n turns it down.
                  if (offeredToMe(todo, model.me) && (key === "y" || key === "n")) {
                    return TodoMessage.RequestedAnswer({ id: todo.id, accept: key === "y" })
                  }

                  return undefined
                }),
              title._tag === "Invalid" && h.text.style({ fg: "red" }).children(title.errors[0]),
              ...model.adds.map((add) =>
                h.text.key(add.input.id).children(add.input.title + ": " + addStatus(add))
              ),
              model.error !== null &&
                h.text.style({ fg: "red" }).children(explainProblem(model.error)),
              h.text(
                h.b("tab"),
                " switch  ",
                h.b("ctrl+l"),
                " Home / Work  ",
                h.b("enter"),
                " add / toggle  ",
                h.b("d"),
                " delete  ",
                h.b("y/n"),
                " take / decline  ",
                h.b("ctrl+r"),
                " history  ",
                h.b("esc"),
                " quit"
              )
            ])
      )
  }
})

// The app: the screen, talking to the real server.
export const TuiTodos = TuiTodosView.pipe(Component.provide(TodosUi.layer))
