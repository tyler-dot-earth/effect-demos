import cloudflare from "@cloudflare/oxlint-config"
import { defineConfig } from "oxlint"

export default defineConfig({
  extends: [cloudflare],
  // Keep Oxlint’s built-in correctness checks alongside the preset.
  categories: { correctness: "error" },
  env: cloudflare.env,
  ignorePatterns: cloudflare.ignorePatterns,
  options: cloudflare.options,
  jsPlugins: [{ name: "anti-slop", specifier: "./tools/oxlint/anti-slop/index.ts" }],
  rules: {
    "anti-slop/require-readable-spacing": "error",
    "anti-slop/no-module-mocking": "error",
    "anti-slop/no-manual-effect-error-tag": "error",
    "anti-slop/prefer-effect-match": "error"
  }
})
