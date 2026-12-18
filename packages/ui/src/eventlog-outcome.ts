// Explain observed projection values, not a preferred winner or expected script.
import type { Draft, Exchange } from "./eventlog-lab.ts"

type Task = typeof Draft.Type

export const seededTask = (task: Task | null) => {
  if (!task) {
    throw new Error("Expected a seeded draft on each device")
  }

  return task
}

export const sameTask = (a: Task | null, b: Task | null) =>
  a === b || (a !== null && b !== null && a.title === b.title && a.done === b.done)

export const describeExchange = (exchange: typeof Exchange.Type, base: Task) => {
  const { before, after, added } = exchange

  const a = seededTask(before.A.fields),
    b = seededTask(before.B.fields)

  const merged = seededTask(after.A.fields),
    whole = seededTask(after.A.whole)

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

  const summary = () => {
    if (!converged) {
      return {
        heading: "The devices still differ",
        note: "Inspect the raw states below before drawing a conclusion."
      }
    }

    if (added === 0) {
      return {
        heading: "Already in sync",
        note: "Nothing new to exchange. Syncing again did not add journal entries."
      }
    }

    if (conflict) {
      return {
        heading: "One title has to win",
        note: "The two titles can’t both fill one title field. The higher entry ID decides."
      }
    }

    if (kept && separateFields) {
      return {
        heading: "Both edits survived",
        note: "Each device changed a different field, so merging kept both."
      }
    }

    const heading =
      kept && (renamed || checked) ? "Your saved changes arrived" : "See what survived"

    if (sameRename) {
      return { heading, note: "Both devices saved the same title, so there was no title conflict." }
    }

    if (!renamed && !checked) {
      return { heading, note: "No saved field values changed." }
    }

    if (!kept) {
      return { heading, note: "Some saved changes are missing. Inspect the states below." }
    }

    if (renamed && checked) {
      return { heading, note: "The title and completion changes survived the field merge." }
    }

    return {
      heading,
      note: renamed
        ? "Only the title changed. It reached both devices."
        : "Only completion changed. It reached both devices."
    }
  }

  const fieldResult = () => {
    if (!converged) {
      return "The device results differ. Inspect the raw states before deciding what survived."
    }

    if (conflict) {
      return "Only one title fits. The higher entry ID kept “" + merged.title + "”."
    }

    if (!kept) {
      return "Not every saved change is present. Inspect the actual states below."
    }

    if (sameRename && !checked) {
      return "Both devices saved the same rename. There was no title conflict."
    }

    if (renamed && checked) {
      return "The rename and completion are both here."
    }

    if (renamed) {
      return "The saved rename survived. There was no competing title."
    }

    return checked
      ? "The completion change survived. There was no competing field edit."
      : "No saved fields changed."
  }

  const wholeResult = lost.length > 0 ? lost.join(" ") : "No saved edit was lost in this exchange."

  return {
    ...summary(),
    whole: conflict
      ? "The higher entry ID kept “" + whole.title + "” for the whole task."
      : wholeResult,
    fields: fieldResult()
  }
}

// Use the first two alternatives distinct from the current title.
export const conflictTitles = (base: string): readonly [string, string] => {
  if (base === "Oat milk") {
    return ["Almond milk", "Soy milk"]
  }

  return ["Oat milk", base === "Almond milk" ? "Soy milk" : "Almond milk"]
}
