// Two fixed demo lists. Membership is a domain rule, not a UI filter.
import * as Domain from "@alchemy.run/domain"
import { Effect, Schema } from "effect"
import type { Actor } from "./Actor.ts"

export const ListId = Schema.Literals(["all", "work"]).pipe(Schema.brand("ListId"))

export type ListId = typeof ListId.Type

export const home = ListId.make("all")
export const work = ListId.make("work")

export const lists = [
  { id: home, name: "Home" },
  { id: work, name: "Work" }
] as const

export const listName = (id: ListId) => (id === work ? "Work" : "Home")
export const listOf = (value: { readonly list?: ListId }) => value.list ?? home

export const isMember = (list: ListId, actor: Actor) =>
  list === home || actor === "sam" || actor === "alex"

export class NotListMember extends Domain.Rejection("NotListMember", {}, { httpApiStatus: 403 }) {}

export class ListChanged extends Domain.Rejection("ListChanged", {}, { httpApiStatus: 409 }) {}

export const requireMember = (list: ListId, actor: Actor) =>
  isMember(list, actor) ? Effect.void : Effect.fail(new NotListMember())
