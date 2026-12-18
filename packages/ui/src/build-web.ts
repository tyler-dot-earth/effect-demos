import { build } from "esbuild"
import { createHash } from "node:crypto"
import { Effect } from "effect"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { fileURLToPath, pathToFileURL, URL as NodeURL } from "node:url"
import { renderIndex } from "./prerender.ts"

const root = fileURLToPath(new NodeURL("../../../", import.meta.url))

export const buildWeb = async (directory = resolve(root, "public")) => {
  const template = await readFile(new NodeURL("../index.html", import.meta.url), "utf8")
  const shell = await Effect.runPromise(renderIndex(template))
  await mkdir(directory, { recursive: true })
  await Promise.all(
    ["web", "cases"].map((name) =>
      build({
        absWorkingDir: root,
        entryPoints: ["packages/ui/src/" + name + "-main.ts"],
        outfile: resolve(directory, name + ".js"),
        bundle: true,
        format: "esm",
        minify: true,
        logLevel: "warning"
      })
    )
  )

  // Tie cached documents to their exact hydration bundle. During a static refresh
  // an old/new asset mismatch fails integrity instead of hydrating a different tree.
  const digest = createHash("sha384")
    .update(await readFile(resolve(directory, "web.js")))
    .digest("base64")

  const html = shell.replace(
    'src="/web.js"',
    `src="/web.js?v=${encodeURIComponent(digest)}" integrity="sha384-${digest}"`
  )

  // Publish the document only after both entry points are ready.
  const staging = resolve(directory, "index.html.tmp")
  await writeFile(staging, html)
  await rename(staging, resolve(directory, "index.html"))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await buildWeb()
}
