// Terminal entry point: run the app and connect it to the server.
import { NodeRuntime } from "@effect/platform-node"
import { layer as headlessDevTools } from "@effect/ui-devtools/DevToolsHeadless"
import { OpenTuiHost } from "@effect/ui-opentui"
import { Effect, Layer } from "effect"
import { Router } from "effect/ui"
import { actorFromEnv, connectUiFromEnv } from "./connect.ts"
import { AppRoute } from "./logic.ts"
import { TuiTodos } from "./tui.ts"

// You're TODO_ACTOR, or your login name.
// A TODO_ACTOR that isn't a name stops it here.
const props = Effect.gen(function* () {
  return { ...(yield* Router.props(AppRoute)), me: yield* actorFromEnv }
}).pipe(Effect.orDie)

OpenTuiHost.run(TuiTodos, props).pipe(
  Effect.provide(
    Layer.mergeAll(
      // No address bar here: the page is kept in memory.
      Router.memory({ routes: AppRoute }),
      connectUiFromEnv("terminal"),
      // Send the terminal log to pnpm devtools when running.
      headlessDevTools()
    )
  ),
  NodeRuntime.runMain
)
