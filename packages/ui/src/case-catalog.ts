// Human navigation for the app-authored Case.make states, not another case engine.
import type { cases } from "./web.cases.ts"

export const caseGroups = [
  {
    id: "everyday",
    title: "Everyday todos",
    description: "Empty lists, a draft and the results of real commands."
  },
  {
    id: "connection",
    title: "Loading and delivery",
    description: "Waiting for data and not knowing whether a change arrived."
  },
  {
    id: "handoff",
    title: "People and handoffs",
    description: "Ownership, giving a todo and answering an offer."
  },
  {
    id: "refusals",
    title: "When the domain says no",
    description: "A distinct explanation for each refused action."
  },
  {
    id: "history",
    title: "History",
    description: "Recent changes, older pages and an empty history."
  }
] as const

export const caseCatalog = {
  refusedListChanged: {
    group: "refusals",
    label: "Todo moved to another list",
    description: "A stale action cannot change its new list."
  },
  refusedNotListMember: {
    group: "refusals",
    label: "List membership required",
    description: "The server refuses access to this list."
  },
  empty: {
    group: "everyday",
    label: "An empty list",
    description: "Ready to enter the first title."
  },
  busy: {
    group: "everyday",
    label: "A draft while others watch",
    description: "A typed title and both web and terminal presence."
  },
  afterShopping: {
    group: "everyday",
    label: "After adding and checking",
    description: "The actual list after five in-memory commands.",
    domain: true
  },
  connecting: {
    group: "connection",
    label: "Loading todos",
    description: "The list has not answered yet."
  },
  offline: {
    group: "connection",
    label: "List unavailable",
    description: "The live query failed and is retrying."
  },
  noAnswer: {
    group: "connection",
    label: "No answer to a change",
    description: "A write failed without a domain refusal."
  },
  titleTooLong: {
    group: "everyday",
    label: "A title that is too long",
    description: "The shared form explains its title limit."
  },
  shared: {
    group: "handoff",
    label: "Todos owned by different people",
    description: "Someone else’s todo has different controls."
  },
  giving: {
    group: "handoff",
    label: "Typing a recipient",
    description: "An offer is being prepared."
  },
  offeredToYou: {
    group: "handoff",
    label: "An offer for you",
    description: "Take the todo or decline it."
  },
  offeredByYou: {
    group: "handoff",
    label: "An offer you sent",
    description: "The sender waits for an answer."
  },
  afterOffering: {
    group: "handoff",
    label: "After sending an offer",
    description: "The actual list after an in-memory offer.",
    domain: true
  },
  refusedTodoIdTaken: {
    group: "refusals",
    label: "Todo identity already used",
    description: "A new command cannot add an occupied todo ID."
  },
  refusedTodoNotFound: {
    group: "refusals",
    label: "Todo already gone",
    description: "There is no todo left to change."
  },
  refusedNotYours: {
    group: "refusals",
    label: "Another person’s todo",
    description: "Only its owner may change it."
  },
  refusedAlreadyOffered: {
    group: "refusals",
    label: "An offer is still open",
    description: "Wait for the handoff to finish."
  },
  refusedAlreadyYours: {
    group: "refusals",
    label: "Offering to yourself",
    description: "The recipient must be someone else."
  },
  refusedAlreadyDone: {
    group: "refusals",
    label: "Offering a completed todo",
    description: "An already checked todo cannot be handed over."
  },
  refusedNoOfferForYou: {
    group: "refusals",
    label: "No offer to answer",
    description: "The offer ended or belongs to another recipient."
  },
  history: {
    group: "history",
    label: "Recent changes",
    description: "Who added, checked, offered and took a todo."
  },
  moreHistory: {
    group: "history",
    label: "An older page",
    description: "The Older control loads another fixture page."
  },
  noHistory: {
    group: "history",
    label: "No history yet",
    description: "The first-use history message."
  },
  afterShoppingHistory: {
    group: "history",
    label: "History from real commands",
    description: "The actual five changes from in-memory shopping.",
    domain: true
  }
} satisfies Record<
  keyof typeof cases,
  {
    readonly group: (typeof caseGroups)[number]["id"]
    readonly label: string
    readonly description: string
    readonly domain?: true
  }
>
