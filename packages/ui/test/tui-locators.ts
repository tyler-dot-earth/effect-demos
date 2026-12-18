// How to find things on the terminal screen.
import { Locator } from "effect/ui/testing"

export const input = Locator.tag("input")
export const list = Locator.tag("select")

// A list's rows are a prop, not text, so they need their own locator.
export const listShowing = (row: string) =>
  Locator.make(`a list showing "${row}"`, (root) =>
    list.all(root).filter((node) => JSON.stringify(node.props?.["options"])?.includes(row))
  )

export const titled = (status: string) =>
  Locator.make(`a box titled "${status}"`, (root) =>
    Locator.tag("box")
      .all(root)
      .filter((node) => JSON.stringify([node.props, node.attrs]).includes(status))
  )
