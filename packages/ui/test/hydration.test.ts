// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"disableCSSFileLoading":true,"disableJavaScriptFileLoading":true,"disableJavaScriptEvaluation":true,"handleDisabledFileLoadingAsSuccess":true}}
import { expectLesson } from "./learning-assertions.ts"
import { todosLesson } from "../src/learning/todos.ts"
import { URL as NodeURL } from "node:url"
import { elementOf } from "./dom.ts"
import { assert, it } from "@effect/vitest"
import { beforeEach, vi } from "vitest"
import { readFileSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer, Stream } from "effect"
import { MessageLog } from "effect/ui"
// Test the exact installed inspector history fold; application code uses public APIs only.
import { make as makeInspectorHistory } from "../../../node_modules/@effect/ui-devtools/dist/internal/history.js"
import { HtmlHydrate, HtmlServer, BrowserHost } from "effect/ui/html"
import { HtmlLocator } from "effect/ui/html/testing"
import { BrowserRouting } from "../src/browser-routing.ts"
import { BrowserConnection, WebApplication } from "../src/app.ts"
import { renderIndex } from "../src/prerender.ts"
import { JournalCapability } from "../src/drafts.ts"
import { UiInMemory } from "./in-memory.ts"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { Presence } from "@todos/presence/client.ts"
import type { connectUi } from "../src/connect.ts"
import { buildWeb } from "../src/build-web.ts"

const replay = {
  calls: [] as Array<unknown>,
  todoGate: undefined as Promise<void> | undefined,
  releaseTodos: undefined as (() => void) | undefined,
  writes: 0,
  dropReply: false,
  todoGates: {} as Record<string, Promise<void> | undefined>,
  active: {} as Record<string, number>
}

const counts = { connections: 0, todos: 0, presence: 0 }

const observedConnection: typeof connectUi = (_origin, surface, actor) => {
  counts.connections++
  const backend = UiInMemory(surface, actor)

  type Client = (typeof TodosApi.Client)["Service"]

  const observed = Layer.effect(
    TodosApi.Client,
    Effect.map(TodosApi.Client, (client) => ({
      ...client,
      AddTodo: (...args: Parameters<Client["AddTodo"]>) =>
        Effect.gen(function* () {
          replay.writes++
          replay.calls.push(args)
          const receipt = yield* client.AddTodo(...args)

          if (replay.dropReply) {
            replay.dropReply = false

            return yield* Effect.die("offline test drops the committed reply")
          }

          return receipt
        }),
      MarkTodo: (...args: Parameters<Client["MarkTodo"]>) =>
        Effect.suspend(() => {
          replay.writes++

          return client.MarkTodo(...args)
        }),
      TodoList: {
        ...client.TodoList,
        snapshot: (...args: Parameters<Client["TodoList"]["snapshot"]>) =>
          Effect.promise(
            () => replay.todoGates[args[0]] ?? replay.todoGate ?? Promise.resolve()
          ).pipe(Effect.andThen(client.TodoList.snapshot(...args))),
        watch: (...args: Parameters<Client["TodoList"]["watch"]>) =>
          Stream.suspend(() => {
            counts.todos++
            const key = args[0]
            replay.active[key] = (replay.active[key] ?? 0) + 1
            const live = client.TodoList.watch(...args)
            const gate = replay.todoGates[key] ?? replay.todoGate

            return (
              gate
                ? Stream.concat(
                    Stream.fromEffect(Effect.promise(() => gate)).pipe(Stream.drain),
                    live
                  )
                : live
            ).pipe(
              Stream.ensuring(
                Effect.sync(() => {
                  const active = replay.active[key]
                  assert.isDefined(active)
                  assert.isAbove(active, 0)
                  replay.active[key] = active - 1
                })
              )
            )
          })
      }
    }))
  ).pipe(Layer.provideMerge(backend))

  return Layer.effect(
    Presence,
    Effect.map(Presence, (presence) => ({
      watching: Stream.suspend(() => {
        counts.presence++

        return presence.watching
      })
    }))
  ).pipe(Layer.provideMerge(observed))
}

const browser = Layer.merge(BrowserRouting, Layer.succeed(BrowserConnection, observedConnection))

const template = readFileSync(new NodeURL("../index.html", import.meta.url), "utf8")

beforeEach(() => {
  counts.connections = counts.todos = counts.presence = 0
  replay.todoGate = undefined
  replay.releaseTodos = undefined
  replay.calls = []
  replay.writes = 0
  replay.dropReply = false
  replay.todoGates = {}
  replay.active = {}
  document.head.innerHTML = ""
  document.body.innerHTML = ""
  window.history.replaceState(null, "", "/")
})

it.effect("prerenders the meaningful shell with safe, visitor-independent state", () =>
  Effect.gen(function* () {
    window.history.replaceState(null, "", "/?as=private-visitor&tab=history")
    const html = yield* renderIndex(template)
    const page = new DOMParser().parseFromString(html, "text/html")
    const heading = page.querySelector("h1")!
    const link = page.querySelector('a[href="/docs"]')!
    assert.strictEqual(heading.textContent, "effect todos")
    assert.strictEqual(page.querySelectorAll('a[href="/docs"]').length, 1)
    assert.strictEqual(link.closest("header"), heading.parentElement)
    assert.strictEqual(link.getAttribute("target"), "_blank")
    const teaching = page.querySelector("[data-lesson=todos]")!
    assert.exists(teaching)
    assert.include(teaching.textContent, todosLesson.lead)
    assert.isFalse(teaching.hasAttribute("open"))
    const state = JSON.parse(page.querySelector("#state")!.textContent)
    assert.strictEqual(state["~static"], true)
    assert.deepStrictEqual(state["~query"], {})
    assert.strictEqual(state["/WebApplication"], null)
    assert.notInclude(html, "private-visitor")
    assert.deepStrictEqual(counts, { connections: 0, todos: 0, presence: 0 })
  })
)

