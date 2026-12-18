// Stories check examples. This checks the rules, for inputs nobody wrote down:
//
//   Proved    a theorem prover (Z3) found no state or input that breaks it
//   Checked   no sequence of commands that was tried breaks it
//   Reached   something that must be possible is
//
// `pnpm prove` prints the report.
import { model as verifyModel, render as renderReport } from "@alchemy.run/domain/Verify"
import { NodeServices } from "@effect/platform-node"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { TodosApi } from "../src/Todos.api.ts"
import { Todos } from "../src/Todos.model.ts"
import { modelStory } from "../src/testing.ts"

it.effect(
  "the todos keep their rules",
  () =>
    verifyModel(Todos, {
      apis: [TodosApi],
      // Replays what the search finds on the real model, to check it read it right.
      story: modelStory(),
      // A hand-over takes three: add, offer, take.
      depth: 3,
      // More branches now include list membership and two move destinations.
      budget: 1_000_000,
      // No quietly settling for less: these fail the test unless fully proved.
      require: {
        proved: [
          "Todo.AListedOwnerBelongsToTheList",
          "Todo.AnOfferTargetsAListMember",
          "Todo.OnlyMoveChangesTheList",
          "Todo.AnOfferKeepsItsList",
          "Todo.AListedTodoHasATitle",
          "Todo.ARemovedTodoStaysRemoved",
          "Todo.ATitleNeverChanges",
          "Todo.ANewTodoStartsUnticked",
          "Todo.OnlyMarkTodoTicks",
          "Todo.MarkTodoDoesWhatItSays",
          "Todo.ClearingSparesUntickedTodos",
          "Todo.NobodyIsOfferedTheirOwnTodo",
          "Todo.AnOfferedTodoIsUnticked",
          "Todo.OnlyAHandOverChangesTheOwner",
          "Todo.AnOfferedTodoStaysPut"
        ]
      },
      // No quietly weakening a rule either: this file remembers how each one reads.
      lock: "./Todos.lock.json"
    }).pipe(
      // Write the proof report to stdout even when the test captures Effect Console.
      Effect.tap((report) => Effect.sync(() => process.stdout.write(renderReport(report) + "\n"))),
      Effect.provide(NodeServices.layer)
    ),
  1_800_000
)
