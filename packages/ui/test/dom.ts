import { assert } from "@effect/vitest"

export function elementOf<A extends Element>(
  element: Element | null | undefined,
  kind: { new (): A; name: string }
): A {
  assert.instanceOf(element, kind)

  return element
}
