import { ListId, work } from "@todos/domain/List.ts"
// One allowlisted app map. Drafts, command IDs and arbitrary URLs never travel here.
import { Option, Schema } from "effect"
import { Actor, ActorFromInput } from "@todos/domain/Actor.ts"

export const destinations = [
  { id: "todos", label: "Todos", path: "/" },
  { id: "gallery", label: "Cases", path: "/cases" },
  { id: "chaos", label: "Chaos", path: "/cases?chaos=1" },
  { id: "atoms", label: "Atoms", path: "/cases?atoms=1" },
  { id: "handoff", label: "Handoffs", path: "/cases?handoff=1" },
  { id: "eventlog", label: "Offline drafts", path: "/cases?eventlog=1" },
  { id: "docs", label: "API docs", path: "/docs" }
] as const

export const Destination = Schema.Literals(destinations.map((entry) => entry.id))

export type Destination = typeof Destination.Type

export const ReturnContext = Schema.Struct({
  actor: Schema.NullOr(Actor),
  history: Schema.Boolean,
  list: Schema.optionalKey(ListId)
})

export const noReturn = { actor: null, history: false }

export const returnContext = (search: URLSearchParams): typeof ReturnContext.Type => {
  const context = {
    actor: Option.getOrNull(Schema.decodeUnknownOption(ActorFromInput)(search.get("as"))),
    history: search.get("tab") === "history"
  }

  return search.get("list") === "work" ? { ...context, list: work } : context
}

export const caseMode = (search: URLSearchParams): Exclude<Destination, "todos" | "docs"> =>
  (["handoff", "eventlog", "atoms", "chaos"] as const).find((name) => search.get(name) === "1") ??
  "gallery"

export const destinationHref = (destination: Destination, context: typeof ReturnContext.Type) => {
  const entry = destinations.find((entry) => entry.id === destination)

  if (entry === undefined) {
    throw new Error("Unknown destination: " + destination)
  }

  if (destination === "docs") {
    return entry.path
  }

  const url = new URL(entry.path, "http://app.invalid")

  if (context.actor !== null) {
    url.searchParams.set("as", context.actor)
  }

  if (context.list === work) {
    url.searchParams.set("list", "work")
  }

  if (context.history) {
    url.searchParams.set("tab", "history")
  }

  return url.pathname + url.search
}

export const destinationTitle = (destination: Destination) =>
  (destinations.find((entry) => entry.id === destination)?.label ?? "Cases") + " · effect todos"
