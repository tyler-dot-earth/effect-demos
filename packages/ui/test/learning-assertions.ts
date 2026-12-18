import { assert } from "@effect/vitest"
import type { Lesson } from "../src/learning/view.ts"

// Check the real mounted disclosure, including links that must not discard work.
export const expectLesson = (root: ParentNode, lesson: Lesson) => {
  const details = root.querySelector<HTMLDetailsElement>('[data-lesson="' + lesson.id + '"]')!
  assert.exists(details)
  assert.isFalse(details.open)
  assert.strictEqual(details.querySelector("summary")!.textContent, "How it works")
  details.open = true
  assert.include(details.textContent, lesson.lead)
  assert.strictEqual(details.querySelectorAll(".learning-steps > li").length, lesson.steps.length)
  const expected = [lesson.primary, ...lesson.steps.flatMap((step) => step.links)]
  const links = Array.from(details.querySelectorAll<HTMLAnchorElement>("a"))
  assert.deepStrictEqual(
    links.map((link) => link.getAttribute("href")),
    expected.map((link) => link.href)
  )

  for (const link of links) {
    assert.strictEqual(link.target, "_blank")
    assert.isTrue(link.relList.contains("external"))
    assert.isTrue(link.relList.contains("noopener"))
    assert.isTrue(link.relList.contains("noreferrer"))
    assert.strictEqual(link.getAttribute("referrerpolicy"), "no-referrer")
    assert.include(link.getAttribute("aria-label"), "opens in a new tab")
    const event = new MouseEvent("click", { bubbles: true, cancelable: true })
    // Observe the app handler before preventing actual test-window navigation.
    let prevented: boolean | undefined

    const observe = (e: Event) => {
      prevented = e.defaultPrevented
      e.preventDefault()
    }

    document.addEventListener("click", observe, { once: true })
    link.dispatchEvent(event)
    assert.strictEqual(prevented, false)
  }

  details.open = false
}
