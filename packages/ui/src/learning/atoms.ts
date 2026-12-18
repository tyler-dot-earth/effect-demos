import type { Lesson } from "./view.ts"
import {
  atom,
  registry,
  uiAtom,
  subscriptionRef,
  component,
  schema,
  layer,
  scope,
  query
} from "./references.ts"

export const atomsLesson = {
  id: "atoms",
  primary: atom,
  lead: "An Atom describes a value that updates when its inputs change. Here the held count comes from the length of the held list.",
  steps: [
    {
      title: "Hold, then submit",
      text: "Choose hold next Add and submit a title. The held count becomes one and the list gains a request. Chaos.state is a SubscriptionRef, a value with a stream of changes. Engine commands update it atomically. Atom.subscriptionRef connects that stream once. A registry holds the running Atom values for this world.",
      links: [subscriptionRef]
    },
    {
      title: "Change only the trace",
      text: "Open Trace reader and local filter, then log the current plan. A trace row appears while the held readers stay unchanged. Derived Atom selectors choose plan, pending or trace data. Atom.withEquality uses Schema.toEquivalence to suppress equal selections, rather than notifying every reader of every engine update.",
      links: [schema]
    },
    {
      title: "Read together, update independently",
      text: "Release a held request. The count and list change from the same pending selection. UiAtom.share gives each component a read-only provider with a schema for inspector entries. The components’ reads bind to the same AtomRegistry. They do not keep another writable copy of the engine state.",
      links: [uiAtom, registry]
    },
    {
      title: "Keep a filter local",
      text: "Select trace backend. Only the displayed trace changes, not the engine’s trace or fault plan. The filter belongs in that component’s Model because no other reader needs it. Shared Atoms are useful for the outside engine, not a replacement for every local Model.",
      links: [component, uiAtom]
    },
    {
      title: "Reset owns the lifetime",
      text: "Reset removes held work and starts a fresh empty world with the default lost-reply rule. Layer and Scope own the engine, bridge and per-world AtomRegistry. Closing that scope disposes their watches and timers. No mutable global registry survives Reset.",
      links: [layer, scope, registry]
    },
    {
      title: "Compare live reads with recorded queries",
      text: "The main Todos shelf also derives Atom values, but AtomRegistry.toStream feeds them through schema-backed Query streams. That records what the UI observed for frozen paint. In our test, replaying an old frame still showed the latest plan. The main Todos shelf records query results so it can show the draft count from that moment. This page has live readers, not its own inspector.",
      links: [registry, query]
    }
  ],
  limits:
    "Counts describe held deliveries, not saved todos. The default first Add loses its reply unless replaced by Hold. This is one disposable world, not persistent state or a general claim that the inspector restores shared Atom values."
} satisfies Lesson
