import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"

it("the workspace compiler rejects a discarded Effect", () => {
  // Keep the intentionally broken example out of the project and editor.
  const dir = mkdtempSync("test/.compiler-")

  try {
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: "../../tsconfig.json",
        include: ["example.ts"]
      })
    )
    writeFileSync(
      join(dir, "example.ts"),
      `import { Effect } from "effect"
export function example() {
  Effect.succeed(42)
}
`
    )

    const result = spawnSync(
      process.execPath,
      ["node_modules/typescript/bin/tsc", "--project", dir, "--pretty", "false"],
      { encoding: "utf8", timeout: 15_000 }
    )

    if (result.error) {
      throw result.error
    }

    const output = result.stdout + result.stderr
    expect(output, "Missing Effect diagnostics? Run pnpm run prepare.").toMatch(
      /example\.ts\(3,3\): error TS377001:/
    )
    expect(result.status).toBeGreaterThan(0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 20_000)
