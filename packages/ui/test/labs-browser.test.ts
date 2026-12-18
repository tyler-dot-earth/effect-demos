// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"disableCSSFileLoading":true,"disableJavaScriptFileLoading":true,"disableJavaScriptEvaluation":true,"handleDisabledFileLoadingAsSuccess":true}}
import { expectLesson } from "./learning-assertions.ts"
import { casesLesson, handoffsLesson, eventlogLesson } from "../src/learning/labs.ts"
import { elementOf } from "./dom.ts"
import { assert, it } from "@effect/vitest"
import { afterEach, beforeEach, vi } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { Effect, Fiber } from "effect"
import { HtmlLocator } from "effect/ui/html/testing"
import { buildWeb } from "../src/build-web.ts"

let requests = 0

beforeEach(() => {
  requests = 0
  document.body.className = ""
  document.body.innerHTML = '<div id="cases"></div>'

  for (const name of ["fetch", "WebSocket", "XMLHttpRequest"]) {
    function rejectNetwork() {
      requests++
      throw new Error("offline lab attempted " + name)
    }

    vi.stubGlobal(name, rejectNetwork)
  }
})

afterEach(() => vi.unstubAllGlobals())

const wait = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 2000 }))

const pages = {
  handoff: { title: "Handoffs", lesson: handoffsLesson },
  gallery: { title: "Cases", lesson: casesLesson },
  eventlog: { title: "Offline drafts", lesson: eventlogLesson }
}

const mount = (entry: keyof typeof pages) =>
  Effect.gen(function* () {
    const { title, lesson } = pages[entry]

    window.history.replaceState(null, "", "/cases?" + entry + "=1")
    const directory = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "offline-lab-")))
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => rm(directory, { recursive: true, force: true }))
    )
    yield* Effect.promise(() => buildWeb(directory))
    const built = createRequire(import.meta.url)(join(directory, "cases.js"))
    yield* Effect.addFinalizer(() => Fiber.interrupt(built.runningCases))
    const root = document.getElementById("cases")!
    yield* wait(() =>
      assert.strictEqual(
        document
          .querySelector('nav[aria-label="App navigation"] a[aria-current="page"]')
          ?.textContent?.trim(),
        title
      )
    )
    assert.strictEqual(document.title, title + " · effect todos")
    expectLesson(document, lesson)

    return root
  })

const click = (root: HTMLElement, name: string) =>
  HtmlLocator.click(HtmlLocator.getByRole(root, "button", { name }))

const inboxCounts = (root: HTMLElement, naive: number, keyed: number) => {
  assert.strictEqual(
    root.querySelector('[aria-label="Alex’s naive inbox"] h2')!.textContent,
    "Naive inbox: " + naive
  )
  assert.strictEqual(
    root.querySelector('[aria-label="Alex’s keyed inbox"] h2')!.textContent,
    "Keyed inbox: " + keyed
  )
}