it("publishes prerendered HTML and both real bundles through the repo build", async () => {
  const directory = await mkdtemp(join(tmpdir(), "effect-demos-web-"))

  try {
    await buildWeb(directory)
    const html = await readFile(join(directory, "index.html"), "utf8")
    assert.match(html, /<h1[^>]*>effect todos<\/h1>/)
    assert.strictEqual((html.match(/href="\/docs"/g) ?? []).length, 1)
    assert.match(html, /type="application\/json" id="state"/)
    assert.include(
      await readFile(join(directory, "web.js"), "utf8"),
      "Missing prerendered app state"
    )
    assert.isAbove((await readFile(join(directory, "cases.js"))).length, 1000)
    assert.match(html, /src="\/web.js\?v=[^"]+" integrity="sha384-[^"]+"/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

const install = (html: string) => {
  const parsed = new DOMParser().parseFromString(html, "text/html")
  parsed.querySelectorAll("link,script[type=module]").forEach((element) => element.remove())
  document.head.innerHTML = parsed.head.innerHTML
  document.body.innerHTML = parsed.body.innerHTML

  return {
    container: document.getElementById("app")!,
    state: JSON.parse(document.getElementById("state")!.textContent)
  }
}

for (const [search, page] of [
  ["?as=sam&list=work", "todos"],
  ["?as=sam&list=work&tab=history", "history"],
  ["?as=sam&list=invalid&tab=history", "history"],
  ["?as=sam&list=work#/history", "history"],
  ["?as=hydration-user", "todos"],
  ["?as=hydration-user&tab=history", "history"],
  ["?as=hydration-user&tab=invalid&keep=yes", "todos"],
  ["?as=hydration-user&tab=", "todos"],
  ["?as=hydration-user&keep=yes#/history", "history"],
  ["?as=hydration-user&keep=yes#/", "todos"],
  ["?as=hydration-user&tab=history#/", "history"],
  ["?as=hydration-user&tab=todos#/history", "todos"],
  ["?as=hydration-user&tab=invalid#/history", "todos"],
  ["?as=hydration-user&tab=#/history", "todos"],
  ["?as=hydration-user&tab=history#note", "history"],
  ["?as=hydration-user#/unknown", "todos"]
] as const) {
  it.live("adopts shell nodes and opens the typed query route " + search, () => {
    window.history.replaceState(null, "", "/" + search)
    const expectedActor = new URLSearchParams(search.split("#")[0]).get("as")!
    const length = window.history.length
    const hash = new URL(window.location.href).hash

    return Effect.gen(function* () {
      const { container, state } = install(yield* renderIndex(template))
      const heading = container.querySelector("h1")!
      const link = container.querySelector('a[href="/docs"]')!
      const root = yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state)
      yield* root.adopted
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.include(container.textContent, "you're " + expectedActor)
        })
      )
      assert.strictEqual(container.querySelector("h1"), heading)
      assert.strictEqual(container.querySelector('a[href="/docs"]'), link)
      assert.strictEqual(container.querySelectorAll('a[href="/docs"]').length, 1)
      assert.strictEqual(new URLSearchParams(window.location.search).get("as"), expectedActor)
      assert.strictEqual(
        new URLSearchParams(window.location.search).get("tab"),
        page === "history" ? "history" : null
      )
      assert.strictEqual(window.location.hash, hash === "#/" || hash === "#/history" ? "" : hash)
      assert.strictEqual(window.history.length, length)

      if (search.includes("keep=yes")) {
        assert.strictEqual(new URLSearchParams(window.location.search).get("keep"), "yes")
      }

      assert.include(link.getAttribute("rel"), "noopener")
      assert.strictEqual(
        HtmlLocator.getByRole(container, "tab", { name: page }).getAttribute("aria-selected"),
        "true"
      )
      assert.deepStrictEqual(counts, { connections: 1, todos: 1, presence: 1 })
    }).pipe(Effect.scoped, Effect.provide(browser))
  })
}

it.live(
  "hydrates into working query navigation, Add, toast, checkbox, and history controls",
  () => {
    window.history.replaceState(null, "", "/?as=hydration-user&tab=history")

    return Effect.gen(function* () {
      const { container, state } = install(yield* renderIndex(template))
      // Exercise the same Layer API as the real browser entry.
      const teaching = container.querySelector("[data-lesson=todos]")!
      yield* Layer.build(HtmlHydrate.hydrate(WebApplication, {}, container, state))
      assert.strictEqual(container.querySelector("[data-lesson=todos]"), teaching)
      expectLesson(container, todosLesson)
      yield* Effect.promise(() =>
        vi.waitFor(() => assert.include(container.textContent, "you're hydration-user"))
      )
      assert.strictEqual(
        HtmlLocator.getByRole(container, "tab", { name: "history" }).getAttribute("aria-selected"),
        "true"
      )
      HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "todos" }))
      yield* Effect.promise(() =>
        vi.waitFor(() =>
          assert.strictEqual(new URLSearchParams(window.location.search).has("tab"), false)
        )
      )

      const input = elementOf(
        HtmlLocator.getByRole(container, "textbox", {
          name: "New todo"
        }),
        HTMLInputElement
      )

      HtmlLocator.type(input, "hydrated todo")
      HtmlLocator.submit(input.closest("form")!)
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.strictEqual(
            HtmlLocator.queryAllByRole(container, "checkbox", { name: "hydrated todo" }).length,
            1
          )
          assert.strictEqual(
            HtmlLocator.queryAllByRole(container, "dialog", { name: "added hydrated todo" }).length,
            1
          )
        })
      )
      HtmlLocator.click(HtmlLocator.getByRole(container, "checkbox", { name: "hydrated todo" }))
      yield* Effect.promise(() =>
        vi.waitFor(() =>
          assert.strictEqual(
            HtmlLocator.getByRole(container, "checkbox").getAttribute("aria-checked"),
            "true"
          )
        )
      )
      HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "history" }))
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.strictEqual(new URLSearchParams(window.location.search).get("tab"), "history")
          assert.include(container.textContent, "hydration-user added hydrated todo")
        })
      )
      assert.strictEqual(container.querySelectorAll('a[href="/docs"]').length, 1)
      assert.strictEqual(document.title, "Todos · effect todos")
      assert.strictEqual(counts.connections, 1)
      assert.strictEqual(counts.presence, 1)
    }).pipe(Effect.scoped, Effect.provide(browser))
  }
)

