import { ListId, listName, listOf } from "@todos/domain/List.ts"
// Web feedback follows query facts, never countdown completion or DOM removal.
import { Cause, Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Router, UiSchema } from "effect/ui"
import { ToastProvider } from "effect/ui/kit"
import { HistoryEntry } from "@todos/domain/HistoryStore.ts"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { TodosUi } from "./data.ts"
import { AppRoute, listInput, listOn, TodoEvent, TodoLogic, todosIn } from "./logic.ts"

const confirmationLimit = 100
const deduplicationLimit = 128

class ConfirmSweeps extends Command.Service<ConfirmSweeps>()("ConfirmSweeps", {
  args: { list: ListId, ids: Schema.Array(TodoId).check(Schema.isMaxLength(confirmationLimit)) },
  success: Schema.Array(HistoryEntry),
  mode: "switch"
}) {}

// A temporary feed closes the list/projection race: History saves before signaling.
// No polling, at most four signal-driven reads, two seconds total, one page per read.
export const SweepConfirmation = ConfirmSweeps.toLayer(
  Effect.map(
    TodosApi.Client,
    (client) =>
      ({ ids, list }) =>
        Effect.suspend(() => {
          const terminal = new Map<typeof TodoId.Type, typeof HistoryEntry.Type>()

          return client.HistoryFeed.watch(list).pipe(
            Stream.take(4),
            Stream.mapEffect(() =>
              client.RecentHistory(listInput(list), { take: confirmationLimit })
            ),
            Stream.tap((page) =>
              Effect.sync(() => {
                for (const entry of page.entries) {
                  if (
                    ids.includes(entry.todoId) &&
                    (entry.change === "cleared" || entry.change === "removed")
                  ) {
                    terminal.set(entry.todoId, entry)
                  }
                }
              })
            ),
            Stream.takeUntil(() => ids.every((id) => terminal.has(id))),
            Stream.runDrain,
            Effect.timeout("2 seconds"),
            Effect.catchCause((cause) =>
              Cause.hasInterrupts(cause) ? Effect.interrupt : Effect.void
            ),
            Effect.map(() => [...terminal.values()])
          )
        })
  )
)

const Snapshot = Schema.Struct({ present: Schema.Array(TodoId), checked: Schema.Array(TodoId) })

const Message = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ObservedTodos: { snapshot: Schema.NullOr(Snapshot) },
  ConfirmedSweeps: { revision: Schema.Int, entries: Schema.Array(HistoryEntry) }
})

const confirm = (
  list: typeof ListId.Type,
  revision: number,
  ids: ReadonlyArray<typeof TodoId.Type>
) =>
  ConfirmSweeps.make({ list, ids }).pipe(
    Command.map((entries) => Message.ConfirmedSweeps({ revision, entries }))
  )

export const WebFeedbackLogic = Component.define({
  name: "WebFeedback",
  restore: false,
  props: TodoLogic.props,
  model: Schema.Struct({
    route: AppRoute,
    previous: Schema.NullOr(Schema.Array(TodoId)),
    pending: Schema.Array(TodoId).check(Schema.isMaxLength(confirmationLimit)),
    seen: Schema.Array(TodoId).check(Schema.isMaxLength(deduplicationLimit)),
    revision: Schema.Int
  }),
  message: Schema.Union([TodoEvent, Message]),
  queries: {
    // Same definition/args and provider as TodoApp: the existing cache shares its watch.
    todos: {
      query: TodosUi.TodoList,
      dropPrevious: true,
      args: ($) => ({ key: listOn($.model.route) }),
      onChange: (result) => {
        const rows = todosIn(result)

        return Message.ObservedTodos({
          snapshot:
            AsyncResult.isSuccess(result) && !result.waiting
              ? {
                  present: rows.map((row) => row.id),
                  checked: rows.filter((row) => row.done).map((row) => row.id)
                }
              : null
        })
      }
    }
  }
}).logic({
  init: ($) => ({ route: $.props.route, previous: null, pending: [], seen: [], revision: 0 }),
  subscriptions: ($) => [
    Router.subscription(AppRoute, $.model.route, (route) => Message.ChangedRoute({ route }))
  ],
  update: {
    ChangedRoute: ($, { route }) =>
      listOn(route) === listOn($.model.route)
        ? $.evolve({ route })
        : $.evolve({
            route,
            previous: null,
            pending: [],
            seen: [],
            revision: $.model.revision + 1
          }).run(Command.interrupt(ConfirmSweeps)),
    Added: ($, { id, title, list }) =>
      $.send(ToastProvider, {
        _tag: "RequestedAdd",
        toast: {
          id: "add:" + id,
          title: "added " + title,
          description: "Saved to " + listName(listOf(list === undefined ? {} : { list })),
          type: "success"
        }
      }),
    ObservedTodos: ($, { snapshot }) => {
      if (snapshot === null) {
        if ($.model.previous === null && $.model.pending.length === 0) {
          return $.model
        }

        return $.evolve({ previous: null, pending: [], revision: $.model.revision + 1 }).run(
          Command.interrupt(ConfirmSweeps)
        )
      }

      const present = new Set(snapshot.present)

      const missing = ($.model.previous ?? []).filter(
        (id) => !present.has(id) && !$.model.seen.includes(id)
      )

      const pending = $.model.pending.filter((id) => !present.has(id))

      if (missing.length === 0 && pending.length === $.model.pending.length) {
        return $.evolve({ previous: snapshot.checked })
      }

      const revision = $.model.revision + 1
      const combined = [...pending, ...missing].slice(-confirmationLimit)

      return $.evolve({
        previous: snapshot.checked,
        pending: combined,
        seen: [...$.model.seen, ...missing].slice(-deduplicationLimit),
        revision
      }).run(
        combined.length > 0
          ? confirm(listOn($.model.route), revision, combined)
          : Command.interrupt(ConfirmSweeps)
      )
    },
    ConfirmedSweeps: ($, { revision, entries }) => {
      if (revision !== $.model.revision) {
        return $.model
      }

      if (!AsyncResult.isSuccess($.queries.todos) || $.queries.todos.waiting) {
        return $.evolve({ pending: [] })
      }

      const present = new Set(todosIn($.queries.todos).map((row) => row.id))

      const cleared = entries.filter(
        (entry) =>
          entry.change === "cleared" &&
          $.model.pending.includes(entry.todoId) &&
          !present.has(entry.todoId)
      )

      const unique = [...new Map(cleared.map((entry) => [entry.todoId, entry])).values()]
      const step = $.evolve({ pending: [] })

      if (unique.length === 0) {
        return step
      }

      const titles = unique
        .slice(0, 2)
        .map((entry) => entry.title)
        .join(", ")

      // One sweep slot avoids a stack of notices and never replaces an Add toast.
      return step.send(ToastProvider, {
        _tag: "RequestedAdd",
        toast: {
          id: "swept-away",
          type: "success",
          title:
            "swept away " + titles + (unique.length > 2 ? ` and ${unique.length - 2} more` : "")
        }
      })
    }
  }
})
