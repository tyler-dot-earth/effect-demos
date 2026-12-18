// Explain observed projection values, not a preferred winner or expected script.
import type { Draft, Exchange } from "./eventlog-lab.ts"

type Task = typeof Draft.Type

export const sameTask = (a: Task | null, b: Task | null) =>
  a === b || (a !== null && b !== null && a.title === b.title && a.done === b.done)

export const describeExchange = (exchange: typeof Exchange.Type, base: Task) => {
  const { before, after, added } = exchange

  const a = before.A.fields!,
    b = before.B.fields!

  const merged = after.A.fields!,
    whole = after.A.whole!

  const converged = sameTask(merged, after.B.fields) && sameTask(whole, after.B.whole)

  const titleA = a.title !== base.title,
    titleB = b.title !== base.title

  const renamed = titleA || titleB
  const checked = a.done !== base.done || b.done !== base.done
  const conflict = titleA && titleB && a.title !== b.title
  const sameRename = titleA && titleB && a.title === b.title

  const separateFields =
    (titleA && !titleB && a.done === base.done && b.done !== base.done) ||
    (titleB && !titleA && b.done === base.done && a.done !== base.done)

  const lost = [
    renamed && !conflict && whole.title !== merged.title ? "The rename was replaced." : "",
    checked && whole.done !== merged.done ? "The completion change was replaced." : ""
  ].filter(Boolean)

  const kept =
    (!renamed ||
      [a.title, b.title].filter((title) => title !== base.title).includes(merged.title)) &&
    (!checked || merged.done !== base.done)

  return {
    heading: !converged
      ? "The devices still differ"
      : added === 0
        ? "Already in sync"
        : conflict
          ? "One title has to win"
          : kept && separateFields
            ? "Both edits survived"
            : kept && (renamed || checked)
              ? "Your saved changes arrived"
              : "See what survived",
    note: !converged
      ? "Inspect the raw states below before drawing a conclusion."
      : added === 0
        ? "Nothing new to exchange. Syncing again did not add journal entries."
        : conflict
          ? "The two titles can’t both fill one title field. The higher entry ID decides."
          : kept && separateFields
            ? "Each device changed a different field, so merging kept both."
            : sameRename
              ? "Both devices saved the same title, so there was no title conflict."
              : kept && renamed && checked
                ? "The title and completion changes survived the field merge."
                : kept && renamed
                  ? "Only the title changed. It reached both devices."
                  : kept && checked
                    ? "Only completion changed. It reached both devices."
                    : !renamed && !checked
                      ? "No saved field values changed."
                      : "Some saved changes are missing. Inspect the states below.",
    whole: conflict
      ? "The higher entry ID kept “" + whole.title + "” for the whole task."
      : lost.length > 0
        ? lost.join(" ")
        : "No saved edit was lost in this exchange.",
    fields: !converged
      ? "The device results differ. Inspect the raw states before deciding what survived."
      : conflict
        ? "Only one title fits. The higher entry ID kept “" + merged.title + "”."
        : !kept
          ? "Not every saved change is present. Inspect the actual states below."
          : sameRename && !checked
            ? "Both devices saved the same rename. There was no title conflict."
            : renamed && checked
              ? "The rename and completion are both here."
              : renamed
                ? "The saved rename survived. There was no competing title."
                : checked
                  ? "The completion change survived. There was no competing field edit."
                  : "No saved fields changed."
  }
}

// Three candidates leave two distinct choices even after a previous conflict.
export const conflictTitles = (base: string) => {
  const candidates = ["Oat milk", "Almond milk", "Soy milk"].filter((title) => title !== base)

  return [candidates[0], candidates[1]] as const
}