it("escapes serialized hydration state instead of injecting another script", () => {
  const payload = { "/test": { text: "</script><script>bad()</script>" } }
  const embedded = HtmlServer.serializeState(payload)

  const parsed = new DOMParser().parseFromString(
    '<script type="application/json">' + embedded + "</script>",
    "text/html"
  )

  assert.strictEqual(parsed.querySelectorAll("script").length, 1)
  assert.deepStrictEqual(JSON.parse(parsed.querySelector("script")!.textContent), payload)
})

it.live(
  "paints recorded loading, presence and populated frames without rebuilding live services",
  () => {
    window.history.replaceState(null, "", "/?as=offline-replay")
    replay.todoGate = new Promise<void>((resolve) => {
      replay.releaseTodos = resolve
    })

    return Effect.gen(function* () {
      const history = makeInspectorHistory(1000)
      const entries: Array<MessageLog.Entry> = []
      let controlled: BrowserHost.Controllable | undefined

      const log: MessageLog.MessageLog = {
        enabled: true,
        record: (entry) => {
          entries.push(entry)
          history.record(entry)
        }
      }

      const { container, state } = install(yield* renderIndex(template))
      const sibling = container.nextElementSibling
      const heading = container.querySelector("h1")!
      const docs = container.querySelector('a[href="/docs"]')!

      const root = yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state).pipe(
        Effect.provideService(MessageLog.MessageLog, log),
        Effect.provideService(BrowserHost.Controllables, {
          register: (value) => {
            controlled = value

            return () => {
              controlled = undefined
            }
          }
        })
      )

      yield* root.adopted
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.include(container.textContent, "watching now: 1 web")
          assert.include(container.textContent, "loading todos…")
          assert.isFunction(replay.releaseTodos)
        })
      )

      const initial = entries.find(
        (entry) => entry._tag === "Mounted" && entry.path.endsWith("/TodoApp[]")
      )!.seq

      const loading = entries.at(-1)!.seq
      replay.releaseTodos!()
      yield* Effect.promise(() =>
        vi.waitFor(() => assert.notInclude(container.textContent, "loading todos…"))
      )

      const add = (title: string) =>
        Effect.gen(function* () {
          const input = elementOf(
            HtmlLocator.getByRole(container, "textbox", {
              name: "New todo"
            }),
            HTMLInputElement
          )

          HtmlLocator.type(input, title)
          HtmlLocator.submit(input.closest("form")!)
          yield* Effect.promise(() =>
            vi.waitFor(() =>
              assert.strictEqual(
                HtmlLocator.queryAllByRole(container, "checkbox", { name: title }).length,
                1
              )
            )
          )

          const query = entries
            .filter((entry) => entry._tag === "QueryChanged" && entry.name === "todos")
            .at(-1)!

          return query.seq
        })

      const first = yield* add("offline first")
      const second = yield* add("offline second")
      assert.isBelow(first, second)
      HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "history" }))
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.strictEqual(new URLSearchParams(window.location.search).get("tab"), "history")
          assert.include(container.textContent, "offline-replay added offline second")
          assert.strictEqual(
            container.querySelectorAll('[role="tabpanel"][data-starting-style]').length,
            0
          )
        })
      )
      const liveCounts = { ...counts }
      const writes = replay.writes
      const logSize = entries.length

      for (const [seq, titles] of [
        [initial, []],
        [loading, []],
        [first, ["offline first"]],
        [second, ["offline first", "offline second"]],
        [first, ["offline first"]]
      ] as const) {
        const frame = history.at(controlled!.session, seq)!
        assert.isFunction(frame)
        const painted = yield* controlled!.pause(frame)
        // This is the real BrowserHost frozen copy used by the pinned inspector.
        const copy = container.nextElementSibling!
        assert.deepStrictEqual(painted.fallbacks, [])
        assert.deepStrictEqual(painted.fellBack, [])
        // Kit DOM mounts have no paint callback; their declarative UI is still drawn.
        assert.isTrue(
          painted.skipped.every((path) => /\/(Tabs|ToastProvider|Checkbox)\[[^\]]*\]$/.test(path))
        )
        assert.strictEqual(copy.textContent.includes("watching now: 1 web"), seq !== initial)
        assert.notInclude(copy.textContent, "connecting…")
        assert.strictEqual(
          copy.textContent.includes("loading todos…"),
          seq === initial || seq === loading
        )
        assert.deepStrictEqual(
          Array.from(copy.querySelectorAll('[role="checkbox"]')).map((node) =>
            HtmlLocator.nameOf(copy, node)
          ),
          [...titles]
        )
        assert.strictEqual(container.style.display, "none")
        assert.strictEqual(new URLSearchParams(window.location.search).get("tab"), "history")
        // A painted frame has no handlers, even if synthetic input bypasses inertness.
        const checkbox = copy.querySelector('[role="checkbox"]')

        if (checkbox) {
          checkbox.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))
        }

        yield* Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              setTimeout(resolve, 0)
            })
        )
        assert.deepStrictEqual(counts, liveCounts)
        assert.strictEqual(replay.writes, writes)
        assert.strictEqual(entries.length, logSize)
      }

      yield* controlled!.resume
      assert.notStrictEqual(container.style.display, "none")
      assert.strictEqual(container.nextElementSibling, sibling)
      assert.strictEqual(container.querySelector("h1"), heading)
      assert.strictEqual(container.querySelector('a[href="/docs"]'), docs)
      assert.strictEqual(
        HtmlLocator.getByRole(container, "tab", { name: "history" }).getAttribute("aria-selected"),
        "true"
      )
      assert.strictEqual(new URLSearchParams(window.location.search).get("tab"), "history")
      // Resume reconnects neither the backend nor either stream.
      assert.deepStrictEqual(counts, liveCounts)
      assert.strictEqual(replay.writes, writes)
      HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "todos" }))
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 2)
          assert.strictEqual(new URLSearchParams(window.location.search).has("tab"), false)
        })
      )
      HtmlLocator.click(HtmlLocator.getByRole(container, "checkbox", { name: "offline first" }))
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.strictEqual(
            HtmlLocator.getByRole(container, "checkbox", { name: "offline first" }).getAttribute(
              "aria-checked"
            ),
            "true"
          )
          assert.strictEqual(replay.writes, writes + 1)
        })
      )
    }).pipe(Effect.scoped, Effect.provide(browser))
  }
)

