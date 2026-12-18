import type { Lesson } from "./view.ts"
import {
  component,
  effectUI,
  viewSecurity,
  uiCommand,
  domainCommand,
  domainEvent,
  domainView,
  projection,
  domainQuery,
  query,
  sessions,
  rpc,
  eventLog,
  atom,
  hydrate,
  htmlServer,
  saga,
  deadlines,
  http
} from "./references.ts"

export const todosLesson = {
  id: "todos",
  primary: component,
  lead: "A command asks to change a todo. A query tells this screen what has become visible. Those answers can arrive at different times.",
  steps: [
    {
      title: "Choose Home or Work",
      text: "Home is open to every demo actor. Work is shared by sam and alex. Try Work as either name in a separate tab, then as guest to see access refused. Membership is checked on reads, watches and commands at the API and domain. A name is simulated identity, not a login.",
      links: [domainView, viewSecurity, sessions]
    },
    {
      title: "Move without making a copy",
      text: "Add in Home, then choose move to Work on your own todo. One MoveTodo decision records one event on the same todo. Named source and destination keyOf routes remove it from Home and add it to Work. Later Work edits stay out of Home History. An expected-list check rejects stale actions. An open offer cannot move, and a checked todo keeps its original clear deadline.",
      links: [domainCommand, domainView, projection]
    },
    {
      title: "Add, then follow the result",
      text: "Type a title and Add. The component Model keeps your draft and pending intent. An Effect UI Command calls the adapter, then an Alchemy command checks the domain rules. The success toast confirms the receipt. A checked box is optimistic feedback and can roll back on refusal.",
      links: [uiCommand, domainCommand, effectUI]
    },
    {
      title: "Read History",
      text: "Switch to History after an Add or check. Accepted changes append domain events. TodoList is a Domain.View updated by events. The History projection saves change rows and signals HistoryFeed. RecentHistory is a paged query into that store. Older fetches another page in the selected list. The move event has one row in each list, and cursors cannot cross lists. These live updates arrive separately from the command receipt.",
      links: [domainEvent, projection, domainView, domainQuery]
    },
    {
      title: "Know what is still loading",
      text: "Watching now counts WebSocket/RPC connections, not people, saved todos or domain events. Presence may arrive while the todo list is still loading. Closing a client releases its connection count. These independent streams do not prove that a write finished. Todo reads use HTTP streams with actor metadata on each RPC. A platform may poll keys behind that stream. Presence keeps its own WebSocket.",
      links: [rpc, query]
    },
    {
      title: "Keep identity through uncertainty",
      text: "A lost Add reply leaves an explicit retry with the original list, input, todo ID and command ID in memory. In a fresh or Reset Chaos world, choose retry across lists under Try another delivery scenario. Lose a Home Add reply and switch to Work. Open Original Add identity before retry removes it, then retry and inspect. It still adds only once in Home. A fresh Add gets a new identity. Final refusals and a committed receipt whose view is late remain distinct. Try lost delivery safely in Chaos, which opens separately.",
      links: [domainCommand, sessions]
    },
    {
      title: "Set a title aside",
      text: "Return from History to Todos and type a valid title. Open Local drafts and choose Set title aside. With the input empty, choose Resume to put that title back. A scoped EventLog records local draft actions. Derived Atoms feed schema-backed Query streams, recording count and list observations for inspector frames. Resume fills the form and never Adds. Leaving or reloading clears this bounded, per-mount shelf. Titles on this shelf are not bound to a list. Resuming in Work still needs an explicit authorized Add.",
      links: [eventLog, atom, query]
    },
    {
      title: "Watch a handoff or auto-clear",
      text: "A handoff offer has acceptance and expiry steps. Its notification is a courtesy and can fail without changing ownership. A checked todo schedules domain ClearTodo after ten seconds. The row bar estimates time since this client observed the check. Only the domain clears it. The swept toast needs confirmed cleared history.",
      links: [saga, deadlines]
    },
    {
      title: "Reload without rebuilding the shell",
      text: "HtmlServer prerenders visitor-independent markup and serialized UI state. HtmlHydrate reuses the matching tree, then browser queries connect. Hash compatibility and typed query tabs stay at that edge. Inspector pause reconstructs recorded UI state, not a screenshot, domain undo or a new subscription.",
      links: [htmlServer, hydrate]
    },
    {
      title: "Follow the same boundary elsewhere",
      text: "The terminal, CLI, HTTP and MCP paths use the same domain. Demo actor names travel through middleware, not a password login. API docs describe the generated HTTP schema. Cloudflare workers, Durable Objects and D1 are deployment wiring, not extra behavior visible here. The local preview uses an in-memory backend.",
      links: [sessions, http]
    }
  ],
  limits:
    "The screen cannot infer delivery from silence. Retry identity and local drafts do not survive reload. Controlled Cases and disposable labs do not write this app’s data. Static preview updates do not update its running backend."
} satisfies Lesson
