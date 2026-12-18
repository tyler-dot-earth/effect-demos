import type { Lesson } from "./view.ts"
import {
  viewSecurity,
  domainView,
  caseApi,
  browserCase,
  play,
  htmlPlay,
  devtools,
  scene,
  domainStory,
  verify,
  deferred,
  subscriptionRef,
  reactivity,
  arbitrary,
  schedule,
  schema,
  scope,
  workflow,
  activity,
  durableDeferred,
  saga,
  deadlines,
  eventLog,
  journal,
  eventRow
} from "./references.ts"

export const casesLesson = {
  id: "cases",
  primary: caseApi,
  lead: "A case is one starting state of the real Todos screen. It lets you inspect a situation without having to create it in your own list.",
  steps: [
    {
      title: "Open a state",
      text: "Open Loading or a refusal and compare the visible feedback. The app authors Case.make values and BrowserCase.mount renders them. Some start from fixtures. Others run an in-memory Alchemy scenario before freezing the resulting data. Alchemy does not generate this catalog.",
      links: [caseApi, browserCase]
    },
    {
      title: "Try a control, then compare tests",
      text: "Case mutations deliberately stay pending. Use Todos for a full saved flow. Play runs UI scenarios. HtmlPlay drives the real HTML components offline. HtmlScene provides DOM-level scenes, while controlled cases isolate an initial state. Tests assert observable behavior rather than turning screenshots into proof.",
      links: [play, htmlPlay, scene]
    },
    {
      title: "Go beyond the screen",
      text: "The repository’s pnpm prove command checks domain rules and reachability with Verify. Alchemy Story runs real model scenarios. These checks, the terminal renderer and lab:boundaries are runnable code paths, not hidden controls on this page.",
      links: [domainStory, verify]
    }
  ],
  limits:
    "These are starting states, not interactive sandbox worlds. Their pending writes prove neither server success nor failure. Mounted DOM tests do not measure native browser layout or durable recovery."
} satisfies Lesson

export const chaosLesson = {
  id: "chaos",
  primary: deferred,
  lead: "A fault changes what the client can send or observe. It does not change the todo rules. The same missing reply can hide either no write or a real saved todo.",
  steps: [
    {
      title: "Lose a reply, then retry",
      text: "Start in a fresh or Reset world. Open Try another delivery scenario and choose retry across lists. The real in-memory domain commits before the wrapper drops the reply. Retry keeps the list, input, command and todo identity. Choose Home and Add a title. After the reply is lost, switch to Work. Open Original Add identity before retry removes it, then retry. Inspect labels saved titles by list. One Home todo and no Work todo demonstrates that selection did not rewrite the intent. Inspect saved state explicitly to compare client observation with backend evidence. A duplicate receipt is not another commit.",
      links: [subscriptionRef, reactivity, domainView, viewSecurity]
    },
    {
      title: "Hold two deliveries",
      text: "Open Try another delivery scenario and choose reversed replies. Add two different titles, then release or drop each held reply independently. A single hold rule is consumed by one call. Deferred is a one-time answer a fiber can await. Atomic SubscriptionRef transitions give each one-shot rule one owner. Scope closes held requests, watches and timers on Reset. Nothing connects to the live app.",
      links: [deferred, subscriptionRef, scope]
    },
    {
      title: "Sample, then replay concrete choices",
      text: "Advanced controls use bounded Schema values. Arbitrary samples allowed plans with a seed. Schedule.jittered varies finite disruption delays independently of steady latency. Export records concrete choices, delays and order. Replay consumes those choices instead of assuming a seed recreates timing. Only Add and Mark calls are recorded, including their original list. Move, remove and handoff commands obey offline mode but are not replayed. List navigation is UI state.",
      links: [schema, arbitrary, schedule]
    },
    {
      title: "Pause without issuing commands",
      text: "The inspector reconstructs recorded component state. Stepping through frames runs no new faults or writes. Resume returns to the live streams. Command-recording replay creates a fresh sandbox and executes recorded calls, which is a separate operation from inspector paint.",
      links: [devtools]
    }
  ],
  limits:
    "Inspect is an explicit read, never automatic truth injected into the todo client. Evidence can become stale after real commits, including scheduled clears. Simulated delivery lag is not a committed TimedOut result. This world has no real network, durable store or crash recovery."
} satisfies Lesson