it.live("pushes tab history while preserving actor, extras, draft and an uncertain Add", () => {
  window.history.pushState(null, "", "/?as=sam&keep=blue&tag=a&tag=b#note")

  return Effect.gen(function* () {
    const { container, state } = install(yield* renderIndex(template))
    const root = yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state)
    yield* root.adopted
    yield* Effect.promise(() =>
      vi.waitFor(() => assert.include(container.textContent, "you're sam"))
    )
    const start = window.history.length

    const input = elementOf(
      HtmlLocator.getByRole(container, "textbox", {
        name: "New todo"
      }),
      HTMLInputElement
    )

    replay.dropReply = true
    HtmlLocator.type(input, "uncertain offline")
    HtmlLocator.submit(input.closest("form")!)
    yield* Effect.promise(() =>
      vi.waitFor(() => {
        assert.strictEqual(
          HtmlLocator.queryAllByRole(container, "button", { name: "retry add: uncertain offline" })
            .length,
          1
        )
      })
    )
    HtmlLocator.type(input, "keep this draft")
    const nav = container.querySelector('nav[aria-label="App navigation"]')!
    const current = nav.querySelector('a[aria-current="page"]')!
    const click = new MouseEvent("click", { bubbles: true, cancelable: true })
    current.dispatchEvent(click)
    assert.strictEqual(click.defaultPrevented, true)
    yield* Effect.promise(() =>
      vi.waitFor(() => {
        assert.strictEqual(input.value, "keep this draft")
        assert.strictEqual(nav.querySelector('a[aria-current="page"]'), current)
      })
    )

    for (const link of nav.querySelectorAll("a:not([aria-current])")) {
      assert.strictEqual(link.getAttribute("target"), "_blank")
      assert.include(link.getAttribute("rel"), "noopener")
    }

    const check = (page: "todos" | "history") => {
      assert.strictEqual(
        HtmlLocator.getByRole(container, "tab", { name: page }).getAttribute("aria-selected"),
        "true"
      )
      const params = new URLSearchParams(window.location.search)
      assert.strictEqual(params.get("as"), "sam")
      assert.strictEqual(params.get("keep"), "blue")
      assert.deepStrictEqual(params.getAll("tag"), ["a", "b"])
      assert.strictEqual(params.get("tab"), page === "history" ? "history" : null)
      assert.strictEqual(window.location.hash, "#note")

      const returnLink = new URL(
        nav.querySelector('a[href*="chaos=1"]')!.getAttribute("href")!,
        window.location.origin
      )

      assert.strictEqual(returnLink.searchParams.get("tab"), page === "history" ? "history" : null)
      assert.strictEqual(returnLink.searchParams.get("as"), "sam")
      assert.include(container.textContent, "you're sam")
    }

    HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "history" }))
    yield* Effect.promise(() => vi.waitFor(() => check("history")))
    yield* Effect.promise(() =>
      vi.waitFor(() =>
        assert.strictEqual(
          new URL(
            nav.querySelector('a[href*="chaos=1"]')!.getAttribute("href")!,
            window.location.origin
          ).searchParams.get("tab"),
          "history"
        )
      )
    )
    assert.strictEqual(window.history.length, start + 1)
    HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "history" }))
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 0)
        })
    )
    assert.strictEqual(window.history.length, start + 1)
    window.history.back()
    yield* Effect.promise(() => vi.waitFor(() => check("todos")))
    assert.strictEqual(
      elementOf(HtmlLocator.getByRole(container, "textbox", { name: "New todo" }), HTMLInputElement)
        .value,
      "keep this draft"
    )
    assert.strictEqual(
      HtmlLocator.queryAllByRole(container, "button", { name: "retry add: uncertain offline" })
        .length,
      1
    )
    window.history.forward()
    yield* Effect.promise(() => vi.waitFor(() => check("history")))
    HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "todos" }))
    yield* Effect.promise(() => vi.waitFor(() => check("todos")))
    assert.strictEqual(
      elementOf(HtmlLocator.getByRole(container, "textbox", { name: "New todo" }), HTMLInputElement)
        .value,
      "keep this draft"
    )
    assert.strictEqual(
      HtmlLocator.queryAllByRole(container, "button", { name: "retry add: uncertain offline" })
        .length,
      1
    )
    HtmlLocator.click(
      HtmlLocator.getByRole(container, "button", { name: "retry add: uncertain offline" })
    )
    yield* Effect.promise(() => vi.waitFor(() => assert.strictEqual(replay.writes, 2)))
    assert.deepStrictEqual(replay.calls[0], replay.calls[1])
    assert.strictEqual(
      elementOf(HtmlLocator.getByRole(container, "textbox", { name: "New todo" }), HTMLInputElement)
        .value,
      "keep this draft"
    )
    assert.deepStrictEqual(counts, { connections: 1, todos: 1, presence: 1 })
  }).pipe(Effect.scoped, Effect.provide(browser))
})