it.live(
  "the built Handoffs page explains lost acknowledgment, retry and recorded replay with actual inboxes offline",
  () =>
    Effect.gen(function* () {
      const root = yield* mount("handoff")
      yield* wait(() => inboxCounts(root, 0, 0))
      assert.strictEqual(root.querySelector("h1")!.textContent, "Handoffs")
      click(root, "Send offer and lose reply")
      yield* wait(() => {
        inboxCounts(root, 1, 1)
        assert.include(
          root.querySelector(".handoff-result")!.textContent,
          "acknowledgment was lost"
        )
      })
      click(root, "Retry same send · offer 1")
      yield* wait(() => {
        inboxCounts(root, 2, 1)
        assert.include(
          root.querySelector(".handoff-result")!.textContent,
          "naive inbox kept 2 copies"
        )
      })
      click(root, "Replay recorded step · offer 1")
      yield* wait(() =>
        assert.include(
          root.querySelector(".handoff-result")!.textContent,
          "reused the recorded notification result"
        )
      )
      inboxCounts(root, 2, 1)
      click(root, "Accept offer 1")
      yield* wait(() =>
        assert.include(root.querySelector(".handoff-result")!.textContent, "Alex accepted")
      )
      elementOf(root.querySelector(".handoff-new"), HTMLDetailsElement).open = true
      click(root, "Send offer and lose reply")
      yield* wait(() => {
        inboxCounts(root, 3, 2)
        assert.exists(HtmlLocator.getByRole(root, "button", { name: "Retry same send · offer 2" }))
      })
      const current = root.querySelector(".handoff-offer")!
      assert.isTrue(
        Boolean(
          current.compareDocumentPosition(root.querySelector(".handoff-new")!) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
      )
      click(root, "Retry same send · offer 2")
      yield* wait(() => inboxCounts(root, 4, 2))
      assert.include(
        current.textContent,
        "This offer · 2 in the naive inbox · 1 in the keyed inbox"
      )
      click(root, "Reset notification lab")
      yield* wait(() => {
        inboxCounts(root, 0, 0)
        assert.strictEqual(root.querySelectorAll(".handoff-offer").length, 0)
      })
      assert.strictEqual(requests, 0)
    }).pipe(Effect.scoped)
)

const input = (root: HTMLElement, device: "laptop" | "phone") =>
  elementOf(
    HtmlLocator.getByRole(root, "textbox", { name: "Task title on " + device }),
    HTMLInputElement
  )

const checkbox = (root: HTMLElement, device: "laptop" | "phone") =>
  HtmlLocator.getByRole(root, "checkbox", { name: "Complete task on " + device })

const openAdvanced = (root: HTMLElement) => {
  elementOf(root.querySelector("details.ev-details"), HTMLDetailsElement).open = true
}

const ready = (root: HTMLElement) =>
  wait(() => assert.exists(HtmlLocator.getByRole(root, "button", { name: "Try example edits" })))

const enabled = (root: HTMLElement, name: string) =>
  wait(() =>
    assert.isFalse(
      elementOf(HtmlLocator.getByRole(root, "button", { name }), HTMLButtonElement).disabled
    )
  )

it.live(
  "the built EventLog first run shows accurate checkboxes, real edits and an immediate readable comparison",
  () =>
    Effect.gen(function* () {
      const root = yield* mount("eventlog")
      yield* ready(root)
      assert.strictEqual(checkbox(root, "laptop").getAttribute("aria-checked"), "false")
      assert.strictEqual(checkbox(root, "phone").getAttribute("aria-checked"), "false")
      assert.strictEqual(checkbox(root, "phone").textContent, "")
      assert.strictEqual(input(root, "laptop").value, "Buy milk")
      click(root, "Try example edits")
      yield* enabled(root, "Sync devices")
      assert.strictEqual(input(root, "laptop").value, "Oat milk")
      assert.strictEqual(input(root, "phone").value, "Buy milk")
      assert.strictEqual(checkbox(root, "phone").getAttribute("aria-checked"), "true")
      assert.strictEqual(checkbox(root, "phone").textContent, "✓")
      assert.strictEqual(checkbox(root, "laptop").getAttribute("aria-checked"), "false")
      assert.include(
        root.querySelector('[aria-label="Saved changes on laptop"]')!.textContent,
        "Renamed here"
      )
      click(root, "Sync devices")
      yield* enabled(root, "Sync again")
      const result = root.querySelector('[aria-label="Sync result"]')!
      assert.include(
        root.textContent,
        "Each device changed a different field, so merging kept both."
      )
      assert.isTrue(
        Boolean(
          result.compareDocumentPosition(root.querySelector(".ev-devices")!) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
      )
      assert.strictEqual(input(root, "phone").value, "Oat milk")
      assert.strictEqual(checkbox(root, "laptop").getAttribute("aria-checked"), "true")
      const outcome = root.querySelector('[aria-label="Field merge result"]')!.textContent
      click(root, "Sync again")
      yield* wait(() =>
        assert.include(root.querySelector(".ev-action")!.textContent, "No new entries this time")
      )
      assert.strictEqual(
        root.querySelector('[aria-label="Field merge result"]')!.textContent,
        outcome
      )
      click(root, "Reset experiment")
      yield* ready(root)
      assert.strictEqual(input(root, "laptop").value, "Buy milk")
      assert.strictEqual(checkbox(root, "phone").getAttribute("aria-checked"), "false")
      assert.strictEqual(checkbox(root, "phone").textContent, "")
      assert.isNull(root.querySelector('[aria-label="Sync result"]'))
      assert.strictEqual(requests, 0)
    }).pipe(Effect.scoped)
)

it.live(
  "unsaved or blank titles stay explicit and never sneak into Sync or disappear during another saved edit",
  () =>
    Effect.gen(function* () {
      const root = yield* mount("eventlog")
      yield* ready(root)
      HtmlLocator.type(input(root, "laptop"), "")
      assert.isTrue(
        elementOf(
          HtmlLocator.getByRole(root, "button", {
            name: "Save title on laptop"
          }),
          HTMLButtonElement
        ).disabled
      )
      yield* wait(() =>
        assert.include(root.textContent, "Enter a title with 1–80 characters before saving.")
      )
      HtmlLocator.type(input(root, "laptop"), "Unsaved milk")
      yield* wait(() =>
        assert.isTrue(
          elementOf(
            HtmlLocator.getByRole(root, "button", {
              name: "Try example edits"
            }),
            HTMLButtonElement
          ).disabled
        )
      )
      HtmlLocator.click(checkbox(root, "phone"))
      yield* wait(() =>
        assert.strictEqual(checkbox(root, "phone").getAttribute("aria-checked"), "true")
      )
      assert.strictEqual(input(root, "laptop").value, "Unsaved milk")
      assert.isTrue(
        elementOf(
          HtmlLocator.getByRole(root, "button", { name: "Sync devices" }),
          HTMLButtonElement
        ).disabled
      )
      click(root, "Discard edit on laptop")
      yield* wait(() => assert.strictEqual(input(root, "laptop").value, "Buy milk"))
      yield* enabled(root, "Sync devices")
      click(root, "Sync devices")
      yield* enabled(root, "Sync again")
      assert.include(
        root.querySelector('[aria-label="Sync result"]')!.textContent,
        "The completion change survived"
      )
      assert.notInclude(root.querySelector(".ev-action")!.textContent, "Both edits survived")
      HtmlLocator.type(input(root, "laptop"), "First saved title")
      yield* enabled(root, "Save title on laptop")
      click(root, "Save title on laptop")
      HtmlLocator.type(input(root, "laptop"), "Keep this newer draft")
      yield* enabled(root, "Save title on laptop")
      assert.strictEqual(input(root, "laptop").value, "Keep this newer draft")
      assert.isNull(root.querySelector('[aria-label="Sync result"]'))
      assert.strictEqual(requests, 0)
    }).pipe(Effect.scoped)
)

it.live(
  "conflicts and no-change exchanges have honest outcomes with collapsed technical detail",
  () =>
    Effect.gen(function* () {
      const root = yield* mount("eventlog")
      yield* ready(root)
      assert.isFalse(elementOf(root.querySelector("details.ev-details"), HTMLDetailsElement).open)
      openAdvanced(root)
      click(root, "Sync without example edits")
      yield* enabled(root, "Sync again")
      assert.include(root.querySelector(".ev-action .ev-step")!.textContent, "Already in sync")
      click(root, "Reset experiment")
      yield* ready(root)
      click(root, "Try example edits")
      yield* enabled(root, "Sync devices")
      click(root, "Sync devices")
      yield* enabled(root, "Sync again")
      assert.strictEqual(input(root, "phone").value, "Oat milk")
      openAdvanced(root)
      click(root, "Try a title conflict")
      yield* enabled(root, "Sync devices")
      assert.notStrictEqual(input(root, "laptop").value, "Oat milk")
      assert.notStrictEqual(input(root, "phone").value, "Oat milk")
      assert.notStrictEqual(input(root, "laptop").value, input(root, "phone").value)
      assert.isNull(root.querySelector('[aria-label="Sync result"]'))
      click(root, "phone batch first")
      click(root, "Sync devices")
      yield* enabled(root, "Sync again")
      assert.isNotNull(root.querySelector('[aria-label="Sync result"]'))
      assert.include(root.textContent, "The two titles can’t both fill one title field")
      assert.notInclude(root.querySelector(".ev-action")!.textContent, "Both edits survived")
      assert.strictEqual(input(root, "laptop").value, input(root, "phone").value)
      elementOf(root.querySelector("details.ev-details"), HTMLDetailsElement).open = false
      const sharedTitle = input(root, "laptop").value
      openAdvanced(root)
      click(root, "Try a title conflict")
      yield* enabled(root, "Sync devices")
      assert.notStrictEqual(input(root, "laptop").value, sharedTitle)
      assert.notStrictEqual(input(root, "phone").value, sharedTitle)
      click(root, "Sync devices")
      yield* enabled(root, "Sync again")
      assert.include(root.textContent, "The two titles can’t both fill one title field")
      assert.strictEqual(requests, 0)
    }).pipe(Effect.scoped)
)

it.live(
  "at 31 edits the pair cannot half-run and the final edit preserves an existing unsaved draft",
  () =>
    Effect.gen(function* () {
      const root = yield* mount("eventlog")
      yield* ready(root)

      for (let n = 0; n < 31; n++) {
        HtmlLocator.click(checkbox(root, "phone"))
        yield* wait(() =>
          assert.strictEqual(
            checkbox(root, "phone").getAttribute("aria-checked"),
            n % 2 === 0 ? "true" : "false"
          )
        )
        yield* wait(() =>
          assert.isFalse(elementOf(checkbox(root, "phone"), HTMLButtonElement).disabled)
        )
      }

      openAdvanced(root)
      assert.include(root.textContent, "31 of 32 edits")
      assert.isTrue(
        elementOf(
          HtmlLocator.getByRole(root, "button", {
            name: "Try a title conflict"
          }),
          HTMLButtonElement
        ).disabled
      )
      assert.include(root.textContent, "A title conflict needs two edit slots")
      HtmlLocator.type(input(root, "laptop"), "Keep this at the limit")
      HtmlLocator.click(checkbox(root, "phone"))
      yield* wait(() => assert.include(root.textContent, "32 of 32 edits"))
      assert.strictEqual(input(root, "laptop").value, "Keep this at the limit")
      assert.isTrue(input(root, "laptop").readOnly)
      assert.isTrue(input(root, "phone").readOnly)
      assert.isTrue(
        elementOf(
          HtmlLocator.getByRole(root, "button", {
            name: "Save title on laptop"
          }),
          HTMLButtonElement
        ).disabled
      )
      assert.strictEqual(requests, 0)
    }).pipe(Effect.scoped),
  15_000
)

it.live("the built Cases page shares navigation and mounts its cases with networking blocked", () =>
  Effect.gen(function* () {
    const root = yield* mount("gallery")
    assert.strictEqual(document.querySelectorAll('nav[aria-label="App navigation"] a').length, 7)
    assert.strictEqual(document.querySelector("h1")!.textContent, "Cases")
    assert.include(document.body.textContent, "Changes here won’t save")
    yield* wait(() => {
      assert.strictEqual(root.querySelectorAll(".case-group").length, 5)
      assert.strictEqual(root.querySelectorAll("details.case-card").length, 25)
    })
    const older = elementOf(root.querySelector('[data-case="moreHistory"]'), HTMLDetailsElement)
    older.open = true
    yield* wait(() => assert.exists(HtmlLocator.getByRole(older, "button", { name: "older" })))
    click(older, "older")
    yield* wait(() => assert.include(older.textContent, "alex added buy milk"))
    const empty = root.querySelector('[data-case="empty"]')!
    assert.exists(HtmlLocator.getByRole(empty, "textbox", { name: "New todo" }))
    assert.strictEqual(requests, 0)
  }).pipe(Effect.scoped)
)
