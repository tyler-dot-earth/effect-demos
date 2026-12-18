// A plain function, so there's nothing for the prover to read. Next best: try
// it on a pile of random inputs. That's testing, not proof.
import { assert, it } from "@effect/vitest"
import { Surface, Watching } from "@todos/presence/rpcs.ts"
import { describeWatching } from "../src/logic.ts"

it.prop(
  "names exactly the surfaces someone is on, with their count",
  { watching: Watching },
  ({ watching }) => {
    const parts = describeWatching(watching)
      .split(" · ")
      .filter((part) => part !== "")

    const expected = Surface.literals
      .filter((surface) => watching[surface] > 0)
      .map((surface) => `${watching[surface]} ${surface}`)

    assert.sameMembers(parts, expected)
  }
)