it.live("boots the same direct history URL again in a fresh hydrated document", () => {
  window.history.replaceState(null, "", "/?as=sam&tab=history&keep=yes")

  const boot = Effect.gen(function* () {
    const { container, state } = install(yield* renderIndex(template))
    const root = yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state)
    yield* root.adopted
    yield* Effect.promise(() =>
      vi.waitFor(() => {
        assert.include(container.textContent, "you're sam")
        assert.strictEqual(
          HtmlLocator.getByRole(container, "tab", { name: "history" }).getAttribute(
            "aria-selected"
          ),
          "true"
        )
      })
    )
    assert.strictEqual(new URLSearchParams(window.location.search).get("keep"), "yes")
  }).pipe(Effect.scoped, Effect.provide(browser))

  return Effect.gen(function* () {
    yield* boot
    yield* boot
    assert.strictEqual(counts.connections, 2)
    assert.strictEqual(replay.writes, 0)
  })
})

it.live(
  "sets titles aside explicitly, protects active text and uncertainty, then uses the normal Add path",
  () =>
    Effect.gen(function* () {
      const { container, state } = install(yield* renderIndex(template))
      const root = yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state)
      yield* root.adopted
      yield* Effect.promise(() =>
        vi.waitFor(() => assert.include(container.textContent, "Local drafts (0)"))
      )
      const shelf = elementOf(container.querySelector("details.saved-drafts"), HTMLDetailsElement)
      shelf.open = true

      const input = elementOf(
        HtmlLocator.getByRole(container, "textbox", {
          name: "New todo"
        }),
        HTMLInputElement
      )

      const click = (name: string) =>
        HtmlLocator.click(HtmlLocator.getByRole(container, "button", { name }))

      HtmlLocator.type(input, "first local idea")
      yield* Effect.promise(() =>
        vi.waitFor(() =>
          assert.isFalse(
            elementOf(
              HtmlLocator.getByRole(container, "button", {
                name: "Set title aside"
              }),
              HTMLButtonElement
            ).disabled
          )
        )
      )
      click("Set title aside")
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.strictEqual(input.value, "")
          assert.include(container.textContent, "Local drafts (1)")
        })
      )
      assert.strictEqual(replay.writes, 0)
      HtmlLocator.type(input, "uncertain idea")
      replay.dropReply = true
      HtmlLocator.submit(input.closest("form")!)
      yield* Effect.promise(() =>
        vi.waitFor(() =>
          assert.exists(
            HtmlLocator.getByRole(container, "button", { name: "retry add: uncertain idea" })
          )
        )
      )
      HtmlLocator.type(input, "newer text")
      yield* Effect.promise(() =>
        vi.waitFor(() =>
          assert.isFalse(
            elementOf(
              HtmlLocator.getByRole(container, "button", {
                name: "Set title aside"
              }),
              HTMLButtonElement
            ).disabled
          )
        )
      )
      assert.isTrue(
        elementOf(
          HtmlLocator.getByRole(container, "button", {
            name: "Resume draft first local idea"
          }),
          HTMLButtonElement
        ).disabled
      )
      click("Set title aside")
      yield* Effect.promise(() => vi.waitFor(() => assert.strictEqual(input.value, "")))
      click("Resume draft first local idea")
      yield* Effect.promise(() =>
        vi.waitFor(() => assert.strictEqual(input.value, "first local idea"))
      )
      assert.include(container.textContent, "Local drafts (2)")
      click("retry add: uncertain idea")
      yield* Effect.promise(() => vi.waitFor(() => assert.strictEqual(replay.writes, 2)))
      assert.deepStrictEqual(replay.calls[0], replay.calls[1])
      assert.strictEqual(input.value, "first local idea")
      HtmlLocator.submit(input.closest("form")!)
      yield* Effect.promise(() =>
        vi.waitFor(() =>
          assert.exists(HtmlLocator.getByRole(container, "checkbox", { name: "first local idea" }))
        )
      )
      click("Remove draft first local idea")
      yield* Effect.promise(() =>
        vi.waitFor(() => assert.include(container.textContent, "Local drafts (1)"))
      )
      HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "history" }))
      yield* Effect.promise(() =>
        vi.waitFor(() =>
          assert.strictEqual(
            HtmlLocator.getByRole(container, "tab", { name: "history" }).getAttribute(
              "aria-selected"
            ),
            "true"
          )
        )
      )
      HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "todos" }))
      yield* Effect.promise(() =>
        vi.waitFor(() => assert.include(container.textContent, "Local drafts (1)"))
      )
    }).pipe(Effect.scoped, Effect.provide(browser))
)

