# Contributing to effect demos

Todos is the canonical integrated learning and reference example for readers
and coding agents. Keep the app’s deliberately ordinary domain useful while
showing how the pieces fit together. Experiments should wrap or explain those
pieces, bridge a documented API to an observable scenario and compose with the
app. Add a separate page only when isolating the idea teaches something the
main app cannot show clearly. Some extra machinery is intentional
when it teaches a useful boundary. Explain its cost instead of hiding it.

## Where to look first

- For domain modeling, stories and proofs, start with
  [the Alchemy Domain skill](.claude/skills/alchemy-domain/SKILL.md)
  copied from Alchemy revision `7a86cceaf`.
- For the frontend, follow [the Effect UI guide](.claude/skills/alchemy-domain/references/frontend/effect-ui.md)
  and the app in `packages/ui`. The guide bundled with Domain beta.88 uses Foldkit.
- For Effect patterns, read the examples in `node_modules/effect/ai-docs/src/`
  after installing. Check examples against the pinned public APIs and workspace compiler.

## Design and testing

- Keep Home (`all`) and Work (`work`) authoritative keyed views. Home is the
  legacy default, Work is for sam and alex. Check requested membership before
  state/receipt lookup and actual membership in decisions. Guard reads and watches.
  Move one todo through one event and named source/destination routes, with expected
  list checks, per-list History IDs/cursors and no restarted clear deadline.
  Preserve every original Verify rule, reachability and real-story cross-check.
  Increase search budget rather than truncate depth or allow incomplete coverage
- Keep HTTP streaming identity distinct from WebSocket upgrade identity. The pinned
  Domain WebSocket transport drops client headers on live reads. This name-based
  demo uses protocolHttp for todo streams and a separate presence socket. A platform
  may poll keys behind the stream. Test actual connect.ts, not just in-process clients
- Scope query keys, optimistic patches, History feeds and confirmations by list.
  Use dropPrevious for changed keys and the documented zero idle retention for
  unused TodoList streams. Keep original Add list/input/IDs through navigation.
  A list change never clears an active title or makes a denied Add consume it
- Keep changed API previews isolated from old backends and their hydration assets.
  Build to an explicit output directory and never mix new clients into retained data
- Keep the default todo domain boring and authoritative. Prefer useful app
  integration with a deeper opt-in explanation over another unrelated lab
- Use the shared typed navigation. Active Todos must not reload. Main-app
  Cases and lab links preserve the original tab in a clearly labeled separate tab.
  Carry only validated actor/list/tab context, never local state or command IDs.
  Derive browser titles from those same typed labels. Embedded Todos screens
  receive their page title so multiple mounted roots agree
- Distinguish authoritative todos from the bounded per-mount local title shelf.
  Saving or resuming a title must not Add it, overwrite active text or touch
  an uncertain command’s input or identity
- Prefer small public APIs and the pinned Effect/Alchemy guides shipped in the
  installed packages over memory of a different version
- Use Effect services and scoped Layers for disposable resources, atomic state
  transitions for engine state and component Models for local UI drafts
- Use Effect UI and its kit as the UI reference, including labels, keyboard
  behavior, focus, dismissal and accessible status feedback
- Reuse domain schemas, adapters, middleware and handlers. Inject faults at a
  boundary rather than add demo-only conditions to the domain's rules
- Separate command identity, domain event identity, workflow delivery keys and
  inspector replay. Never infer exactly-once external effects from a receipt
- Keep frozen rendering pure and hydration markup user-independent. Browser
  subscriptions and writes belong at the scoped live edge. The main shelf
  bridges derived Atom streams through recorded queries. The live UiAtom lab
  teaches the pinned registry paint limitation without custom inspector code
- Preserve Verify proofs, reachability, locks and real-story cross-checks. The
  handoff uses its existing per-offer identity in declarative Activity code.
  The companion lab teaches Activity.idempotencyKey. Do not weaken checks to
  force an API into the authoritative model
- Treat static preview refresh and backend code as different operations.
  Asset updates must preserve HTML/hydration-bundle pairing and do not apply
  backend changes or authorize resetting in-memory data
- Teach at the point of use in a short How it works disclosure, closed by default.
  Start with an everyday mental model, then actions, observed effects and why each
  significant API participates. Keep README concepts and module links in parity
  with the typed learning content and its tests. Link matching pinned public APIs
  in a safe separate tab without a referrer. Do not fetch docs on mount or pull
  lab engines into the main entry just to teach them. Distinguish controlled Cases,
  disposable labs, authoritative data and CLI/proof/deployment-only paths
- A demo needs a question, try steps, expected observations, explanation, limits,
  working relative source/test links and a relevant upstream guide in README
- Prefer deterministic barriers, TestClock and real internal collaborators in
  tests, mocking only system boundaries and checking meaningful negative cases
- New browser labs must run offline with networking blocked and dispose pending
  work on Reset, without sharing state with the default app or other worlds
- Avoid dependencies, alternate stores or generic frameworks added solely to
  exercise a module. Use the smallest example that teaches the distinction
- Call the /cases page Cases in navigation, headings and docs. App-authored
  Case.make values describe starting screen states and BrowserCase.mount draws
  them. Some use fixtures, some in-memory Alchemy scenarios. They are not
  auto-generated by Alchemy, nor the same thing as the Scene testing API
- State that mutations in Cases stay pending. Keep the interactive labs distinct
  and use human case labels with secondary stable code identifiers
- Style outer cards explicitly, never every section under #cases. Keep a short
  starting instruction and an observable result in view, with technical controls
  and traces in native disclosures
- Preserve existing cases and labs and document version limitations honestly

## Before committing

Run `pnpm format`, then `pnpm lint` and `pnpm typecheck` for fast feedback.
Keep each view easy to scan. Name the rows, inputs, and actions before composing
the screen. Check the return value of any DOM method before applying a lint fix.
Check the reason behind each finding. For example, when an array might be
empty, handle that case or assert the required item exists in the test.
Keep the full preset, indexed access checks and test assertions in place.
Flag false positives for review before adding any suppressions or exclusions.
Keep the vendored [anti-slop rules](tools/oxlint/anti-slop/README.md) intact.

Alchemy checks the tokens of each rule against `Todos.lock.json`.
Three properties in `Todo.aggregate.ts` and `Todos.model.ts` use `oxfmt-ignore`
because adding parentheses changes those tokens. Keep the lock intact when
formatting code.

Fix Effect warnings at the source.
Experimental and unstable API suggestions are expected here.
If the [compiler test](test/effect-compiler.test.ts) reports missing diagnostics,
run `pnpm run prepare` and restart the workspace TypeScript server.

Run focused tests while iterating, then `pnpm check`, `pnpm build:web` and
`git diff --check`. Check README links against tracked files, not ignored installed
paths. Bundling and DOM tests do not prove native layout, physical focus, network
failure recovery or durable process-restart behavior. Keep commits scoped to a
completed experiment and its documentation.
