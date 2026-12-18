// Browser-only routing edge. The typed route remains the source of tab state.
import { Layer } from "effect"
import { BrowserRouter } from "effect/ui/html"
import { AppRoute } from "./logic.ts"

export const BrowserRouting = Layer.suspend(() => {
  const url = new URL(window.location.href)

  if (url.pathname === "/" && (url.hash === "#/" || url.hash === "#/history")) {
    // An explicit query tab, even an invalid one, takes precedence over an old link.
    if (!url.searchParams.has("tab") && url.hash === "#/history") {
      url.searchParams.set("tab", "history")
    }

    url.hash = ""
    window.history.replaceState(window.history.state, "", url)
  }

  return BrowserRouter.layer({ routes: AppRoute })
})