it.live("keeps normal Todos interactive when the browser journal capability is unavailable", () => {
  // The backend is remote in a real browser. Restrict this capability override
  // to the browser journal, not the in-process backend’s hashing runtime.
  return Effect.gen(function* () {
    const { container, state } = install(yield* renderIndex(template))
    yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state)
    yield* Effect.promise(() =>
      vi.waitFor(() => assert.include(container.textContent, "Local drafts need Web Crypto"))
    )

    const input = elementOf(
      HtmlLocator.getByRole(container, "textbox", {
        name: "New todo"
      }),
      HTMLInputElement
    )

    HtmlLocator.type(input, "normal without subtle crypto")
    HtmlLocator.submit(input.closest("form")!)
    yield* Effect.promise(() =>
      vi.waitFor(() =>
        assert.exists(
          HtmlLocator.getByRole(container, "checkbox", { name: "normal without subtle crypto" })
        )
      )
    )
  }).pipe(
    Effect.scoped,
    Effect.provideService(JournalCapability, () => false),
    Effect.provide(browser)
  )
})

it.live(
  "preserves text typed during a save and paints historical Atom-derived drafts without a live registry",
  () =>
    Effect.gen(function* () {
      const history = makeInspectorHistory(1000)
      let controlled: BrowserHost.Controllable | undefined
      let seq = 0
      const { container, state } = install(yield* renderIndex(template))
      yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state).pipe(
        Effect.provideService(MessageLog.MessageLog, {
          enabled: true,
          record: (entry) => {
            seq = entry.seq
            history.record(entry)
          }
        }),
        Effect.provideService(BrowserHost.Controllables, {
          register: (value) => {
            controlled = value

            return () => {}
          }
        })
      )
      yield* Effect.promise(() =>
        vi.waitFor(() => assert.include(container.textContent, "Local drafts (0)"))
      )

      const input = elementOf(
        HtmlLocator.getByRole(container, "textbox", {
          name: "New todo"
        }),
        HTMLInputElement
      )

      const save = (title: string) =>
        Effect.gen(function* () {
          HtmlLocator.type(input, title)
          yield* Effect.promise(() =>
            vi.waitFor(() =>
              assert.isFalse(
                elementOf(
                  HtmlLocator.getByRole(container, "button", {
                    name: "Set title aside"
                  }),
                  HTMLButtonElement
                ).disabled
              )
            )
          )
          HtmlLocator.click(HtmlLocator.getByRole(container, "button", { name: "Set title aside" }))
        })

      elementOf(container.querySelector("details.saved-drafts"), HTMLDetailsElement).open = true
      yield* save("saved A")
      HtmlLocator.type(input, "typed during save")
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.include(container.textContent, "Local drafts (1)")
          assert.strictEqual(input.value, "typed during save")
          assert.isFalse(
            elementOf(
              HtmlLocator.getByRole(container, "button", {
                name: "Set title aside"
              }),
              HTMLButtonElement
            ).disabled
          )
        })
      )
      const a = history.at(controlled!.session, seq)!
      yield* save("saved B")
      yield* Effect.promise(() =>
        vi.waitFor(() => assert.include(container.textContent, "Local drafts (2)"))
      )
      const b = history.at(controlled!.session, seq)!

      const liveCounts = { ...counts },
        writes = replay.writes

      for (const [frame, count] of [
        [a, 1],
        [b, 2],
        [a, 1]
      ] as const) {
        const painted = yield* controlled!.pause(frame)
        assert.deepStrictEqual(painted.fallbacks, [])
        assert.deepStrictEqual(painted.fellBack, [])
        const copy = container.nextElementSibling!
        assert.include(copy.textContent, `Local drafts (${count})`)
        assert.strictEqual(copy.querySelectorAll(".saved-drafts li").length, count)
        assert.deepStrictEqual(counts, liveCounts)
        assert.strictEqual(replay.writes, writes)
      }

      yield* controlled!.resume
      assert.include(container.textContent, "Local drafts (2)")
      assert.deepStrictEqual(counts, liveCounts)
      assert.strictEqual(replay.writes, 0)
    }).pipe(Effect.scoped, Effect.provide(browser))
)

const settled = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 2000 }))

const action = (root: HTMLElement, name: string) =>
  HtmlLocator.click(HtmlLocator.getByRole(root, "button", { name }))

const newTitle = (root: HTMLElement) =>
  elementOf(HtmlLocator.getByRole(root, "textbox", { name: "New todo" }), HTMLInputElement)

const addTitle = (root: HTMLElement, title: string) => {
  HtmlLocator.type(newTitle(root), title)
  HtmlLocator.submit(newTitle(root).closest("form")!)
}

