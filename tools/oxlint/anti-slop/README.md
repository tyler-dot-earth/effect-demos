# Additional Oxlint rules

[Cloudflare’s preset](../../../oxlint.config.ts) already covers many of
[anti-slop’s checks](https://github.com/dmmulroy/anti-slop).
The local [entry point](index.ts) registers four more.

- `require-readable-spacing` separates groups of statements with blank lines.
- `prefer-effect-match` flags ternaries comparing the same value to several literals.
- `no-manual-effect-error-tag` flags manual tag checks inside broad Effect catch handlers.
- `no-module-mocking` flags Jest and Vitest module mocks. The hydration test supplies its in-memory connection through Effect context.

## Updating the rules

The rule files, helpers, and vendor directory come unchanged from
[dmmulroy/anti-slop at 63dbb09](https://github.com/dmmulroy/anti-slop/tree/63dbb09f73438e550a6991dc6d778f979ffbf183/src).
Keep the [MIT license](LICENSE), the [ESLint Stylistic license](vendor/eslint-stylistic/LICENSE),
and [upstream notes](vendor/eslint-stylistic/UPSTREAM.md) with them.
Preserve the local entry point when refreshing the selected files.
Match the exact versions of `@oxlint/plugins` and `oxlint`, then run `pnpm check`.
