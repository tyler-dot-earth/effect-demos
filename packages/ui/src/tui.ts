import type { Actor } from "@todos/domain/Actor.ts"
import type { TodoItem } from "@todos/domain/TodoList.view.ts"
import type { Watching } from "@todos/presence/rpcs.ts"
import type { AddIntent } from "./logic.ts"
import { home, work, listName } from "@todos/domain/List.ts"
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

const option = (name: string) => ({ name, description: "" })

const olderRow = {
  more: "older…",
  loading: "loading older…",
  failed: "couldn't load older. enter to try again"
}

// History has its own component so the query runs only while the page is open.
export const TuiHistory = OpenTui.component(HistoryLogic).make({
  view: (h) => {
    const history = h.queries.history
    const status = historyStatusIn(history)
    const older = olderIn(history)

    const rows = historyIn(history).map((entry) =>
      option(`${timeOf(entry)}  ${describeEntry(entry)}`)
    )

    const statusIndex = rows.length
    const canRetry = status === "failed" || status === "stale"

    if (status !== "ready") {
      let label: string = historyStatusText[status]

      if (status === "denied") {
        label += " Ctrl+L returns to Home."
      }

      if (canRetry) {
        label += ". enter to try again"
      }

      rows.push(option(label))
    }

    const olderIndex = rows.length

    if (older !== "none") {
      rows.push(option(olderRow[older]))
    }

    return h.select
      .style({ flexGrow: 1, marginTop: 1 })
      .prop("showDescription", false)
      .options(rows)
      .on("itemSelected", ({ index }) => {
        if (index === statusIndex && canRetry) {
          return HistoryMessage.RequestedRetry()
        }

        if (index === olderIndex && (older === "more" || older === "failed")) {
          return HistoryMessage.RequestedOlder()
        }

        return undefined
      })
      .focused(true)
  }
})

const connectionStatus = (
  query: AsyncResult.AsyncResult<unknown, unknown>,
  watching: Watching | null
) => {
  if (AsyncResult.isInitial(query)) {
    return "connecting…"
  }

  if (AsyncResult.isFailure(query)) {
    const problem = listReadProblem(query)

    return problem === null
      ? "can't reach the server, retrying…"
      : explainProblem(problem) + " · Ctrl+L: Home"
  }

  return watching === null ? "live" : `live · ${describeWatching(watching)}`
}

const todoLabel = (todo: TodoItem, me: Actor) => {
  const owner = describeOwner(todo, me)
  const mark = todo.done ? "✓" : "○"

  return `${mark} ${todo.title}${owner === "" ? "" : `  (${owner})`}`
}

const isRetry = ({ state }: AddIntent) =>
  state._tag === "Unknown" || (state._tag === "Sending" && state.commandId !== null)

const retryLabel = (add: AddIntent) => {
  const action = add.state._tag === "Unknown" ? "retry add" : "retrying add"

  return `${action}: ${add.input.title}`
}

const todoShortcut = (todo: TodoItem | undefined, me: Actor, key: string) => {
  if (!todo) {
    return undefined
  }

  if (key === "d") {
    return TodoMessage.RequestedRemove({ id: todo.id })
  }

  if (offeredToMe(todo, me) && (key === "y" || key === "n")) {
    return TodoMessage.RequestedAnswer({ id: todo.id, accept: key === "y" })
  }

  return undefined
}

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
    const list = listOn(model.route)
    const status = connectionStatus(h.queries.todos, model.watching)

    const screen = h.box
      .style({ border: true, flexDirection: "column", padding: 1, height: "100%" })
      .title(` effect todos · ${listName(list)} · ${model.me} · ${status} `)

    if (pageOf(model.route) === "History") {
      return screen.children(
        h.text(h.b("history"), ", newest first"),
        TuiHistory(h, { key: list, props: { list } }),
        h.text(h.b("ctrl+r"), " back to todos  ", h.b("esc"), " quit")
      )
    }

    const draft = h.input
      .placeholder("what needs doing?")
      .value(model.form.values.title)
      .focused(model.focus === "draft")
      .on("input", ({ value }) => TodoMessage.ChangedDraft({ value }))
      .on("enter", () => TodoMessage.RequestedAdd({ id: newTodoId() }))

    const todos = todosIn(h.queries.todos)
    const retries = model.adds.filter(isRetry)

    const rows = [
      ...todos.map((todo) => option(todoLabel(todo, model.me))),
      ...retries.map((retry) => option(retryLabel(retry)))
    ]

    // A live update can remove the row under the cursor.
    const highlighted = Math.min(model.highlighted, Math.max(rows.length - 1, 0))

    const selectRow = (index: number) => {
      const todo = todos[index]

      if (todo) {
        return TodoMessage.RequestedToggle({ id: todo.id, done: !todo.done })
      }

      const retry = retries[index - todos.length]

      if (retry?.state._tag === "Unknown") {
        return TodoMessage.RequestedRetryAdd({ id: retry.input.id })
      }

      return undefined
    }

    const picker = h.select
      .style({ flexGrow: 1, marginTop: 1 })
      .prop("showDescription", false)
      .options(rows)
      .selectedIndex(highlighted)
      .focused(model.focus === "list")
      .on("selectionChanged", ({ index }) => TuiMessage.Highlighted({ index }))
      .on("itemSelected", ({ index }) => selectRow(index))
      .on("keydown", ({ key }) => todoShortcut(todos[highlighted], model.me, key))

    const title = AddForm.validate(model.form).fields.title

    const updates = model.adds.map((add) =>
      h.text.key(add.input.id).children(`${add.input.title}: ${addStatus(add)}`)
    )

    const shortcuts = h.text(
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

    return screen.children(
      draft,
      picker,
      title._tag === "Invalid" && h.text.style({ fg: "red" }).children(title.errors[0]),
      ...updates,
      model.error !== null && h.text.style({ fg: "red" }).children(explainProblem(model.error)),
      shortcuts
    )
  }
})

// The app: the screen, talking to the real server.
export const TuiTodos = TuiTodosView.pipe(Component.provide(TodosUi.layer))