it.live(
  "a lost Home Add retries in Work with its original identity and leaves exactly one Home todo",
  () => {
    window.history.replaceState(null, "", "/?as=sam&keep=yes")

    return Effect.gen(function* () {
      const { container, state } = install(yield* renderIndex(template))
      yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state)
      yield* settled(() => assert.exists(newTitle(container)))
      replay.dropReply = true
      addTitle(container, "Home intent")
      yield* settled(() =>
        assert.exists(
          HtmlLocator.getByRole(container, "button", { name: "retry add: Home intent" })
        )
      )
      yield* settled(() => assert.strictEqual(replay.active.all, 1))
      const original = replay.calls[0]
      HtmlLocator.type(newTitle(container), "keep this draft")
      action(container, "Work")
      yield* settled(() => {
        assert.strictEqual(new URLSearchParams(window.location.search).get("list"), "work")
        assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 0)
        assert.strictEqual(replay.active.all ?? 0, 0)
        assert.strictEqual(replay.active.work, 1)
      })
      const length = window.history.length
      action(container, "Work")
      assert.strictEqual(window.history.length, length)
      assert.strictEqual(newTitle(container).value, "keep this draft")
      assert.include(container.textContent, "Original list: Home")
      assert.include(container.querySelector(".add-identity")!.textContent, "Command ID:")
      action(container, "retry add: Home intent")
      yield* settled(() =>
        assert.exists(HtmlLocator.getByRole(container, "dialog", { name: "added Home intent" }))
      )
      assert.include(container.querySelector(".toasts")!.textContent, "Saved to Home")
      assert.deepStrictEqual(replay.calls[1], original)
      assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 0)
      assert.strictEqual(newTitle(container).value, "keep this draft")
      action(container, "Home")
      yield* settled(() =>
        assert.strictEqual(
          HtmlLocator.queryAllByRole(container, "checkbox", { name: "Home intent" }).length,
          1
        )
      )
      HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "history" }))
      yield* settled(() => assert.include(container.textContent, "sam added Home intent"))
      action(container, "Work")
      yield* settled(() => {
        assert.include(container.textContent, "nothing yet. add a todo.")
        assert.notInclude(container.textContent, "sam added Home intent")
      })
      assert.strictEqual(new URLSearchParams(window.location.search).get("as"), "sam")
      assert.strictEqual(new URLSearchParams(window.location.search).get("keep"), "yes")
      assert.strictEqual(new URLSearchParams(window.location.search).get("tab"), "history")

      const cases = container.querySelector<HTMLAnchorElement>(
        'nav[aria-label="App navigation"] a[aria-label^="Cases"]'
      )!

      const context = new URL(cases.href).searchParams
      assert.strictEqual(context.get("list"), "work")
      assert.strictEqual(context.get("as"), "sam")
      assert.strictEqual(context.get("tab"), "history")
      assert.deepStrictEqual([...context.keys()].sort(), ["as", "list", "tab"])
      window.history.back()
      yield* settled(() =>
        assert.strictEqual(new URLSearchParams(window.location.search).has("list"), false)
      )
      yield* settled(() => assert.include(container.textContent, "sam added Home intent"))
      window.history.forward()
      yield* settled(() =>
        assert.strictEqual(new URLSearchParams(window.location.search).get("list"), "work")
      )
      yield* settled(() => assert.notInclude(container.textContent, "sam added Home intent"))
    }).pipe(Effect.scoped, Effect.provide(browser))
  }
)

it.live("moves keep title and identity, refresh per-list History and preserve unsent text", () => {
  window.history.replaceState(null, "", "/?as=sam")

  return Effect.gen(function* () {
    const { container, state } = install(yield* renderIndex(template))
    yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state)
    yield* settled(() => assert.exists(newTitle(container)))
    addTitle(container, "Move me")
    yield* settled(() =>
      assert.exists(HtmlLocator.getByRole(container, "button", { name: "move Move me to Work" }))
    )
    HtmlLocator.type(newTitle(container), "unsent next idea")
    action(container, "move Move me to Work")
    yield* settled(() =>
      assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 0)
    )
    action(container, "Work")
    yield* settled(() =>
      assert.strictEqual(
        HtmlLocator.queryAllByRole(container, "checkbox", { name: "Move me" }).length,
        1
      )
    )
    assert.strictEqual(newTitle(container).value, "unsent next idea")
    HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "history" }))
    yield* settled(() => assert.include(container.textContent, "sam moved in Move me"))
    assert.notInclude(container.textContent, "sam added Move me")
    const actorLinks = [...container.querySelectorAll<HTMLAnchorElement>(".list-picker a")]
    assert.strictEqual(actorLinks.length, 3)

    for (const link of actorLinks) {
      assert.strictEqual(new URL(link.href).searchParams.get("tab"), "history")
      assert.strictEqual(new URL(link.href).searchParams.get("list"), "work")
      assert.strictEqual(link.target, "_blank")
    }

    action(container, "Home")
    yield* settled(() => {
      assert.include(container.textContent, "sam moved out Move me")
      assert.include(container.textContent, "sam added Move me")
    })
    HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "todos" }))
    yield* settled(() => assert.strictEqual(newTitle(container).value, "unsent next idea"))
  }).pipe(Effect.scoped, Effect.provide(browser))
})

it.live(
  "a direct Work nonmember route is explicit, offers separate actor links and recovers in Home",
  () => {
    window.history.replaceState(null, "", "/?as=guest&list=work")

    return Effect.gen(function* () {
      const { container, state } = install(yield* renderIndex(template))
      const heading = container.querySelector("h1")!
      yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state)
      yield* settled(() =>
        assert.include(
          container.querySelector(".query-status")!.textContent,
          "you are not a member of that list"
        )
      )
      assert.strictEqual(container.querySelector("h1"), heading)
      assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 0)
      assert.isTrue(
        elementOf(HtmlLocator.getByRole(container, "button", { name: "add" }), HTMLButtonElement)
          .disabled
      )

      for (const name of ["sam", "alex"]) {
        const link = container.querySelector<HTMLAnchorElement>(
          '.list-access a[href="/?as=' + name + '&list=work"]'
        )!

        assert.exists(link)
        assert.strictEqual(link.target, "_blank")
        assert.isTrue(link.relList.contains("noopener"))
      }

      assert.strictEqual(container.querySelectorAll(".list-picker small").length, 0)
      assert.strictEqual(replay.writes, 0)
      HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "history" }))
      yield* settled(() =>
        assert.include(container.textContent, "you are not a member of that list")
      )
      assert.isFalse(
        HtmlLocator.queryAllByRole(container, "button", { name: "try history again" }).length > 0
      )

      for (const link of container.querySelectorAll<HTMLAnchorElement>(".list-access a")) {
        assert.strictEqual(new URL(link.href).searchParams.get("tab"), "history")
      }

      action(container, "Home")
      yield* settled(() => assert.include(container.textContent, "nothing yet. add a todo."))
      HtmlLocator.click(HtmlLocator.getByRole(container, "tab", { name: "todos" }))
      yield* settled(() =>
        assert.isFalse(
          elementOf(HtmlLocator.getByRole(container, "button", { name: "add" }), HTMLButtonElement)
            .disabled
        )
      )
      addTitle(container, "guest Home")
      yield* settled(() =>
        assert.strictEqual(
          HtmlLocator.queryAllByRole(container, "checkbox", { name: "guest Home" }).length,
          1
        )
      )
    }).pipe(Effect.scoped, Effect.provide(browser))
  }
)

