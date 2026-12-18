import { HowItWorks } from "./learning/view.ts"
import { casesLesson } from "./learning/labs.ts"
// App-authored screen states, mounted with the installed BrowserCase API.
import { Effect, Layer, Schema } from "effect"
import { BrowserCase } from "effect/ui/html/testing"
import { BrowserHost, Html } from "effect/ui/html"
import { Router } from "effect/ui"
import { DevTools } from "@effect/ui-devtools"
import { mountAtomExample } from "./atom-example.ts"
import { EventLogLab } from "./eventlog.ts"
import { HandoffLab } from "./notify.ts"
import { ChaosApplication } from "./chaos.ts"
import { AppRoute } from "./logic.ts"
import { AppNavigation } from "./app-navigation.ts"
import { caseMode } from "./navigation.ts"
import type { Destination } from "./navigation.ts"
import { caseCatalog, caseGroups } from "./case-catalog.ts"
import { cases } from "./web.cases.ts"

const CasesHeading = Html.component({
  name: "CasesHeading",
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.header(
      AppNavigation(h, { props: { page: "gallery" } }),
      h.h1("Cases"),
      h.p(
        "Each case shows Todos in one starting state. Changes here won’t save. Use Todos to try the full flow."
      ),
      h.p
        .class("cases-explainer")
        .children("Open a case to inspect it. The interactive labs have their own pages above."),
      HowItWorks(h, { props: casesLesson })
    )
})

// One scoped entry is also exercised as its actual built browser bundle offline.
type Mode = Exclude<Destination, "todos" | "docs">

const main = (gallery: HTMLElement, mode: Mode) => {
  if (mode === "eventlog") {
    document.body.classList.add("eventlog-page")
    gallery.classList.add("eventlog-host")

    return BrowserHost.mount(EventLogLab, {}, gallery).pipe(Layer.launch)
  }

  if (mode === "handoff") {
    gallery.classList.add("lab-host")

    return BrowserHost.mount(HandoffLab, {}, gallery).pipe(Layer.launch)
  }

  if (mode === "atoms") {
    gallery.classList.add("lab-host")

    return mountAtomExample(gallery).pipe(Effect.provide(Router.memory({ routes: AppRoute })))
  }

  if (mode === "chaos") {
    gallery.classList.add("lab-host")

    return BrowserHost.mount(ChaosApplication, {}, gallery).pipe(
      Layer.provide(Router.memory({ routes: AppRoute })),
      Layer.provide(DevTools.layer({ position: "BottomRight" })),
      Layer.launch
    )
  }

  return Effect.gen(function* () {
    const nav = document.createElement("div")
    nav.className = "case-navigation"
    gallery.before(nav)
    yield* BrowserHost.mountEffect(CasesHeading, {}, nav)

    for (const group of caseGroups) {
      const section = gallery.appendChild(document.createElement("section"))
      section.className = "case-group"
      section.setAttribute("aria-label", group.title)
      section.appendChild(document.createElement("h2")).textContent = group.title
      section.appendChild(document.createElement("p")).textContent = group.description
      const list = section.appendChild(document.createElement("div"))
      list.className = "case-list"

      for (const key of Object.keys(caseCatalog) as Array<keyof typeof cases>) {
        const info = caseCatalog[key]

        if (info.group !== group.id) {
          continue
        }

        const frame = list.appendChild(document.createElement("details"))
        frame.className = "case-card"
        frame.dataset.case = key
        frame.open = key === "empty"
        const summary = frame.appendChild(document.createElement("summary"))
        summary.appendChild(document.createElement("h3")).textContent = info.label
        const description = summary.appendChild(document.createElement("span"))
        description.className = "case-description"
        description.textContent = info.description
        const view = frame.appendChild(document.createElement("div"))
        view.className = "case-view"
        const source = view.appendChild(document.createElement("p"))
        source.className = "case-source"
        source.textContent = ("domain" in info ? "In-memory domain" : "Controlled fixture") + " · "
        source.appendChild(document.createElement("code")).textContent = cases[key].name
        yield* BrowserCase.mount(cases[key], view.appendChild(document.createElement("div")))
      }
    }

    return yield* Effect.never
  }).pipe(Effect.scoped)
}

const search = new URLSearchParams(window.location.search)
const mode = caseMode(search)

export const runningCases = main(document.getElementById("cases")!, mode).pipe(
  Effect.provide(Router.memory({ routes: AppRoute })),
  Effect.runFork
)
