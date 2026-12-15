// The people in the demos, the cases and the tests.
import { Schema } from "effect"
import { Actor } from "./Actor.ts"

export const sam = Schema.decodeSync(Actor)("sam")
export const alex = Schema.decodeSync(Actor)("alex")
