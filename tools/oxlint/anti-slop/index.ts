import { eslintCompatPlugin } from "@oxlint/plugins"
import { noManualEffectErrorTagRule } from "./effect/rules/no-manual-effect-error-tag.ts"
import { preferEffectMatchRule } from "./effect/rules/prefer-effect-match.ts"
import { noModuleMockingRule } from "./rules/no-module-mocking.ts"
import { requireReadableSpacingRule } from "./rules/require-readable-spacing.ts"

export default eslintCompatPlugin({
  meta: { name: "anti-slop" },
  rules: {
    "no-manual-effect-error-tag": noManualEffectErrorTagRule,
    "prefer-effect-match": preferEffectMatchRule,
    "no-module-mocking": noModuleMockingRule,
    "require-readable-spacing": requireReadableSpacingRule
  }
})
