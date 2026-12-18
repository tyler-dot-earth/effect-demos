import { assert, it } from "@effect/vitest"
import { readFileSync, existsSync } from "node:fs"
import { URL as NodeURL, fileURLToPath } from "node:url"
import { build } from "esbuild"
import { todosLesson } from "../src/learning/todos.ts"
import { atomsLesson } from "../src/learning/atoms.ts"
import { casesLesson, chaosLesson, handoffsLesson, eventlogLesson } from "../src/learning/labs.ts"

const root = fileURLToPath(new NodeURL("../../../", import.meta.url))
const lessons = [todosLesson, casesLesson, chaosLesson, atomsLesson, handoffsLesson, eventlogLesson]

it("page module references stay in the README and match pinned installed Effect modules", () => {
  const readme = readFileSync(root + "README.md", "utf8")

  for (const lesson of lessons) {
    assert.include(readme, "#learn-" + lesson.id)

    for (const reference of [lesson.primary, ...lesson.steps.flatMap((step) => step.links)]) {
      const url = new URL(reference.href)
      assert.strictEqual(url.protocol, "https:")
      assert.strictEqual(url.search, "")
      assert.include(readme, "](" + reference.href + ")")

      if (url.hostname === "effect.website") {
        const module = url.pathname.replace("/docs/v4/api/effect/", "")
        assert.isTrue(existsSync(root + "node_modules/effect/src/" + module + ".ts"), module)
      } else {
        assert.isTrue(["alchemy.run", "ui.effect.website"].includes(url.hostname), reference.href)
      }
    }
  }
})

it("normal web teaching does not pull sandbox engines or lab lessons into the main bundle", async () => {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["packages/ui/src/web-main.ts"],
    bundle: true,
    format: "esm",
    write: false,
    metafile: true,
    logLevel: "silent"
  })

  const inputs = Object.keys(result.metafile.inputs)
  assert.include(inputs, "packages/ui/src/learning/todos.ts")

  for (const forbidden of [
    "learning/labs.ts",
    "learning/atoms.ts",
    "chaos-world.ts",
    "notify-lab.ts",
    "eventlog-lab.ts"
  ]) {
    assert.isFalse(
      inputs.some((path) => path === "packages/ui/src/" + forbidden),
      forbidden
    )
  }
})