it.live("a late released Home read cannot populate the Work screen", () => {
  window.history.replaceState(null, "", "/?as=sam")

  return Effect.gen(function* () {
    let release!: () => void
    replay.todoGates.all = new Promise<void>((resolve) => {
      release = resolve
    })
    const { container, state } = install(yield* renderIndex(template))
    yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state)
    yield* settled(() => assert.exists(newTitle(container)))
    addTitle(container, "late Home row")
    yield* settled(() => assert.strictEqual(replay.calls.length, 1))
    action(container, "Work")
    yield* settled(() => {
      assert.strictEqual(replay.active.all ?? 0, 0)
      assert.strictEqual(replay.active.work, 1)
    })
    release()
    yield* settled(() =>
      assert.exists(HtmlLocator.getByRole(container, "dialog", { name: "added late Home row" }))
    )
    assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 0)
    assert.strictEqual(new URLSearchParams(window.location.search).get("list"), "work")
    action(container, "Home")
    yield* settled(() =>
      assert.strictEqual(
        HtmlLocator.queryAllByRole(container, "checkbox", { name: "late Home row" }).length,
        1
      )
    )
  }).pipe(Effect.scoped, Effect.provide(browser))
})

it.live(
  "real inspector paint restores Home and Work frames and resumes without new subscriptions or writes",
  () => {
    window.history.replaceState(null, "", "/?as=sam")

    return Effect.gen(function* () {
      const history = makeInspectorHistory(1000)
      let controlled: BrowserHost.Controllable | undefined
      const entries: Array<MessageLog.Entry> = []
      const { container, state } = install(yield* renderIndex(template))
      yield* HtmlHydrate.hydrateEffect(WebApplication, {}, container, state).pipe(
        Effect.provideService(MessageLog.MessageLog, {
          enabled: true,
          record: (entry) => {
            entries.push(entry)
            history.record(entry)
          }
        }),
        Effect.provideService(BrowserHost.Controllables, {
          register: (value) => {
            controlled = value

            return () => {}
          }
        })
      )
      yield* settled(() => assert.exists(newTitle(container)))
      addTitle(container, "recorded Home")
      yield* settled(() =>
        assert.strictEqual(
          HtmlLocator.queryAllByRole(container, "checkbox", { name: "recorded Home" }).length,
          1
        )
      )

      const homeQuery = entries.findLast(
        (entry) =>
          entry._tag === "QueryChanged" &&
          entry.name === "todos" &&
          entry.path.endsWith("/TodoApp[]")
      )!

      const homeFrame = history.at(controlled!.session, homeQuery.seq)!
      action(container, "Work")
      yield* settled(() =>
        assert.strictEqual(HtmlLocator.queryAllByRole(container, "checkbox").length, 0)
      )
      addTitle(container, "recorded Work")
      yield* settled(() =>
        assert.strictEqual(
          HtmlLocator.queryAllByRole(container, "checkbox", { name: "recorded Work" }).length,
          1
        )
      )

      const workQuery = entries.findLast(
        (entry) =>
          entry._tag === "QueryChanged" &&
          entry.name === "todos" &&
          entry.path.endsWith("/TodoApp[]")
      )!

      const workFrame = history.at(controlled!.session, workQuery.seq)!

      const before = {
        connections: counts.connections,
        watches: counts.todos,
        writes: replay.writes
      }

      for (const [frame, title, list] of [
        [homeFrame, "recorded Home", "Home"],
        [workFrame, "recorded Work", "Work"],
        [homeFrame, "recorded Home", "Home"]
      ] as const) {
        const painted = yield* controlled!.pause(frame)
        assert.deepStrictEqual(painted.fallbacks, [])
        const copy = elementOf(container.nextElementSibling, HTMLElement)
        assert.strictEqual(
          copy.querySelector('.list-picker button[aria-pressed="true"]')!.textContent,
          list
        )
        // Frozen copies are inert, so interactive locators exclude their controls.
        const checkboxes = copy.querySelectorAll('[role="checkbox"]')
        assert.strictEqual(checkboxes.length, 1)
        assert.isDefined(checkboxes[0])
        assert.strictEqual(HtmlLocator.nameOf(copy, checkboxes[0]), title)
        copy
          .querySelector(".list-picker button")!
          .dispatchEvent(new MouseEvent("click", { bubbles: true }))
        assert.deepStrictEqual(
          { connections: counts.connections, watches: counts.todos, writes: replay.writes },
          before
        )
        assert.strictEqual(new URLSearchParams(window.location.search).get("list"), "work")
      }

      yield* controlled!.resume
      assert.strictEqual(
        HtmlLocator.queryAllByRole(container, "checkbox", { name: "recorded Work" }).length,
        1
      )
      assert.deepStrictEqual(
        { connections: counts.connections, watches: counts.todos, writes: replay.writes },
        before
      )
    }).pipe(Effect.scoped, Effect.provide(browser))
  }
)
