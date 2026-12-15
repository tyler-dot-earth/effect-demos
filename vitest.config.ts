import { configDefaults, defineConfig } from "vitest/config"

// nix-direnv links a second copy of the source tree into its cache.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, "**/.direnv/**"] }
})