export const handoffsLesson = {
  id: "handoffs",
  primary: workflow,
  lead: "A workflow remembers completed steps. An inbox is outside that memory, so a delivered message and a recorded acknowledgment are two different moments.",
  steps: [
    {
      title: "Send and lose the acknowledgment",
      text: "Send the ready-made offer. Both fake inboxes receive it. This companion deliberately suspends the in-memory Workflow before the Activity result is recorded, leaving the send eligible to run again. This is controlled suspension, not a simulated process crash.",
      links: [workflow, activity]
    },
    {
      title: "Retry the same send",
      text: "Retry repeats delivery with the same Activity.idempotencyKey. The naive inbox keeps two copies. The keyed receiver stores one per key. Different offers get different keys even when their titles match. Deduplication belongs at the receiver, not in the success toast.",
      links: [activity]
    },
    {
      title: "Replay, then accept",
      text: "Replay recorded step reuses the completed Activity result and sends nothing. DurableDeferred keeps the workflow awaiting acceptance. Accept completes it. Workflow replay, retrying an Add command and replaying a Chaos recording are different operations.",
      links: [durableDeferred, workflow]
    },
    {
      title: "Compare the real todo handoff",
      text: "The main domain uses its existing per-offer HandOffId as deliveryKey in a declarative Activity. That keeps its Verify proofs readable. The lab teaches Activity.idempotencyKey separately. Accept, decline, expiry and courtesy NotifierDown retain their original rules. Notification delivery does not transfer ownership by itself.",
      links: [saga, deadlines]
    }
  ],
  limits:
    "No messages leave this page. Receiver memory is bounded and disposable. Reset discards it. The example makes no exactly-once or process-restart durability claim and adds no automatic production retry."
} satisfies Lesson

export const eventlogLesson = {
  id: "eventlog",
  primary: eventLog,
  lead: "An event log records edits so they can be replayed. Here two disposable devices exchange those records and rebuild a shared draft without talking to a server.",
  steps: [
    {
      title: "Make two edits, then sync",
      text: "Try example edits, then Sync devices. Each action writes a whole-record update and an EventRow field patch. The comparison shows whether replacing the task lost an edit and whether merging its fields kept both. Device editors show the field merge after sync.",
      links: [eventLog, eventRow]
    },
    {
      title: "Exchange actual entries",
      text: "EventJournal keeps encoded entries for each device. Sync calls writeFromRemote and makeReplayFromRemote through simulated in-memory transport. Repeated entry IDs are deduplicated. A colliding ID with different content is rejected by this lab’s boundary check.",
      links: [journal]
    },
    {
      title: "Try competing titles",
      text: "Open Explore conflicts and delivery order, then choose Try a title conflict. Two titles cannot both occupy one field. EventRow’s higher entry ID wins that field deterministically in this setup. Reverse batch arrival to compare. This stable entry order is not a guarantee about wall-clock time.",
      links: [eventRow]
    },
    {
      title: "Connect it back to Todos",
      text: "In Todos, Local drafts uses a scoped EventLog for explicit actions. Type a title, open Local drafts and choose Set title aside. With the input empty, choose Resume to fill the form without adding it. It does not exchange entries or sync authoritative todos. This two-device comparison isolates the merge question. Reset closes both journals and starts again.",
      links: [eventLog, scope]
    }
  ],
  limits:
    "Thirty-two edits per world. Unsaved text is not exchanged. No socket, background sync, durable storage, live todo data or general collaborative editing protocol is involved."
} satisfies Lesson
