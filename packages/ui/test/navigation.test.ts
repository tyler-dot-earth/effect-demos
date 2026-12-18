// @vitest-environment happy-dom
import { assert, it } from "@effect/vitest"
import { vi } from "vitest"
import { Effect } from "effect"
import { Router } from "effect/ui"
import { BrowserHost } from "effect/ui/html"
import { AppNavigation } from "../src/app-navigation.ts"
import { AppRoute } from "../src/logic.ts"
import { caseMode, destinations, destinationHref, returnContext } from "../src/navigation.ts"

for (const entry of destinations.filter((entry) => entry.id !== "docs")) {
  it.live(`marks ${entry.label} consistently without inferring identity from pathname`, () =>
    Effect.gen(function* () {
      window.history.replaceState(null, "", "/index.html?as=sam&tab=history&secret=no")
      const root = document.createElement("div")
      document.body.append(root)
      yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
      yield* BrowserHost.mountEffect(AppNavigation, { page: entry.id }, root)
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.strictEqual(
            root.querySelector('a[aria-current="page"]')!.textContent.trim(),
            entry.label
          )
          const todos = root.querySelector('a[aria-label="Todos"]')!
          assert.strictEqual(todos.getAttribute("href"), "/?as=sam&tab=history")
        })
      )
      assert.strictEqual(document.title, entry.label + " · effect todos")
      assert.strictEqual(root.querySelectorAll("a").length, destinations.length)
      assert.strictEqual(root.querySelector('a[href="/docs"]')!.getAttribute("target"), "_blank")
      assert.notInclude(root.innerHTML, "secret")
    }).pipe(
      Effect.scoped,
      Effect.provide(Router.memory({ routes: AppRoute, url: "http://localhost/?tab=history" }))
    )
  )
}

it("carries only validated actor and tab, with one mode selection", () => {
  assert.strictEqual(
    destinationHref(
      "todos",
      returnContext(new URLSearchParams("as=SAM&tab=history&commandId=secret"))
    ),
    "/?as=SAM&tab=history"
  )
  assert.strictEqual(
    destinationHref("todos", returnContext(new URLSearchParams("as=&tab=other"))),
    "/"
  )
  assert.strictEqual(
    destinationHref("todos", returnContext(new URLSearchParams("as=Sam%20%26%20Jo&tab=history"))),
    "/?as=Sam+%26+Jo&tab=history"
  )
  assert.strictEqual(
    destinationHref(
      "todos",
      returnContext(new URLSearchParams({ as: "x".repeat(33), tab: "history" }))
    ),
    "/?tab=history"
  )
  assert.strictEqual(caseMode(new URLSearchParams("eventlog=1&chaos=1")), "eventlog")
})
