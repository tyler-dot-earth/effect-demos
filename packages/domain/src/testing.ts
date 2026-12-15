// The whole backend in memory: the same model and Api the Worker runs, with no
// Worker and no network. For the tests of every package.
import * as Domain from "@alchemy.run/domain"
import { Story } from "@alchemy.run/domain/Story"
import { Layer } from "effect"
import type { Actor } from "./Actor.ts"
import { HistoryStoreMemory } from "./HistoryStore.ts"
import { Notifier } from "./Notifier.external.ts"
import { NotifierNowhere } from "./notifier.ts"
import { alex, sam } from "./people.ts"
import { sendAs, SessionLive } from "./session.ts"
import { TodosApi } from "./Todos.api.ts"
import { TodosHandlers } from "./Todos.handlers.ts"
import { Todos } from "./Todos.model.ts"

export { alex, sam }

const HandlersInMemory = TodosHandlers.pipe(Layer.provide(HistoryStoreMemory))

// The model with the real session check in front of it, as the Worker has.
export const TodosInMemory = Todos.layer(HandlersInMemory).pipe(
  Layer.provide(Layer.merge(Domain.InMemory, NotifierNowhere)),
  Layer.provideMerge(SessionLive)
)

// For stories, which bring their own runtime. They answer the notifier
// themselves.
export const modelStory = () => Story.make(Todos, { layer: HandlersInMemory, stub: [Notifier] })

// A client that sends everything as `me`.
export const ClientInMemory = (me: Actor = sam) =>
  TodosApi.layerClientInProcess.pipe(Layer.provide(Layer.merge(TodosInMemory, sendAs(me))))
