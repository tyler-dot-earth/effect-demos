import { assert, it } from "@effect/vitest"
import { conflictTitles, describeExchange } from "../src/eventlog-outcome.ts"
import { initialDraft } from "../src/eventlog-lab.ts"
import type { Draft, Exchange } from "../src/eventlog-lab.ts"

type Task = typeof Draft.Type

const base = initialDraft

const a = { ...base, title: "Oat milk" },
  b = { ...base, done: true }

const evidence = (
  whole: Task,
  left = a,
  right = b,
  merged: Task = { ...a, done: true },
  added = 4
): typeof Exchange.Type => ({
  before: { A: { fields: left, whole: left }, B: { fields: right, whole: right } },
  after: { A: { fields: merged, whole }, B: { fields: merged, whole } },
  added
})

for (const [winner, lost] of [
  [a, "completion change"],
  [b, "rename"]
] as const) {
  it("explains the actual lost " + lost + " for either whole-record winner", () => {
    const result = describeExchange(evidence(winner), base)
    assert.include(result.whole.toLowerCase(), lost)
    assert.include(result.note, "Each device changed a different field, so merging kept both.")
  })
}

it("does not call a same-field conflict a both-edits victory", () => {
  const right = { ...base, title: "Almond milk" }
  const result = describeExchange(evidence(right, a, right, right), base)
  assert.include(result.fields, "higher entry ID kept “Almond milk”")
  assert.notInclude(result.heading, "Both edits survived")
})

it("distinguishes equal renames, one change and no changes", () => {
  assert.include(describeExchange(evidence(a, a, a, a), base).fields, "same rename")
  assert.include(describeExchange(evidence(a, a, base, a), base).fields, "no competing title")
  assert.include(
    describeExchange(evidence(base, base, base, base, 0), base).note,
    "Nothing new to exchange"
  )
})

for (const shared of ["Buy milk", "Oat milk", "Almond milk", "Soy milk"]) {
  it("chooses two actual competing titles after shared title " + shared, () => {
    const [a, b] = conflictTitles(shared)
    assert.notStrictEqual(a, b)
    assert.notStrictEqual(a, shared)
    assert.notStrictEqual(b, shared)
  })
}
