# effect + alchemy todos

A learning playground and a reference you can share. Start with Todos, the
integrated example of how the pieces fit together. Its deliberately ordinary
domain connects the web and terminal UIs, API, commands, events, live views,
scheduling and workflows. Individual experiments wrap or explain those pieces
when isolating a boundary makes it easier to understand.
Each experiment gives people learning Effect and coding agents a runnable example,
its source and a test that shows where the idea stops working.
Some extra machinery is intentional when it helps explain a useful boundary.
See [AGENTS.md](AGENTS.md) for the contributor approach.

The todo app is written once as a [domain model](packages/domain/src/Todos.model.ts).
The server, typed client, CLI, web UI, terminal UI, plain HTTP API, OpenAPI docs and agent tools all come from it.

Built on Effect v4, [Alchemy Domain](https://alchemy.run/domain/), and Effect UI.
This checkout pins Effect 4.2.1 and Alchemy Domain 2.0.0-beta.88.
Their APIs are still changing. Use the lockfile and the installed guides when exploring.

The shared navigation makes Todos home. The integrated app has two real named
lists, Home and Work, with membership, moves and per-list History.
See [Home and Work](#home-and-work) to try the complete flow. Browser titles use its active typed
label, such as “Handoffs · effect todos”, with Cases as the `/cases` fallback. Cases and labs opened from Todos use a separate
tab so an active draft or uncertain Add stays in the original tab. The current
Todos link stays on the page. Return links carry only the validated actor and
current list and Todos/History tab, never draft text or command identity. API docs open in
a labeled separate tab.

## start with Todos

[Run the demo](#run-it) in a disposable environment, then open `/`.

1. Type an idea in New todo. Open Local drafts and set it aside, then resume it
   into an empty input. This is local memory, with no todo created yet.
2. Add it. The domain commits an event, the list updates and confirmed feedback
   appears. Open the same actor in the terminal to watch the same live data.
3. Switch to History and back. Your next typed title and unresolved Adds stay
   in this mounted app. Tick a todo to see optimistic feedback and its estimated
   auto-clear bar. The server does the clearing.
4. Give an unticked todo to another demo actor. The real handoff waits for
   acceptance, decline or expiry. Notification identity and receiver
   deduplication have different jobs from Add receipt identity.
5. Open a deeper example from the shared navigation. From Todos these links
   clearly open a separate tab, keeping the main app and its pending work open.
   Cases and labs never connect to the app’s backend.

| Main app piece | Source | Tests | Deeper explanation |
|---|---|---|---|
| Add and live views | [Adapter](packages/ui/src/data.ts) | [Recovery](packages/ui/test/add-recovery.test.ts) | [Chaos](#chaos-sandbox) |
| Local saved titles | [Shelf](packages/ui/src/drafts.ts) | [Bounds](packages/ui/test/drafts.test.ts) | [Offline drafts](#two-device-draft-lab) |
| Shared derived state | [Readers](packages/ui/src/draft-shelf.ts) | [Hydration](packages/ui/test/hydration.test.ts) | [Atoms](#live-atom-example) |
| Handoff delivery | [Saga](packages/domain/src/HandOff.saga.ts) | [Receiver](packages/domain/test/notification-delivery.test.ts) | [Handoffs](#handoff-notification-lab) |
| HTTP and client identity | [API](packages/domain/src/Todos.api.ts) | [Boundaries](packages/server/test/boundary-lab.test.ts) | [Runnable recipe](#runnable-boundary-examples) |

The [longer todo tour](#follow-one-todo) follows the actual command through the
client, domain, event, projections and live watch. Cases shows controlled starting states, and labs explain individual boundaries.
They are parts of the same app, not another source of authoritative todo data. No offline merge behavior from a lab is silently added to domain todos.

## Home and Work

Home is the default list and is open to every valid demo actor. Work is shared
by `sam` and `alex`. These are two predefined memberships, not accounts or an
admin system. Anyone can choose a demo name. This is where permission checks
belong, not a claim that a name header authenticates a real person.

1. Open [Home as Sam](http://localhost:1337/?as=sam) and Add a title.
2. Choose **move to Work** on your own todo. Switch to Work and see the same
   todo, then open History. Home has `moved out`, Work has `moved in`.
3. Open [Work as Alex](http://localhost:1337/?as=alex&list=work). Both people
   see the shared list, but only the owner can change or move a todo. Sam can
   offer it to Alex, who must accept before ownership changes.
4. Open [Work as guest](http://localhost:1337/?as=guest&list=work). Access is
   refused, without titles or history. Choose Home to continue, or use the
   separate Sam/Alex links. A denied new Add leaves typed text intact.
5. Try [Work History](http://localhost:1337/?as=sam&list=work&tab=history),
   switch lists and use Back/Forward. List, actor and tab compose. Missing or
   invalid list values select Home. Active drafts and unresolved Adds stay in
   the mounted app. Return navigation carries only validated context.
6. Start a fresh or **Reset** [Chaos](http://localhost:1337/cases?chaos=1) world.
   Open **Try another delivery scenario** and choose **retry across lists**.
   Choose **Home**, Add a title, switch to **Work**, then open **Original Add
   identity** before **retry add** removes that detail. Choose **Inspect saved state**. The original
   list, input, todo ID and command ID are retained. There is one Home todo,
   no Work todo and the same version-one receipt. A fresh Work Add has a new
   identity. No local state or command IDs are stored in URLs or storage.

[Membership](packages/domain/src/List.ts) is one fixed policy. It is enforced
before cached command receipts through [ListAccess middleware](packages/domain/src/ListAccess.middleware.ts),
in [aggregate decisions](packages/domain/src/Todo.aggregate.ts), and in the
[View validator](packages/domain/src/TodoList.view.ts),
[HistoryFeed validator](packages/domain/src/HistoryFeed.stream.ts) and
[paged History handler](packages/domain/src/RecentHistory.query.ts).
Headerless reads stay `guest` for Home compatibility. Writes still require a
valid `x-todo-actor`. An explicit nonmember Work request receives the same
refusal for a missing or occupied ID. No member check relies on the UI.

[MoveTodo](packages/domain/src/MoveTodo.command.ts) commits one event on the
same todo aggregate. Named `source` and `destination` routes update the real
keyed views and History projections. Those two read keys converge separately,
so two independent reads are not an atomic snapshot. A strong receipt waits
for its affected views. Concurrent moves serialize on the todo. A loser whose
expected source is stale gets `ListChanged`, never a second todo. Ownership
and open-offer rules still apply, and moving a checked item does not restart
its scheduled clear. Its newly mounted countdown may have unknown elapsed time.

History storage deduplicates by `(list, event ID)`. A move keeps its event ID
in both histories. List-bound cursors prevent reuse of a Home cursor in Work.
Later Work-only changes never route back into Home. The
[memory and D1 adapter tests](packages/server/test/history-store.test.ts) use
identical expectations. The [domain tests](packages/domain/test/lists.test.ts)
cover denials, concurrency, handoff membership and the original clear deadline.
The [mounted tests](packages/ui/test/hydration.test.ts) cover list-scoped queries,
late results, preserved drafts, exact retries, routing and hydration.

The terminal uses **Ctrl+L** for Home/Work and **Ctrl+R** for History. A denied
list is a final access state, not a connection retry. Enter retains a denied
draft, while an existing Home Add can still be retried from Work. CLI shortcuts
use `--list home` or `--list work`. Raw API list keys are `all` and `work`.

```fish
# Each command targets your disposable development server, as the same demo actor
set -lx TODO_ACTOR sam
pnpm todo add "plan the week" --list work
pnpm todo list --list work
pnpm todo watch --list work
# Replace this with the ID printed by list
set todo_id paste-todo-id-here
pnpm todo move $todo_id --list work --to home
pnpm todo api move-todo --id $todo_id --list all --to work --consistency strong
pnpm todo api recent-history --list work --take 5
```

The generated HTTP, MCP and CLI calls expose the same MoveTodo and guarded
reads. Plain HTTP History uses `QUERY /RecentHistory` with
`{"input":{"list":"work"}}`, not a GET query string. See the
[HTTP tests](packages/server/test/http.test.ts), [MCP/tool tests](packages/server/test/agent.test.ts)
and [actual generated CLI test](packages/cli/test/api.test.ts).

The [connection](packages/ui/src/connect.ts) uses `Domain.protocolHttp` for
calls and live NDJSON responses, carrying simulated actor metadata on each
RPC. A streaming client is not a guarantee of no backend polling. The pinned
platform can feed an HTTP stream by polling its key. Presence retains its
separate WebSocket. This trades hibernating domain live sockets for per-call
identity on streams. No production authentication or deployment behavior is
proved here. Failed todo streams reconnect through the UI’s existing
retry subscription. The pinned Domain WebSocket live transport instead uses
upgrade cookies, not client middleware headers. This demo does not add cookie
sessions or put actor headers in live-read URLs. The
[transport tests](packages/ui/test/connect.test.ts) exercise an already-open
Sam Work stream receiving a later Alex update, guest denials, RPC metadata and
that separate upgrade limitation against disposable loopback backends.

Compatibility is deliberately local. Omitted command list fields and older
listless events mean Home, whose legacy key remains `all`. Todo IDs remain
globally unique, with an immutable title. Legacy callers can still change Home
todos, but must name Work for its writes. The new D1 schema partitions history
keys, and old unscoped history cursors are not reused. SQL schema support is
exercised only in fresh in-memory SQLite here. No stored data migration,
reset or deployment is performed. Back up local state before opting into a
new development schema, following [the reset guidance](#environments-and-reset).
An old running preview/API must keep its original hydration pair. Use a new
isolated in-memory preview with matching assets for a changed contract.

Upstream [keyed views](https://alchemy.run/domain/view/),
[named projection routes](https://alchemy.run/domain/projection/) and
[read security](https://alchemy.run/domain/view-security/) describe the public
APIs behind this feature. The page’s **How it works** connects the same actions
to these modules. Local saved titles remain per mount and actor, not per list.
They are a shelf of ideas, and Resume still requires an explicit Add in whichever
list is selected.

## find your way

| I want to… | Start here |
|---|---|
| Run the demo | [Quick start](#run-it), [environments and reset](#environments-and-reset) |
| Follow one todo | [Tour](#follow-one-todo), [auto-clear](#auto-clear), [packages](#the-packages), [source map](#read-it-in-this-order) |
| Try another person or page | [Identity and links](#who-you-are), [handoff](#handing-a-todo-over), [presence](#whos-watching) |
| Break delivery safely | [Chaos sandbox](#chaos-sandbox), [handoff acknowledgments](#handoff-notification-lab) |
| Learn the modules on each page | [Point-of-use guides](#learn-at-the-point-of-use) |
| Explore shared state | [Local shelf](#local-saved-drafts), [Live Atom example](#live-atom-example) |
| Compare offline merges | [Two-device draft lab](#two-device-draft-lab) |
| Try wire and identity boundaries | [Runnable boundary examples](#runnable-boundary-examples) |
| Understand a fleeting screen | [Intermediate states](#notice-the-intermediate-states), [inspector walkthrough](#devtools) |
| Explain a write or read failure | [Uncertain Add](#retry-an-uncertain-add), [history read states](#history-read-states) |
| Compare the surfaces | [CLI and HTTP](#play-with-it), [terminal keys](#terminal-keys), [cases](#testing-the-screens), [MCP](#agents) |
| Understand startup or replay | [Hydration](#initial-html-and-hydration), [time travel](#pause-step-and-resume) |
| Check a claim or change a rule | [Proofs](#whats-proved), [tests](#testing-the-screens), [try breaking it](#try-breaking-it) |

## run it

### Automatic project tools

The Nix flake pins Node and pnpm for Apple Silicon Macs and Linux
(x86-64 and ARM64).
With direnv hooked into your shell and nix-direnv installed, entering the
folder loads those tools. Leaving restores your previous environment.

1. Review `.envrc`, `flake.nix`, and `flake.lock` before trusting the checkout.
2. Run `direnv allow .` once here and check `node -v` and `pnpm -v`.
3. Run the commands below. Dependency installation stays explicit.

Without direnv, enter the same shell with `nix develop`.
On an Intel Mac or without Nix, install Node 26.4 or newer and pnpm 12
directly, then skip to the commands below.

### Start the app

```sh
pnpm install --frozen-lockfile
pnpm dev       # server: web UI at http://localhost:1337, API docs at /docs
pnpm tui       # in a second terminal: the same app, in the terminal
pnpm devtools  # optional: watch the terminal UI's insides at http://127.0.0.1:4774
pnpm format    # format the TypeScript sources and tests with Oxfmt
pnpm lint      # type-aware Oxlint rules for the workspace
pnpm typecheck # TypeScript and Effect diagnostics
pnpm check     # check formatting, lint, types, tests, and the proof
pnpm prove     # just the proof, with its report
```

`pnpm dev` runs the Cloudflare Worker on your machine, with no Cloudflare account.
Nothing is deployed.
Todos and their history persist locally under `.alchemy/`.
Older ownerless data may not fit the current schemas. Reset is optional and
affects much more than the list. See [environments and reset](#environments-and-reset)
for a reversible way to preserve it first.

Saving a server file reloads it.
After editing the web UI, run `pnpm build:web` and reload the page.
The root package requires Node 24 or newer. The interactive terminal UI needs
Node 26.4+ and the FFI flag already included in `pnpm tui`.
Headless terminal tests do not establish native terminal compatibility.
Commands below use fish syntax where shell variables are needed.

### Effect diagnostics in your editor

The frozen install runs `effect-tsgo patch --typescript` on the workspace
compiler. pnpm clones or copies dependencies so the patch stays local.
Use the workspace TypeScript 7 server and restart it after installing.
For Neovim, the project command is `node_modules/.bin/tsc --lsp --stdio`.
A global compiler can miss these checks.

To see the difference, put this temporary function in a file under
`packages/domain/src` and run `pnpm typecheck` or open it in the editor.

```ts
import { Effect } from "effect"

export function example() {
  Effect.succeed(42)
}
```

Stock TypeScript accepts it. Effect reports `floatingEffect` (TS377001)
because the function discards the computation. Return the Effect so the
caller can run it, then remove the example.

Both Effect errors and warnings fail `pnpm typecheck` and `pnpm check`.
Experimental and unstable APIs are deliberate here, so those notices stay
in the editor as suggestions.

The [compiler test](test/effect-compiler.test.ts) tries this same example
in a temporary project. If it passes typechecking, the patch is missing.
Run `pnpm run prepare` and restart your editor’s TypeScript server.

### environments and reset

| Environment | What survives |
|---|---|
| `pnpm dev` | Persistent local state under `.alchemy/` |
| Fresh in-memory backend | Domain and history until backend exit |
| Tests and cases | Controlled services or synthetic state |
| Mounted UI | Drafts, unresolved Add identities and notices in memory |

[The stack](alchemy.run.ts) stores Alchemy resource metadata locally.
[The Worker](packages/server/src/worker.ts) supplies Durable Objects and
[D1](packages/server/src/history-d1.ts). Rebuilding `public/` assets does not
reset those services. Reloading a page does rebuild its UI session and its
inspector timeline. Presence counts are transient connection state.

An in-memory static preview has a different lifetime from `pnpm dev`. It serves
built UI assets against a disposable domain with memory history and presence,
not the Worker’s durable storage. Reloading the browser recreates its local
shelf, drafts, retry identities and inspector history, while backend todos stay
until that backend process exits. Refreshing HTML/CSS/JS does not update backend
implementations such as the notification adapter. Backend changes only take
effect when starting a new backend, which also replaces its in-memory state.
Cases use controlled fixtures or isolated in-memory scenarios. The interactive
labs create their own disposable worlds.


**Only reset if you want a fresh local environment.** First stop `pnpm dev`
with Ctrl+C and stop any other local dev process using this checkout's state.
Disconnect terminal/CLI watchers too. Moving the whole `.alchemy/` directory
sets aside all local stack/stage metadata and provider storage under it,
including todo events, views, history, pending schedules and handoff progress.
It is not a selective repair of ownerless rows or a migration.

From the repo root, this opt-in fish example makes a unique backup directory
outside the worktree and moves the original state into it without overwriting a destination.
Do not run it while a dev process is using the state.

```fish
set demo_backup (mktemp -d ../.alchemy-backup.XXXXXX)
if test $status -eq 0
    mv -n .alchemy "$demo_backup/original"
    and printf 'Original state saved in %s/original\n' "$demo_backup"
end
```

Keep the printed backup path and keep the backup out of Git. Starting
`pnpm dev` again creates fresh local state. To restore, stop dev again and
preserve any newly created `.alchemy/` with another unique backup first.
Only when `.alchemy/` is absent, move the saved `original` directory back to
`.alchemy/`. If you opened another shell, use the printed path in place of
`$demo_backup`. Do not overwrite either environment or remove the backups.

## local saved drafts

In Todos, type a valid New todo title, open **Local drafts** and choose **Set title
aside**. The input clears only if it still contains that title. Type another idea
or leave the input empty to Resume a saved title, then use the ordinary Add
button. Resume keeps the saved copy until you explicitly Remove it. A nonempty
input blocks Resume. Pending or uncertain Adds retain their original identity.

The shelf is local presentation data, separate from authoritative todos. Leaving
or reloading clears it. Each mounted app and actor gets its own memory journal
and registry. It holds five titles and accepts 32 saves per mount, at most 64
set/remove journal entries. At the limit you can still resume, copy and remove
titles before reloading for a fresh shelf. Nothing goes in URLs or storage.

[Draft services](packages/ui/src/drafts.ts) use real `EventLog`, `EventRow` and a
single projection, bridged once through `Atom.subscriptionRef`. Derived count
and list Atoms feed `AtomRegistry.toStream` into schema-backed stream queries.
Queries record values for inspector paint rather than reading today's live
registry in an old frame. This is the smaller integration of the
[Atom example](#live-atom-example). The [two-device lab](#two-device-draft-lab)
explains event exchange and merge rules, which the app shelf does not attempt.
Both share [local journal setup](packages/ui/src/local-event-log.ts).

The shelf checks browser journal capability and disables itself without Web
Crypto's `subtle` API. This does not promise general insecure-origin support.
The existing Add path still needs `crypto.randomUUID`, and the backend needs its
own crypto runtime. The [store test](packages/ui/test/drafts.test.ts) checks real
writes, bounds and isolation. [Hydration tests](packages/ui/test/hydration.test.ts)
exercise resume through Add, retry preservation, typing during save, unavailable
browser journal capability and distinct frozen shelf frames.

See the upstream [EventRow API](https://effect.website/docs/v4/api/effect/eventlog/EventRow),
[Atom API](https://effect.website/docs/v4/api/effect/reactivity/Atom) and
[AtomRegistry API](https://effect.website/docs/v4/api/effect/reactivity/AtomRegistry).

## the packages

```mermaid
flowchart TD
  domain["@todos/domain<br/>the model, its rules, a testing kit"]
  presence["@todos/presence<br/>who's watching"]
  server["@todos/server<br/>the Worker, HTTP, MCP, D1"]
  ui["@todos/ui<br/>web and terminal"]
  cli["@todos/cli<br/>the todo command"]
  server --> domain
  server --> presence
  ui --> domain
  ui --> presence
  cli --> domain
  cli --> ui
```

The domain package knows nothing about Cloudflare, HTTP or screens.
The CLI imports the Api and client connection rather than the server.
[migrations/](migrations/) and [public/](public/) stay at the root, next to
[alchemy.run.ts](alchemy.run.ts), because the stack owns them.
The [build](packages/ui/src/build-web.ts) generates the ignored web bundles and index HTML there.

## how it fits together

```mermaid
flowchart LR
  cmd[AddTodo command] --> todo{Todo aggregate:<br/>allowed?}
  todo -->|yes| event[TodoAdded event]
  todo -->|no| rejection[TodoIdTaken rejection]
  event --> view[TodoList view]
  view -->|live| screens[every screen]
```

```mermaid
flowchart TD
  api[TodosApi] --> typed[typed client]
  api --> http[plain HTTP]
  api --> mcp[MCP tools]
  api --> clicmd[todo api]
  typed --> cli[CLI]
  typed --> web[web UI]
  typed --> tui[terminal UI]
  http --> docs[curl, OpenAPI, /docs]
  mcp --> agents[agents]
```

| path | what |
|---|---|
| `/api` | the typed client |
| `/presence` | who's watching |
| `/docs`, `/<Name>` | plain HTTP and OpenAPI |
| `/mcp` | agent tools |
| everything else | the web UI |

User commands carry a demo actor, and every listed todo has an owner.
Events keep the relevant actor or handoff parties. A timer-driven clear has
no human actor, so its history row has `by: null`.
The [Title schema](packages/domain/src/Title.ts) requires trimmed, nonempty text
of at most 80 characters.
The add form and the CLI read what you type through it, so they refuse what the domain would.

## follow one todo

Try this on a disposable demo environment. These actions create real demo
records and history in whichever backend you start.

1. Open `/?as=sam` and run `env TODO_ACTOR=sam pnpm tui` in another terminal.
   Add “buy milk” on either screen. The shared [form and update logic](packages/ui/src/logic.ts)
   validates and trims the title, allocates a todo ID and retains the intent
   separately from the next draft.
2. The [UI adapter](packages/ui/src/data.ts) turns that intent into `AddTodo`.
   The [client connection](packages/ui/src/connect.ts) sends the command over
   HTTP to `/api` with `x-todo-actor`. The terminal uses the same logic and client.
3. [TodosApi](packages/domain/src/Todos.api.ts) exposes the operation.
   [Session middleware](packages/domain/src/session.ts) supplies the actor.
   [Todo.decide](packages/domain/src/Todo.aggregate.ts) either refuses a reused
   todo ID or emits [TodoAdded](packages/domain/src/AddTodo.command.ts).
4. The aggregate's `evolve` folds the event into its state. The
   [TodoList view](packages/domain/src/TodoList.view.ts) folds it into the list.
   The [History projection](packages/domain/src/History.projection.ts) saves a
   history row, then publishes a change notification. Rejected commands emit
   no domain event. Setting a checkbox to its existing value also records none.
5. The installed adapter takes a snapshot before opening the live todo watch.
   Updates arrive through HTTP streams and each renderer draws its query result.
   The platform may poll the key behind that stream. Presence has a separate WebSocket.
   Add waits for its view receipt. The web's success toast confirms the reply,
   while a checkbox tick uses an optimistic patch. See [feedback](#success-feedback-and-completion-controls).
6. Keep one UI on [history](#history) and the other on **todos**. Tick, then
   untick the todo in the Todos view within ten seconds while watching the
   history rows arrive in the other UI. This cancels the scheduled clear.
   Or offer an unticked todo to alex and follow the [handoff process](#handing-a-todo-over).

The CLI and plain HTTP enter the same Api/domain boundary. They do not issue
Effect UI messages or use the UI's optimistic patch. See [CLI and HTTP examples](#play-with-it).

## who you are

Changing anything needs a name.
There are no accounts or authentication here. The caller chooses a demo name,
so ownership illustrates a rule rather than a security boundary.

```mermaid
flowchart LR
  client["sendAs(sam)"] -->|x-todo-actor: sam| session[Session middleware]
  session -->|CurrentActor| decide[the command's decide]
  session -->|no name| refused[401 Unauthorized]
```

- The web reads `?as=sam` in the address, defaulting to `guest`
- The terminal and CLI read actor configuration from the environment
- Plain HTTP reads the `x-todo-actor` header

Only a todo's owner can tick, remove, move or give it away, and nobody can change
it while an offer is pending. A non-owner gets `NotYours`. An owner trying to
change an offered todo gets `AlreadyOffered`. Controls reflect these rules,
and the domain enforces them even for direct API calls. Both the sender and
handoff recipient must belong to the list. Moves check source and destination
membership. Home is open to valid demo actors, while Work is for sam and alex.
The read-only middleware treats headerless reads as guest. Strict write identity
and list access also run before cached receipts are returned.

The query string selects actor, list and tab. Open
[`/?as=sam&tab=history`](http://localhost:1337/?as=sam&tab=history) to choose sam
as the demo actor and history as the page. Todos uses `/`, and history uses
`/?tab=history`. A bare `/history` is not a supported history link.
Work uses `?list=work`, for example
[`/?as=sam&list=work&tab=history`](http://localhost:1337/?as=sam&list=work&tab=history).
Missing or invalid `list` selects Home. Missing or invalid `tab` selects Todos. The typed router removes invalid tab
values rather than treating them as another page.

Tab and list clicks push browser history while preserving `as`, the other
selection, other search parameters
and unrelated fragments. Back/Forward restores the selected tab without
remounting `TodoApp`, so drafts and unresolved Adds survive. Choosing the
already-selected tab adds no history entry. Direct links work on reload because
both tabs use the root document and the same prerendered shell.

On entry, old `#/history` and `#/` links are replaced with canonical query URLs
without adding a history entry. Actor and extra parameters survive. Any explicit
query `tab` wins over the old hash, including an invalid value that falls back
to Todos. Unrelated fragments such as `#note` are left alone.

See the typed [route definitions](packages/ui/src/logic.ts),
[browser routing edge](packages/ui/src/browser-routing.ts) and
[browser entry](packages/ui/src/web-main.ts). The pinned routing guide is
installed at `node_modules/effect/ai-docs/src/90_ui/08_routing/10_routing.ts`.
The app uses `BrowserRouter.layer` and `Router.patchSearch` with history push,
not a second tab state. The terminal uses the same typed route with its
in-memory router. `/docs` and `/cases` remain separate static/server pages,
and the docs anchor uses `rel="external"` for a full page load.

Two windows with the same name share ownership rights but are still two
presence connections. The web uses `guest` for a missing or invalid actor.
The terminal and CLI try `TODO_ACTOR`, then `USER` if the first is missing
or invalid. If `USER` is missing too, they use `guest`. An invalid `USER`
fails validation when no valid `TODO_ACTOR` was selected.
[connect.ts](packages/ui/src/connect.ts) also reads `API_URL`, defaulting
to `http://localhost:1337`. For example, use
`env API_URL=http://127.0.0.1:1337 TODO_ACTOR=sam pnpm tui` to select both.

## history

The [History projection](packages/domain/src/History.projection.ts) keeps the
user-visible changes in a database. Open the web's **history** tab (`?tab=history`)
or press `ctrl+r` in the terminal.

```mermaid
flowchart LR
  event[you tick a todo] --> projection[History projection]
  projection -->|saves a row| db[(D1 database)]
  projection -->|says it changed| screens[open screens]
  screens -->|ask for the latest| db
```

The database is Cloudflare D1, which is SQLite.
[history-d1.ts](packages/server/src/history-d1.ts) declares it for local dev.

```ts
Cloudflare.D1.Database("history", { migrations: "./migrations" })
```

The UIs request 20 history entries per page, plus a cursor for the next.
The domain query defaults to 20 and permits up to 100 for callers requesting
a different `take`. See [RecentHistory.query.ts](packages/domain/src/RecentHistory.query.ts).
The web shows an **older** button, and the terminal an `older…` row, while there's more.

A new projection can replay past events, including older todos whose events
still decode under the current schemas. That is not a schema migration.
History has added, ticked, unticked, removed, cleared, offered, took-over and
kept rows. `OfferAnswered` and `OfferLapsed` are intermediate domain events,
not separate rows. The saga's final hand-over or withdrawal supplies the row.
A removed todo leaves history behind and its todo ID cannot be reused.

The domain only knows it needs somewhere to save (`HistoryStore`).
The app plugs in the database, and the tests plug in plain memory.
The [shared store suite](packages/server/test/history-store.test.ts) checks
both implementations. Pages sort newest first, breaking equal timestamps by
save order. The cursor holds both positions rather than an offset, so incoming
rows do not shift an older-page boundary. Duplicate event IDs are ignored.
See [paging and failed-read presentation](#history-read-states).

## auto-clear

Tick a todo and it disappears 10 seconds later, unless you untick it first.

```mermaid
flowchart LR
  tick[you tick a todo] --> policy[AutoClear policy]
  policy -->|schedules, 10 seconds out| clear[ClearTodo command]
  untick[you untick it] -->|policy unschedules| clear
```

- a **policy** is a standing rule that reacts to an event
- a **scheduled command** is saved with its todo, so the wait survives a server restart

Change `clearAfter` in [AutoClear.policy.ts](packages/domain/src/AutoClear.policy.ts)
to wait longer. Tick, untick, tick starts a fresh ten seconds because the named
schedule is replaced. A late clear of an unticked or removed todo does nothing.
[Story clock tests](packages/domain/test/todo.story.test.ts) observe these
boundaries without waiting in real time.
Todos that were already ticked before this existed stay until you untick and tick them again.

The web adds a thin accent bar under a checked row. A solid bar drains over
`clearAfter` from an observed unchecked-to-checked transition, including an
optimistic tick. Unticking or a rejected tick removes it immediately.
Rechecking starts a fresh estimate. Other updates do not restart it, and
returning from History uses the original observation time for that mounted
screen. Reduced motion uses ten steps instead of a smooth drain. A quiet
checkbox description explains the estimate without announcing every second.

A dashed, stationary marker means timing is unknown. `TodoItem` contains only
`done`, not a server deadline, so a late join, page reload or whole-screen
remount cannot recover an earlier check time. A remote check may reach this
screen late, while an optimistic local check can precede the server's schedule.
The bar is therefore not an authoritative ten seconds remaining. Reaching
empty never removes a row locally. Only the domain's clear event does that.

[auto-clear.ts](packages/ui/src/auto-clear.ts) owns a DOM-scoped observation map
and native transform animations. It makes no domain calls or per-frame model
updates. Inspector paint shows stationary unknown markers and runs no live
animation. [Offline DOM tests](packages/ui/test/auto-clear.test.ts) check
independent anchors, unrelated updates, untick/recheck, optimistic rollback,
row remounts, reduced motion and replay. They substitute the native animation
engine, so they do not measure real browser motion, pixels or click hit-testing.

When a live checked todo disappears, the web can show `swept away <title>`
through the same kit toast used for Add feedback. A matching `cleared` history
entry is required. Manual `removed` entries, untick/rollback, initial load and
query failure do not count. Countdown completion itself never sends a notice.
The [feedback logic](packages/ui/src/web-feedback.ts) shares the existing todo
watch and opens a temporary History feed only for a disappearance. History
saves before signaling, so a delayed projection can confirm the clear without
polling. Confirmation is bounded to two seconds, four signal-driven reads and
the latest 100 entries per read, with at most 100 pending IDs and 128 remembered
IDs. Unconfirmed or out-of-window cases stay silent. Concurrent results use
one sweep-toast slot, separate from Add toasts. Frozen paint and resume alone
never trigger confirmation. [Offline tests](packages/ui/test/sweep-feedback.test.ts)
include a real scheduled clear with History saving deliberately delayed.
Transient detection state is not restored from browser history.

## handing a todo over

You can offer one of your todos to someone else.
They take it or decline it, and after a day the offer lapses.

```mermaid
flowchart LR
  offer[OfferTodo] --> policy[HandOffs policy]
  policy -->|starts| saga[HandOff saga]
  policy -->|schedules, a day out| expire[ExpireOffer]
  saga --> notify[tell them]
  notify --> wait[wait for an answer]
  wait -->|yes| over[hand it over]
  wait -->|no, or lapsed| back[put it back]
```

- a **saga** retains durable step results so a restart can resume progress
- **compensation** returns an unaccepted offer to its original owner
- the local notifier only logs, and a notifier failure leaves the offer standing

Offer an unticked todo as sam, then open `/?as=alex`. Only alex sees take and
decline actions. Until settlement, the owner remains sam and both parties
are prevented from changing the todo. Answering and transferring ownership
are separate events. Accepting signals the saga, which later sends
`SettleOffer`. Decline or expiry withdraws the offer. Old deadlines and stale
settlements do nothing when they no longer identify the current offer.

The web can initiate an offer. The terminal can accept or decline with `y` or
`n` on the selected row, but does not have a give form. Use the
[CLI](#play-with-it) to initiate one from a terminal. The
[handoff stories](packages/domain/test/handoff.story.test.ts) cover acceptance,
decline, expiry, notifier failure and forbidden changes.

## who's watching

Both UIs count open UI connections, including their own. Presence uses plain
`effect/rpc` over a separate WebSocket and does not write domain events.

```mermaid
sequenceDiagram
  participant UI as web UI
  participant W as Worker
  participant DO as Durable Object (just one)
  UI->>W: open WebSocket /presence
  W->>DO: hand it over
  UI->>DO: Join({ surface: "web" })
  DO-->>UI: { web: 1, terminal: 0 }
  Note over UI,DO: someone starts the terminal UI
  DO-->>UI: { web: 1, terminal: 1 }
```

| part | file |
|---|---|
| contract | [rpcs.ts](packages/presence/src/rpcs.ts) |
| server logic | [handlers.ts](packages/presence/src/handlers.ts) |
| hosting | [object.ts](packages/presence/src/object.ts) |
| client | [client.ts](packages/presence/src/client.ts) |

Todos need to be kept and have rules, so they're a domain.
A head count is gone when you leave, so it's just an RPC stream.

The domain's typed client is built on `effect/rpc` too. A CLI `watch` does not
join UI presence. Each joined stream increments its surface count and decrements
it on disconnect, quit or failure. Counts are neither named users nor proof
that todos have loaded. The [presence tests](packages/presence/test/presence.test.ts)
check stream cleanup.

## notice the intermediate states

Open the inspector or compare the [Cases page](#testing-the-screens). Many
short-lived states are easier to inspect with deterministic tests than by
slowing a running app.

| What you see | What it means | Where to observe it |
|---|---|---|
| `connecting…` below the static web heading | Session props pending | [App shell](packages/ui/src/app.ts), initial [hydration test](packages/ui/test/hydration.test.ts) |
| `watching now: 1 web` with `loading todos…` | Presence ready, todo snapshot pending | Gated [reconnect test](packages/ui/test/reconnect.test.ts), inspector replay |
| Terminal `connecting…` | Terminal todo query pending | [Terminal view](packages/ui/src/tui.ts) |
| `adding…`, then a success toast | In-flight Add, then confirmed reply | [Kit test](packages/ui/test/kit.test.ts) |
| A listed todo with an uncertain Add notice | Live data arrived, reply uncertain | [Lost-reply recovery](packages/ui/test/add-recovery.test.ts) |
| A tick before the server reply | Optimistic patch, subject to rollback | [Adapter configuration](packages/ui/src/data.ts), [UI tests](packages/ui/test/ui.test.ts) |
| Old history rows with refreshing or stale text | Retained success during retry | [History tests](packages/ui/test/history.test.ts) |
| Both panels in a paused tab-transition frame | Outgoing panel retained and inert | [Inspector walkthrough](#inspect-a-tab-transition) |

Presence and todos have independent connections and timing. The web reserves
two compact identity/presence lines and a query-status row after the Add form,
so ordinary status updates do not move the tabs or form. Long content may
still grow. [Hydration](#initial-html-and-hydration) retains the static heading
and docs link rather than waiting for live data.

## what's proved

`pnpm prove` checks the rules written in `packages/domain/src/` for inputs nobody typed.

```mermaid
flowchart LR
  one[rule about one todo] -->|solver covers every case| proved([proved])
  all[rule about every todo at once] -->|search tries thousands of cases| checked([checked])
```

Rules about one todo, all proved, in [Todo.aggregate.ts](packages/domain/src/Todo.aggregate.ts):

- a listed todo has a title
- a removed todo stays removed
- a title never changes
- a new todo starts unticked
- only `MarkTodo` ticks
- `MarkTodo` does what it says
- clearing spares unticked todos
- nobody is offered their own todo
- an offered todo is unticked
- only a hand-over changes the owner
- an offered todo stays put
- a listed owner belongs to its list
- an offer targets a list member
- only MoveTodo changes the list
- an offer keeps its list

Rules about every todo at once, checked, in [Todos.model.ts](packages/domain/src/Todos.model.ts):

- every displayed todo belongs to that view’s current list
- the list shows only real todos
- every todo is on the list once
- every ordinary change reaches History once, and a move reaches both list histories
- the list knows whose it is
- eventually, nothing stays ticked off
- eventually, every offer is settled

Things that must be possible, reached, in the same model:

- a todo can be ticked off
- the list can hold two todos
- a todo can change hands

- **Proved** means a solver (Z3) shows no state or input breaks it, however many commands came before
- **Checked** means the searched command sequences found no violation, within explicit bounds
- **Eventually** describes the settled state after scheduled commands and reactions run
- **Reached** means a required scenario can happen, so refusing everything cannot satisfy the model

Two guards against weakening the claims live in [todo.rules.test.ts](packages/domain/test/todo.rules.test.ts):

- `require` fails the test if a "proved" rule slips to merely "checked"
- [Todos.lock.json](packages/domain/test/Todos.lock.json) remembers how each rule reads, so weakening or deleting one fails the test.
  To change a rule intentionally, use `env UPDATE_VERIFY_LOCK=1 pnpm prove`.
  This updates the tracked lock, so inspect that diff alongside the rule.

The new rules are required alongside all 11 prior aggregate proofs. The model
search retains depth three, both delivery faults, all original witnesses and
real-story cross-checks. It has a one-million-sequence budget and does not allow
truncation. A successful run closed at 142,087 sequences and 93,904 states.
The [explicit Sam move Story](packages/domain/test/lists.test.ts) also exercises
Home→Work with a checked todo and its original scheduled clear.

The list rules stop at "checked" because they look at every todo at once, and the prover only reasons about a fixed few.

The proofs cover the domain's rules only, not the history database, the UI, the HTTP layer, or Cloudflare.
A plain function like `describeWatching` has no way in, so it gets random inputs instead.

### the patch

[patches/](patches/) holds one small fix to `@alchemy.run/domain`, applied by `pnpm install`.
Without it the prover can't match the `History` projection to the file it's declared in.
Drop it once the fix ships upstream.

## testing the screens

```mermaid
flowchart LR
  story[story:<br/>the logic alone] --> scene[scene:<br/>click the screen,<br/>fake the answers]
  scene --> play[play:<br/>the whole thing running]
```

| kind | file |
|---|---|
| domain story | [todo](packages/domain/test/todo.story.test.ts), [handoff](packages/domain/test/handoff.story.test.ts) |
| UI story and play | [web](packages/ui/test/ui.test.ts), [terminal](packages/ui/test/tui.test.ts) |
| scene | [controlled answers](packages/ui/test/scene.test.ts) |
| case | [web](packages/ui/test/cases.test.ts), [terminal](packages/ui/test/tui-cases.test.ts) |
| random models | [fuzz](packages/ui/test/fuzz.test.ts) |
| query/cache recovery | [history](packages/ui/test/history.test.ts), [todos](packages/ui/test/reconnect.test.ts) |
| Add identity and ordering | [lost reply](packages/ui/test/add-recovery.test.ts), [bounded search](packages/ui/test/add-order.test.ts), [overlap](packages/ui/test/add-overlap.test.ts) |
| chaos world | [faults and recovery](packages/ui/test/chaos.test.ts), [built entry and frozen paint](packages/ui/test/chaos-browser.test.ts) |
| browser DOM and inspector paint | [hydration](packages/ui/test/hydration.test.ts), [kit behavior](packages/ui/test/kit.test.ts) |

A **case** is one state of the real Todos screen, authored by this app with
Effect UI `Case.make` and mounted by `BrowserCase.mount`. Its props, optional
Model/messages and supplied Layer set up that starting state. Alchemy does not
auto-generate these cases. Some run real in-memory Alchemy scenarios, while
others use fixtures. Web cases are in [web.cases.ts](packages/ui/src/web.cases.ts),
with human labels and groups in [case-catalog.ts](packages/ui/src/case-catalog.ts),
and shown at http://localhost:1337/cases.

Open a case to inspect its screen. Mutations in the
[fixture adapter](packages/ui/src/fake-server.ts) intentionally stay pending,
so changes here do not save. The older-history case can load its next fixture
page. Use Todos for the full flow or a separate interactive lab for a boundary.
The `Scene` testing API below the diagram controls interactions in tests. It is
not another name for Cases.
Terminal ones are in [tui.cases.ts](packages/ui/src/tui.cases.ts) and tested without a browser Cases page.

Cases are tied to the rest of the app so they can't quietly go stale:

- **one per way the domain says no.** A new rejection won't compile until it has a case.
- **some come from the real model.** The `shopping` case does a little shopping against the in-memory model and shows what comes out, so a changed rule changes the screen.
- **a new case needs a test line.** Each test file maps every case to something that proves it drew.
- **random models.** `fuzz.test.ts` makes up random todos, history and screen state, and checks the screen draws exactly what it was given. That's testing, not proof.

Two clocks let tests skip waiting:

- `Story.advance("9 seconds")` moves the domain's clock, for auto-clear and lapsing offers
- `TestClock.adjust("2 seconds")` moves Effect's clock, for the screen's retry timer ([reconnect.test.ts](packages/ui/test/reconnect.test.ts))

Renderer tests also vary render flushing with `first`, `last` and seed 17.
That changes which queued render is processed next. It is separate from the
domain clock, the Effect test clock and native browser paint. See the
[overlap/replay checks](packages/ui/test/add-overlap.test.ts).

## chaos sandbox

What can the client know when a request or its reply disappears?

Open [/cases?chaos=1](http://localhost:1337/cases?chaos=1), also linked from the
Cases page. This is a disposable world inside your browser tab. It starts
empty as sam and never connects to the live todos backend. The normal `/`
app, static shell hydration and terminal are unchanged. Sandbox tabs use an
in-memory router, so selecting History stays inside the sandbox.

### start with a lost reply

1. Add a todo in **Your sandbox todos**. The first Add has a one-shot lost reply
2. The default rule lets the real domain save it and update the list, but drops the reply
3. Press **Inspect saved state** and compare the saved todo, added History entry,
   committed event count with the client's uncertainty. Open **Raw backend evidence**
   or **Boundary trace** for entries and receipt details
4. Edit the draft, then retry the original Add with its retry button
5. Both calls use the same todo ID, payload and command ID, and return the same
   version-one receipt, with one added event and one todo
6. Press **Reset** before a new experiment, or reload to discard the world

The backend evidence panel is an explicit read through the original, unmodified
sandbox client. It is not fed to the app to resolve an uncertain intent. Evidence
is a bounded point-in-time read, not an atomic snapshot across the view and History
projection, so inspect again if a projection has not caught up yet.

After inspection, a status hint reports newer observed commits without refreshing
that evidence. A repeated receipt for an already committed Add leaves the hint
current. A new commit can mark it stale even if the reply is lost, and a scheduled
ClearTodo also counts. A refusal or a request lost before execution does not.

This uses a per-world `Reactivity` service around successful History projection
saves. Invalidation reruns only a local commit-count read into the authoritative
status ref. It does not poll or read todos/History behind the scenes. Projection
notifications can lag a commit. “No newer commits observed since inspection
began” describes that watermark, not proof that the two saved reads are complete,
atomic or equal to the latest backend state.

### choose what breaks

Open **Try another delivery scenario** for named plans. They arm future calls
without adding data. The starting hint follows the actual next target, including
check/uncheck for a Mark rule. Custom changes do not claim to be a named recipe.
**Network and one-shot faults** holds latency, offline, paused list delivery and
individual faults. **Boundary trace** holds the log, and **Seed, recording and
replay** holds sampling and recording controls. Held deliveries and an explicit
saved-state inspection stay beside the real Todos UI.

| Scenario | Next boundary |
|---|---|
| lost request | Before execution |
| lost reply | After genuine commit |
| reversed replies | Two held Add replies |
| optimistic rollback | Simulated Mark refusal |
| duplicate delivery | Same command twice |

- **lost request** looks uncertain like a lost reply, but inspect shows no event
  until the original intent is retried
- **reversed replies** lets you add two titles, edit the draft and release the
  second before the first, or drop either response independently by request ID
- **optimistic rollback** uses a 600 ms delay so the tick appears before a simulated
  NotYours refusal rolls it back. This is a boundary simulation, not an ownership
  decision or a changed domain rule. The trace labels it simulated only when
  that rejection actually fires. Going offline first or during latency produces
  no answer, interruption reports cancellation, and real typed failures retain
  their actual tag
- **duplicate delivery** executes the same identity and payload twice, showing
  both genuine receipts while idempotence keeps one event
- One-shot controls append up to 16 rules for the next Add or Mark. A rule is
  claimed atomically once, even with overlapping calls. Clear armed rules to return
  to ordinary delivery
- **Steady latency** delays Add and Mark by 0–2000 ms, independently of jitter.
  A held request has not executed. A held reply has already committed. At most
  16 deliveries can be held, and each has its own release/drop buttons
- **offline** breaks sandbox commands and reads, including the live list/feed.
  Restore it and the existing UI reconnect loop retries the list. Local presence
  counts this sandbox's in-memory observer, not connections to a remote server
- **pause list delivery** keeps the newest real snapshot while the backend keeps
  running, then delivers it on resume. This is client delivery lag, not a genuine
  committed consistency timeout, and it never manufactures TimedOut feedback
- **3 jittered outages** is opt-in and finite. Pinned `Schedule.jittered` varies
  each one-second spacing by 0.8–1.2, with three 300 ms offline intervals. The
  actual waits and network changes are recorded, and Reset cancels the run

### sample, copy and replay

Recording includes Add and Mark calls only, with their original list identity.
Move, remove and handoff calls obey offline mode but are not in the recording.
List navigation is UI state, not a recorded domain command.

Enter an integer **Scenario seed** and press **sample Add plan**. The installed
`Arbitrary.schema` and `sampleEffect` sample one allowed fault and bounded latency,
then show the concrete plan. The same seed repeats those choices. It does not
control browser scheduling, generated UI identities or the domain clock.

**export recording** puts JSON in the labeled text area
for copying. Paste a recording and press **reset and replay recording** to run it
in a fresh world. Imports are schema-validated data with no code evaluation,
paths, URLs or arbitrary operations. The parser distinguishes oversized input,
invalid data or timing, invalid calls and invalid settlements using tagged errors.
The capture includes actual Add/Mark inputs,
command identities, consumed faults, relative action times, steady delays,
realized jitter waits, pause/network actions and held-delivery decisions.
Replay admits each call before applying the next action, including when timestamps
match. Its one-shot belongs to the plan at that position, so a late-starting call
cannot consume a later plan's rule. A network change after dispatch may lose the
reply, while one during latency can prevent execution.

Named releases wait for that call to reach its hold or finish. At the end, replay
waits for runnable calls and their receipts, drains currently due domain reactions,
and then reads final evidence. It does not advance the domain clock or wait for
future timers. Deliberately unresolved holds become interactive again, with their
request/reply stage preserved. Controls stay inert until this point, and Reset
remains available to cancel the whole world.

This replays the client boundary, not UI gestures or drafts. It does not recreate
an unresolved Add in the form's model, trigger Add success feedback, or record
Remove/Offer/Answer actions. Use the [inspector](#devtools) to reconstruct UI states
and causal message timelines. Replaying a seed alone would not reproduce a
concurrent session, and imported action timing is not a proof of every scheduler
interleaving. Version 1 recordings remain valid. Recorded times are due times
relative to replay start, and admission or settlement barriers may postpone them.
Replay has no guessed completion delay, so a stuck client needs Reset. Unsettled
holds remain visible for manual release/drop, and later live calls receive fresh
request identities without appending the playback calls again.

Recordings stop at a 128-action, two-minute or 64 KiB prefix, and imports are
also limited to 64 KiB. The trace keeps 80 rows, evidence shows up to 100 todos and the newest
100 History entries, and the inspector retains its normal bounded timeline.
Long sessions can exceed those views of evidence, so reset for a compact example.

[chaos-world.ts](packages/ui/src/chaos-world.ts) builds real `Domain.InMemory`,
`TodosApi.layerClientInProcess`, middleware, handlers and `HistoryStoreMemory`,
with the existing no-op notifier and in-memory presence handlers. A per-world
Context service wraps that client before the production `TodosUi` adapter.
Connection, pause and active-run flags have one status ref. The bounded
[recording owner](packages/ui/src/chaos-recording.ts) handles capture and IDs,
while each replay owns its short-lived call barriers and holds use scoped cleanup.
No fault branches enter the domain or ordinary todo logic. Directly composed
children keep frozen inspector paint pure. The hidden live world still runs
while paused, as in the normal app, but painting and resuming issue no faults.

Reset closes the world scope, interrupts commands, holds and watches, and stops
scheduled work. Beta.88 uses detached scheduler fibers, so the isolated
[domain fiber owner](packages/ui/src/chaos-fibers.ts) installs a public Supervisor
only around the in-process domain client and interrupts its fibers from the
finalizer. The UI and inspector are outside that supervisor, and the package is
unchanged. The sandbox is included only in the cases bundle, not the live app's
JavaScript bundle.

[Offline tests](packages/ui/test/chaos.test.ts) exercise the real mounted world,
retry identity, overlap, optimistic rollback, delivery lag, disposal, sampling
and concrete replay. [Browser-harness tests](packages/ui/test/chaos-browser.test.ts)
execute the built entry with network APIs blocked and use the pinned inspector's
real history fold and frozen paint/resume. They do not measure native layout,
physical network faults, durable-storage recovery or every scheduling order.

### delivery identity in the app

The real [HandOff saga](packages/domain/src/HandOff.saga.ts) uses its existing per-offer `HandOffId` as `deliveryKey` in
the [Notifier contract](packages/domain/src/Notifier.external.ts). There is one notification type per offer, so this key stays
stable across attempts of that logical offer. Another offer gets another key,
even with the same title. The [demo log adapter](packages/domain/src/notifier.ts)
and the lab share a [receiver](packages/domain/src/notification-delivery.ts)
that remembers successful deliveries in scoped memory, serializes overlapping
sends and rejects changed content under a used key.

The receiver remembers at most 256 deliveries per adapter instance, eight in the
lab. At capacity it returns `NotifierDown` instead of evicting keys and silently
redelivering. Failed delivery remains retryable. The app still treats a failed
notification as a courtesy failure and leaves the offer available. It does not
automatically retry production notifications. Acceptance, decline, expiry and
compensation keep their existing rules. [Receiver and real-saga tests](packages/domain/test/notification-delivery.test.ts)
check duplicates, failures, capacity, isolation and distinct same-title offers.

This is demo delivery deduplication, not a durable inbox or exactly-once promise.
Restarting the adapter loses its memory. A real receiver would durably record
its delivery key alongside its side effect, and define retention and recovery.
The lab below makes the delivery-before-Activity-recording gap observable and
teaches `Activity.idempotencyKey("offered")` for a companion Workflow. The app’s
already-available offer identity keeps its notify Activity declarative. In the
pinned beta.88 verifier, the generator computing an Activity key inside execute
was opaque to exploration. Using the existing domain key preserves the original
proofs, reachability and real-story cross-checks without a verifier override.

## handoff notification lab

Does a recorded workflow step make an external notification happen once?

Open [/cases?handoff=1](http://localhost:1337/cases?handoff=1) from chaos or the
Cases page. This is an offline companion to the same todo handoff, with real Effect
Workflow and two fake inboxes for alex. It never sends a notification externally.

1. Press **Send offer and lose reply** and observe one delivery in each inbox
2. Press **Retry same send** on Offer 1 and compare the unchanged delivery key with
   naive count 2 and keyed count 1
3. Press **Replay recorded step** on Offer 1 while awaiting acceptance and observe
   another workflow pass with no additional send
4. Press **Accept offer**, then open **Send another offer**. Use the same title
   and see a distinct key reach both inboxes
5. Press **Reset** to dispose the world, including any suspended offers

The current offer and its next action stay above the two inboxes. Earlier offers
remain available in a disclosure, and a new offer gets its own current card.
Inbox counts and per-offer explanations use actual deliveries and workflow
passes. **Delivery details** exposes its stable key, phase and send count.

The receiver sees the first send, then the activity deliberately calls public
`Workflow.suspend` before completing. Its result is not yet recorded. Explicit
resume reruns the real workflow and its activity with the same
`Activity.idempotencyKey`. The keyed receiver suppresses the repeated delivery.
After the activity succeeds, the workflow waits on a `DurableDeferred`. Resuming
there reuses the engine's recorded activity result and skips the send.

This controlled in-memory suspension isolates the delivery-before-recording gap.
It is not a process-crash or durable-storage test, and receiver idempotence is not
an exactly-once guarantee. Each offer has its own execution identity, even when
titles match. Eight offers fit in one world. This companion leaves the ordinary
handoff's courtesy failure, acceptance, expiry and compensation unchanged, and
adds no automatic production retry. Add request retry and chaos command-recording
playback are separate mechanisms.

Read the [scoped engine](packages/ui/src/notify-lab.ts),
[UI](packages/ui/src/notify.ts), [focused tests](packages/ui/test/notify.test.ts)
and [network-blocked bundle test](packages/ui/test/labs-browser.test.ts).
Run `pnpm exec vitest run packages/ui/test/notify.test.ts packages/domain/test/handoff.story.test.ts`.
The installed `effect/workflow/Activity` guide describes memoization and stable
keys, and the upstream [Activity API](https://effect.website/docs/v4/api/effect/workflow/Activity)
and [Workflow API](https://effect.website/docs/v4/api/effect/workflow/Workflow)
provide the underlying contracts.

## two-device draft lab

Can both edits survive?

Open [/cases?eventlog=1](http://localhost:1337/cases?eventlog=1) from Cases.
Your laptop and phone start with the same unchecked **Buy milk** task. Both are
disposable, isolated from the ordinary todo app and stored data.

1. Press **Try example edits** to save `Oat milk` on the laptop and complete the
   task on the phone, using the real edit commands
2. Press **Sync devices** and read the comparison directly above the editors
3. **Replace the whole task** shows which saved edit was replaced, while
   **Merge each field** shows the actual combined task
4. **Sync again** adds no duplicate entries and keeps the useful comparison
5. Use **Reset experiment** to discard both devices and start again

You can make the edits yourself instead. Change a title and press its **Save**
button, or use the task's checkbox. Badges show which saved fields differ from
the last shared task. Typing alone does not save a title. Sync waits until you
save or discard unsaved text, and a blank title explains why Save is disabled.
Clean inputs follow the synced field-level state. Unsaved text survives another
saved edit or an earlier save finishing, and a new edit clears the old comparison.

Open **Explore conflicts and delivery order** for a different
question. **Try a title conflict** chooses two distinct titles different from
the current shared title, including after a previous merge. Sync
then shows the actual same-field winner without claiming both titles survived.
The batch-order buttons choose which import happens first, not which edit wins.
The higher journal entry ID wins a competing field, which is not a promise about
wall-clock-last-edit. Actual IDs and raw state are collapsed in a second disclosure.
The result also distinguishes matching renames, one changed field and no new work.

Each edit writes a whole-record event and an `EventRow` patch through real
`EventLog.writeMany`. The whole-record handler skips a write when a greater-ID
conflicting record exists. The installed `EventRow.handler` preserves fields
not shadowed by greater-ID patches. Sync captures real before/after projections,
exchanges encoded journal entries through `EventJournal.writeFromRemote` and
`EventLog.makeReplayFromRemote`, and returns evidence used by the explanation.
The UI keeps only unsaved text and the latest comparison in component state.
There is no background transport, socket, polling or second live state store.

This is a simulated reconnect boundary, not a syncing service. Journals and
projections are memory-only, the identity is ephemeral and nothing exercises
remote authentication, encrypted transport, restart recovery or schema migration.
The lab caps edits at 32 and entries at 66 per device. Two-edit examples need two
remaining slots. At the limit, title inputs become read-only while existing drafts
remain visible. The transport refuses a reused entry ID with different bytes
before import, because ID deduplication alone does not validate content.

Read the [replica engine](packages/ui/src/eventlog-lab.ts),
[guided UI](packages/ui/src/eventlog.ts), [outcome explanation](packages/ui/src/eventlog-outcome.ts),
[arrival/conflict tests](packages/ui/test/eventlog.test.ts),
[explanation tests](packages/ui/test/eventlog-outcome.test.ts) and
[network-blocked mounted tests](packages/ui/test/labs-browser.test.ts).
Run `pnpm exec vitest run packages/ui/test/eventlog.test.ts packages/ui/test/eventlog-outcome.test.ts packages/ui/test/labs-browser.test.ts`.
The pinned source describes row callback and schema-evolution contracts.
Upstream references are [EventRow](https://effect.website/docs/v4/api/effect/eventlog/EventRow),
[EventLog](https://effect.website/docs/v4/api/effect/eventlog/EventLog) and
[EventJournal](https://effect.website/docs/v4/api/effect/eventlog/EventJournal).
This is separate from the authoritative model's event sourcing and inspector UI replay.

## live Atom example

Can independently reactive readers share one source of sandbox state?

Open [/cases?atoms=1](http://localhost:1337/cases?atoms=1) from Cases for a
small live `UiAtom.share` example using the same isolated in-memory todo world.
Its default rule loses the first Add reply after saving. Retry that Add to recover
its original receipt, or press **hold next Add** to replace that rule.

- Hold an Add, type and submit a todo, then release its request by ID
- Compare the held list with its derived count as independent requests arrive
- Open **Trace reader and local filter**, then press **log current plan (trace only)** to add a truthful control trace without
  changing the plan or delivery state, then try the trace filters
- **Reset** closes the mounted world and registry, cancels pending
  work and mounts a fresh empty world with the default lost-reply rule

The plan reader explains future calls, not whether a call is still pending.
After a hold rule is consumed it reports normal delivery for future Adds,
while the independent list reader prompts you to release the held delivery.
**How it works** explains the setup and the separate frozen-paint test’s limits.

The four [readers](packages/ui/src/atom-example.ts) have separate subscriptions.
The trace filter stays in its own component Model. Plan, held-list and count
readers are not notified by trace-only changes, as checked through real shared
updates in the [Atom tests](packages/ui/test/chaos-atoms.test.ts).

[Read-only shares](packages/ui/src/chaos-atoms.ts) derive from one private
`Atom.subscriptionRef` bridge. `Chaos.state` remains the authority, and commands
still go through the engine. The registry stores an Atom handle, not a mirrored
status store. Schema equality suppresses unchanged selections, and the shares
have schemas for structured shared updates. Each mount builds its own
`AtomRegistry.layer` before binding readers, following the installed
`effect/ai-docs/src/90_ui/05_state/60_sharing-atoms.ts` pattern. There is no global
mutable registry or readiness query.

This separate live entry keeps the existing chaos inspector behavior. In the
pinned 4.2.1 [native paint probe](packages/ui/test/chaos-browser.test.ts), a
mount-level registry first renders plan A as `drop-reply`. After changing the
live plan to B as `hold-request`, painting saved frames A and B both reads B.
Initial mount succeeds, and resume preserves the live reader without extra
commands. This is the observed limit for that registry arrangement, not a claim
that frozen paint cannot render Atoms. The example adds no frozen-state
workaround. Use [/cases?chaos=1](http://localhost:1337/cases?chaos=1) for recorded
panel states and the existing inspector.

The upstream [UiAtom API](https://effect.website/docs/v4/api/effect/ui/UiAtom)
and [Atom API](https://effect.website/docs/v4/api/effect/reactivity/Atom) describe
the sharing and selection primitives.

The actual built `?atoms=1` entry is also tested with fetch, WebSocket and XHR
blocked, including hold/release, local filtering and Reset. These DOM checks do
not establish native layout, browser focus or physical network behavior.

## runnable boundary examples

Where does a request get refused, and what makes two Adds the same intent?

Run the disposable examples from the repo root. No dev server is needed.

```fish
pnpm lab:boundaries
pnpm lab:boundaries --json
```

The default report fits in eleven lines, showing actual outcomes, commit-count
changes, receipt equality and whether both list observers agree. `--json` emits
the full real responses, receipts, todos, History entries and observed IDs as
clean JSON on stdout. Package-runner command tracing may appear on stderr.
`References.MinimumLogLevel` is scoped only to this command, leaving application
and test logging unchanged. There is no CLI framework or connection to API_URL.

### try the HTTP boundary

The example passes real `Request` objects directly to `HttpRouter.toWebHandler`
over a disposable domain. It exercises the same generated `HttpRoutes`, schemas,
Session middleware and handlers as the ordinary server.

| Case | Status | New events |
|---|---|---|
| Blank title | 400 | 0 |
| Missing actor | 401 | 0 |
| Valid Add | 200 | 1 |
| Occupied todo ID | 409 | 0 |

A title is checked against the domain schema at the HTTP edge, rather than the
UI's trim-first input decoder. In this pinned adapter the schema-refusal response
has an empty body, which the full report records as `null`. Unauthorized and
TodoIdTaken return their actual tagged JSON errors. The successful response
contains its real stream/version receipt. The command records actual commit,
view and History counts after every case, so refusals are not inferred merely
from a status code.

### try two clients

Two independently constructed clients use the same actor and one fresh domain.
Two list watches signal readiness before writes, and a Deferred barrier releases
both concurrent calls. The report compares these cases in order.

| Case | Outcome | New events |
|---|---|---|
| Identical retries | Equal receipts | 1 |
| Same title, distinct IDs | Both accepted | 2 |
| Changed payload, accepted command ID | CommandIdReused | 0 |
| Fresh command, occupied todo ID | TodoIdTaken | 0 |

Both observers see one todo after the retry case and three after the intentional
Adds. Independent Adds may execute in either order. Their row and receipt order
is not a contract. Identity is not the title, and a fresh command ID cannot reuse
an occupied todo ID. Receipt deduplication applies to the addressed aggregate
instance and accepted command, not every external effect or every ID everywhere.

Read the [runnable source](packages/server/src/boundary-lab.ts),
[assertions and network guard](packages/server/test/boundary-lab.test.ts),
[generated HTTP surface](packages/server/src/http.ts) and
[existing UI recovery tests](packages/ui/test/add-recovery.test.ts).
Run `pnpm exec vitest run packages/server/test/boundary-lab.test.ts` for the focused
checks, including reversed independent result/observer order. The command has a
five-second bound and each observer wait is bounded. All state is discarded on
exit. It proves neither physical network delivery nor process-restart recovery.
The upstream [HttpApi guide](https://effect.website/docs/v4/api/effect/http-api/HttpApi)
and [Deferred API](https://effect.website/docs/v4/api/effect/Deferred) describe
the schemas and explicit coordination used here.

## history read states

The history component is a small example of handling a failed read in both
renderers without copying query state into the model.

- Derive loading, empty, failed, refreshing, and stale presentation from
  `h.queries.history`, using its `waiting` flag and `AsyncResult.value`
- Keep drawing the current or previous successful rows while a refresh runs or
  fails, including every loaded page
- The browser's "try history again" button and the terminal's failure row both
  issue `RetryHistory`, which invalidates only
  `TodosUi.RecentHistory.invalidate({ input: {} })`
- During retry, show loading or refreshing and suppress another retry request
- An older-page failure stays in `InfiniteData.more`. Its existing "older"
  action retries that cursor with `$.loadMore("history")`
- The independent `historyChanges` subscription still listens for notifications
  and invalidates reads, without being restarted by a read retry
- Read failures use fixed user-facing sentences. Write errors and todo-list
  reconnect behavior remain separate

The pinned component-query guide (`node_modules/effect/ai-docs/src/90_ui/04_data/10_component-queries.ts`)
keeps fetched data in query results. AsyncResult (`node_modules/effect/src/reactivity/AsyncResult.ts`)
retains the previous success, and the infinite query cache (`node_modules/effect/src/ui/Query.ts`)
keeps loaded pages on invalidation. `reset` would truncate them to the first
page, so retry invalidates instead. The Domain adapter (`node_modules/@alchemy.run/domain/src/EffectUI.ts`)
provides the paged query and its classified read errors.

[history.test.ts](packages/ui/test/history.test.ts) deterministically exercises
both renderers, the real cache, and the installed adapter with controlled reads
and feed signals, without a live server or stored app data:

```sh
pnpm test packages/ui/test/history.test.ts
```

## devtools

[Effect UI DevTools](https://www.npmjs.com/package/@effect/ui-devtools) shows every message, what it changed, and what it set off.

```mermaid
flowchart LR
  web[web UI] --> button[button in the page's bottom corner]
  tui[terminal UI] -->|needs pnpm devtools| page[http://127.0.0.1:4774]
```

In the web UI, open the bottom-corner button. Pick a component, expand an
entry and compare its model, props, query results and consequences. The
terminal sends its log to `pnpm devtools` for inspection and has no page to
paint. [web-main.ts](packages/ui/src/web-main.ts) and
[tui-main.ts](packages/ui/src/tui-main.ts) show the two integrations.

### inspect a tab transition

1. Start on todos and click **history**. Find the kit's `ClickedTab` entry.
   It emits a selection, the app asks the router to navigate, and the router
   subscription delivers `ChangedRoute` to `TodoApp`.
2. Follow the render through `Mounted` for `History`. The incoming history
   panel can mount while the outgoing todos panel is still retained. The
   outgoing panel is `inert`, so it cannot receive normal input.
3. Find `FinishedTransition`, then the outgoing children's `Unmounted`
   entries. In the other direction, the outgoing `History` instance's query
   and history-feed subscription stop when it unmounts.

The useful landmarks are
`ClickedTab → ChangedRoute → Mounted History → FinishedTransition → outgoing unmount`.
Props changes, query results, presence and other mounts can interleave, and
entry numbers vary. This is a guide to causes, not a fixed log transcript.
The shared `TodoApp` and its todo/presence subscriptions remain mounted
through the page change.

The kit retains a leaving panel until its CSS exit finishes. This demo has
no CSS exit animation, so it finishes in the pre-paint check and leaves before
the next normal browser paint. A paused reconstructed frame can still show
that intermediate tree. See the pinned Tabs contract (`node_modules/effect/src/ui/kit/Tabs.ts`),
transition helper (`node_modules/effect/src/ui/kit/internal/transition.ts`),
[web composition](packages/ui/src/web.ts) and [stylesheet](public/style.css).

### pause, step and resume

Select an entry and start time travel. Step from an initial query state to a
populated `QueryChanged todos` entry, then to a later presence or checkbox
entry. The inspector folds recorded models, props and queries and paints a
new inert copy. It is reconstructing state, not playing screenshots or undoing
backend events. A later child mount can belong to the render caused by your
selected entry, so the inspector also considers those causal mounts.

The original live tree is hidden but keeps running. New data, domain timers
and toast timers can still progress. Resume removes the copy and reveals the
current live tree, rather than restoring the selected point. Frozen paint
starts no Layer, command, subscription or query fetch/watch and takes no
normal input. See BrowserHost's pause contract (`node_modules/effect/src/ui/html/BrowserHost.ts`)
and the offline [paint/resume regression](packages/ui/test/hydration.test.ts).

Two inspector diagnostics mean different things.

| Diagnostic | Meaning here |
|---|---|
| Skipped mount | DOM hook has no paint callback |
| Feature slot fallback | Feature implementation needs a Layer that paint does not build |

Tabs focus/transition and Toast tracking can report skipped mounts while
their declarative UI still appears. A feature fallback replaces the unresolved
child with its fallback content instead.

The app used to select its whole live subtree through such a feature. It now
[directly composes the known child](packages/ui/src/app.ts), with initial
browser props recorded by a client-only query. That follows the pinned
children guide (`node_modules/effect/ai-docs/src/90_ui/02_composition/10_children.ts`)
and keeps data services at the browser edge. The
feature guide (`node_modules/effect/ai-docs/src/90_ui/02_composition/30_feature-services.ts`)
uses features when the parent should not choose the implementation.
[Hydration](#initial-html-and-hydration) still adopts the same static shell.

### follow a toast timer

Add a todo and look under `ToastProvider` for `WaitBeforeDismissal`. It is a
UI timer, not a domain write. The default wait is five seconds. Hovering,
focusing or swiping a toast, hiding the page, or losing window focus can pause
it. Moving attention to an inspector can therefore coincide with a timer
interruption. Returning to the unpaused state starts a new full wait.

`CommandInterrupted` is not itself an error or an undone Add. Inspect its
reason and references. `issued` identifies the entry and command index that
started the wait. `causedBy` identifies the fact whose handling stopped it.
They can point to different entries. An interrupted wait sends no completed
result. See the pinned Toast implementation (`node_modules/effect/src/ui/kit/Toast.ts`)
and MessageLog causality contract (`node_modules/effect/src/ui/MessageLog.ts`).

## play with it

Use two windows, `/?as=sam` and `/?as=alex`, to try handoff. In a separate
terminal, `pnpm todo watch` prints list snapshots as they change. Ctrl+C
stops it. It does not join the UI presence count.

This fish example allocates a fresh ID, adds through the generated API CLI,
then uses the friendly commands on that same todo. It changes demo data in
the running server.

```fish
set todo_id (node -p 'crypto.randomUUID()')
env TODO_ACTOR=sam pnpm todo api add-todo --id "$todo_id" --title "learn alchemy"
env TODO_ACTOR=sam pnpm todo list --open
env TODO_ACTOR=sam pnpm todo give "$todo_id" alex
env TODO_ACTOR=alex pnpm todo take "$todo_id"
```

The final transfer is a saga step, so wait until the list shows alex as owner
before changing it as alex. To explore auto-clear, use
`env TODO_ACTOR=alex pnpm todo done "$todo_id"`. To remove it instead, use
`env TODO_ACTOR=alex pnpm todo rm "$todo_id"` while it is still listed.
`decline` is the alternative to `take`. A fresh `pnpm todo add "another todo"`
chooses its own ID and prints a formatted row containing it, not just an ID.

`pnpm todo api` derives subcommands and flags from the Api schemas, with JSON
results. The friendly commands and generated calls are declared in
[cli.ts](packages/cli/src/cli.ts). Read help without guessing flag names.

```sh
pnpm todo --help
pnpm todo api --help
pnpm todo api recent-history --help
pnpm openapi
```

`pnpm openapi` prints the OpenAPI document without a server. With dev running,
`/openapi.json` serves it and `/docs` shows the interactive reference.
The plain HTTP version is derived in [http.ts](packages/server/src/http.ts).
This fish example uses a fresh ID, so it can be repeated without reusing a
removed todo's identity.

```fish
set payload (node -p 'JSON.stringify({input:{id:crypto.randomUUID(),title:"buy milk"}})')
curl http://localhost:1337/AddTodo -H 'content-type: application/json' -H 'x-todo-actor: sam' -d "$payload"
curl http://localhost:1337/TodoList/all
curl -N http://localhost:1337/TodoList/all/watch
# Stop the stream with Ctrl+C before trying the next query
curl -X QUERY http://localhost:1337/RecentHistory -H 'content-type: application/json' -d '{"input":{},"take":5}'
```

The typed client at `/api` uses HTTP calls and live NDJSON streams with actor
metadata on each RPC. A platform may poll a key behind the stream. Presence uses
a separate WebSocket.
The plain `/TodoList/all/watch` stream above uses Server-Sent Events over HTTP.
`RecentHistory` uses a JSON-bodied `QUERY` method. In the generated OpenAPI,
look under `x-oai-additionalOperations.QUERY` for that operation.
Both UIs share the list rather than filtering it to the current owner.

### terminal keys

| Key | Action |
|---|---|
| `Tab` | Switch between draft and list on todos |
| `Enter` | Add from the draft, toggle a selected todo, or activate a retry/older row |
| `d` | Remove the selected todo, subject to domain ownership rules |
| `y` / `n` | Take or decline the selected todo offered to you |
| `Ctrl+r` | Switch between todos and history |
| `Esc` | Quit |

The selection is clamped when live updates shrink the list. Web checkboxes use
the kit's Tab/Space behavior and ignore Enter. The terminal list uses Enter
instead. See [tui.ts](packages/ui/src/tui.ts),
[terminal tests](packages/ui/test/tui.test.ts) and [kit tests](packages/ui/test/kit.test.ts).

## agents

`/mcp` serves the Api as MCP tools: add, mark, remove, offer, answer, the list, and the history.
Tools act as whoever the `x-todo-actor` header names, and refusals come back as tool errors like `{"_tag":"NotYours"}`.
It uses the sessionless 2026-07-28 MCP revision.

[agent.ts](packages/server/src/agent.ts) also builds the same tools as an Effect AI toolkit, for an agent running in-process.

## read it in this order

Start with [AddTodo](packages/domain/src/AddTodo.command.ts), then follow
[the aggregate](packages/domain/src/Todo.aggregate.ts),
[the view](packages/domain/src/TodoList.view.ts) and
[the model](packages/domain/src/Todos.model.ts). Compare the
[Worker](packages/server/src/worker.ts) with
[the in-memory backend](packages/domain/src/testing.ts), then follow
[the UI adapter](packages/ui/src/data.ts), [logic](packages/ui/src/logic.ts)
and [web](packages/ui/src/web.ts) or [terminal](packages/ui/src/tui.ts) renderer.
The [tour](#follow-one-todo) follows this path in execution order.

<details>
<summary>Full source map</summary>

```
packages/domain/src/
  AddTodo.command.ts         what you can ask, what gets recorded, how it's refused
  MarkTodo.command.ts
  RemoveTodo.command.ts
  ClearTodo.command.ts       only the timer sends this one
  OfferTodo.command.ts       give a todo to someone
  AnswerOffer.command.ts     take it or decline it
  ExpireOffer.command.ts     only the deadline sends this one
  SettleOffer.command.ts     only the hand-off sends this one
  Todo.aggregate.ts          the rules, as pure functions
  TodoList.view.ts           the list, built from events
  AutoClear.policy.ts        schedules and unschedules the clear
  HandOffs.policy.ts         starts a hand-off, with a deadline
  HandOff.saga.ts            tell them, wait, hand it over or put it back
  History.projection.ts      saves every change
  RecentHistory.query.ts     asks for a page of it
  HistoryFeed.stream.ts      tells the UIs there's something new
  HistoryStore.ts            what the history needs from a database
  Session.middleware.ts      who's asking
  Notifier.external.ts       what the hand-off needs to tell someone
  Todos.handlers.ts          plugs in the code that does the doing
  Todos.model.ts             everything the domain is made of
  Todos.api.ts               what clients may call
  Todo.id.ts, Title.ts, Actor.ts, and the rejections
  session.ts, notifier.ts    both halves of who's asking, and a notifier that logs
  testing.ts                 the model in memory, for tests

packages/presence/src/       who's watching, in plain effect/rpc

packages/server/src/
  worker.ts                  hosts the model in a Cloudflare Worker
  history-d1.ts              the history database
  http.ts                    the plain HTTP version of the Api
  agent.ts                   the MCP endpoint and toolkit
  openapi.ts                 prints the OpenAPI document
migrations/                  the history table

packages/ui/src/
  app.ts                     static shell and directly composed browser content
  prerender.ts               visitor-independent HtmlServer output
  build-web.ts               generates HTML and both bundles
  browser-routing.ts         pathname router and entry-only legacy hash conversion
  web-main.ts                hydrates and enables browser devtools
  tui-main.ts                starts the terminal host and headless devtools
  connect.ts                 a typed client for a running server
  data.ts                    UI commands and live queries, derived from the Api
  logic.ts                   state, routes and actions, shared by both UIs
  web.ts                     the browser view
  web.cases.ts               every state of that view, as data
  tui.cases.ts               the same for the terminal view
  fake-server.ts             a pretend server for cases, plus `afterwards` for real data
  cases-main.ts              the Cases page that shows them
  tui.ts                     the terminal view

packages/cli/src/cli.ts      the todo command

alchemy.run.ts               the infrastructure: a Worker, which brings its database

packages/domain/test/
  todo.story.test.ts         given these events, when this command, then that
  handoff.story.test.ts      the hand-off, taken, declined and lapsed
  todo.rules.test.ts         proves the rules can't be broken
  api.test.ts                the typed client, including over a real HTTP server
packages/presence/test/      the RPCs, with no WebSocket
packages/server/test/
  http.test.ts               the HTTP API and its OpenAPI document
  agent.test.ts              the toolkit, and MCP over HTTP
  history-store.test.ts      one suite, run on memory and on D1
packages/ui/test/
  ui.test.ts                 UI logic and web view, with no browser
  scene.test.ts              click through the web view, faking the server
  cases.test.ts              every web case renders
  tui-cases.test.ts          every terminal case renders
  fuzz.test.ts               random screen states
  reconnect.test.ts          the retry timer, with a test clock
  tui.test.ts                terminal view, driven by keys
  watching.test.ts           one plain function, tried on random inputs
  history.test.ts            paging, retained results, failed reads and retry
  add-order.test.ts          bounded search of overlapping Add results
  add-recovery.test.ts       lost committed reply and identical retry receipt
  add-overlap.test.ts        out-of-order results on both renderers
  add-retry.test.ts          minimal overlap and late-refusal regressions
  kit.test.ts                confirmation ordering and checkbox behavior
  hydration.test.ts          initial HTML, DOM reuse and actual inspector paint
```

</details>

No test needs `pnpm dev` or its stored data. Domain examples use fresh memory.
[Transport tests](packages/domain/test/api.test.ts) start temporary local HTTP
servers. The [history store suite](packages/server/test/history-store.test.ts)
runs the same cases against memory and a disposable Miniflare D1 binding.
SQLite parses the migrations, then the local Worker applies them and runs the
real D1 prepared statements and batches. These tests need no Cloudflare account.

### what the checks do not establish

- Domain proofs cover pure aggregate rules. Cross-model search is bounded at
  depth 3 in [todo.rules.test.ts](packages/domain/test/todo.rules.test.ts).
  Database adapters, UI, HTTP and hosting need their own checks.
- [Story.explore](#evidence-and-bounds) checks a chosen set of UI intents and
  outcomes with explicit bounds, not every possible application interaction.
- Scenes and cases can hold a short-lived state on purpose. Renderer tests
  validate semantics without a real browser or interactive terminal.
- Happy DOM tests exercise real hydration and frozen paint, but not the
  inspector overlay iframe, native layout/focus, CSS animation or CLS.
- Lost-reply tests drop a response at an in-process boundary after commit.
  They do not establish persistent-storage crash recovery or actual network
  outage behavior.

Run the relevant test file while exploring, then `pnpm check` for the whole
suite. Build the browser artifacts with `pnpm build:web`. Tests use their own
clocks and services, so stopping the dev server is not how they simulate a fault.

## learn at the point of use

Each page has a closed **How it works** disclosure. Open it after trying the
controls to connect an observation to the module that made it possible.
Upstream links open separately without sending app state or a referrer.
The page content is [typed static data](packages/ui/src/learning/view.ts), not
another subscription or a fetching documentation widget. The
[parity test](packages/ui/test/learning.test.ts) checks its links against this guide
and the pinned Effect source modules. The installed versions remain the reference
when upstream APIs change.

<details>
<summary>Todos and History</summary>

[Open the page](http://localhost:1337/#learn-todos) and expand **How it works** · [Source](packages/ui/src/learning/todos.ts) · [Tests](packages/ui/test/hydration.test.ts)

A command asks for a change. A query reports what the UI can see, possibly later.
Add, then switch to History. TodoList is a Domain.View updated by events.
The History projection saves change rows and signals HistoryFeed. RecentHistory
queries that store by page, so Older fetches another page. Return to Todos,
type another title, open Local drafts and choose Set title aside. With the input
empty, choose Resume to put it back. Follow the receipt, event-updated View,
History store and local-only shelf separately. Presence counts RPC
connections and can arrive before todos. Pausing reconstructs recorded query
observations, not domain undo. Hydration reuses the visitor-independent shell.
The terminal, CLI, generated HTTP and MCP tools share the domain. Cloudflare,
Durable Objects and D1 are deployment wiring. The disposable local preview runs
an in-memory backend, and a static refresh does not replace it.

- [Effect UI Component](https://effect.website/docs/v4/api/effect/ui/Component), [Effect UI Command](https://effect.website/docs/v4/api/effect/ui/Command), [Alchemy commands](https://alchemy.run/domain/command/), [Alchemy Effect UI adapter](https://alchemy.run/domain/effect-ui/), [View read security](https://alchemy.run/domain/view-security/)
- [Alchemy events](https://alchemy.run/domain/event/), [Alchemy projections](https://alchemy.run/domain/projection/), [Alchemy views](https://alchemy.run/domain/view/), [Alchemy queries](https://alchemy.run/domain/query/), [Effect UI Query](https://effect.website/docs/v4/api/effect/ui/Query)
- [RpcServer](https://effect.website/docs/v4/api/effect/rpc/RpcServer), [Sessions and middleware](https://alchemy.run/domain/sessions/), [Alchemy sagas](https://alchemy.run/domain/saga/), [Alchemy deadlines](https://alchemy.run/domain/deadlines/)
- [EventLog](https://effect.website/docs/v4/api/effect/eventlog/EventLog), [Atom](https://effect.website/docs/v4/api/effect/reactivity/Atom), [HtmlServer](https://effect.website/docs/v4/api/effect/ui/html/HtmlServer), [HtmlHydrate](https://effect.website/docs/v4/api/effect/ui/html/HtmlHydrate), [Alchemy HTTP API](https://alchemy.run/domain/http-api/)

</details>

<details>
<summary>Atoms</summary>

[Open the page](http://localhost:1337/cases?atoms=1#learn-atoms) and expand **How it works** · [Source](packages/ui/src/chaos-atoms.ts) · [Tests](packages/ui/test/chaos-atoms.test.ts)

An Atom describes a value that changes with its inputs. Here held count is the
length of held list. Hold next Add, submit, then release. Both readers change.
Log only the current plan and only the trace reader changes. A SubscriptionRef
holds a value and publishes changes. One bridge feeds read-only selectors with
equality checks. A per-world registry owns their running values. UiAtom.share
binds component readers to it, while a local Model owns the trace filter.
Reset disposes the world. The separate frozen-reader probe showed latest plan
values when painting an older frame. There is no inspector on this page.
The main shelf instead records derived streams through queries.

- [Atom](https://effect.website/docs/v4/api/effect/reactivity/Atom), [SubscriptionRef](https://effect.website/docs/v4/api/effect/SubscriptionRef), [AtomRegistry](https://effect.website/docs/v4/api/effect/reactivity/AtomRegistry), [UiAtom](https://effect.website/docs/v4/api/effect/ui/UiAtom)
- [Schema](https://effect.website/docs/v4/api/effect/Schema), [Effect UI Component](https://effect.website/docs/v4/api/effect/ui/Component), [Layer](https://effect.website/docs/v4/api/effect/Layer), [Scope](https://effect.website/docs/v4/api/effect/Scope), [Effect UI Query](https://effect.website/docs/v4/api/effect/ui/Query)

</details>

<details>
<summary>Cases</summary>

[Open the page](http://localhost:1337/cases#learn-cases) and expand **How it works** · [Source](packages/ui/src/cases-main.ts) · [Tests](packages/ui/test/labs-browser.test.ts)

A case is an app-authored starting state of the real screen. Open loading and
refusal cases to compare feedback. Case.make describes them and BrowserCase.mount
renders them. Fixtures or real in-memory scenarios supply data. Mutations stay
pending here. Play, HtmlPlay and HtmlScene exercise UI behavior, while Story and Verify
check real model scenarios, rules and reachability. Proofs and the terminal are
runnable repository paths, not additional on-page controls.

- [Effect UI Case](https://effect.website/docs/v4/api/effect/ui/testing/Case), [BrowserCase](https://effect.website/docs/v4/api/effect/ui/html/testing/BrowserCase), [Effect UI Play](https://effect.website/docs/v4/api/effect/ui/testing/Play), [HtmlPlay](https://effect.website/docs/v4/api/effect/ui/html/testing/HtmlPlay), [HtmlScene](https://effect.website/docs/v4/api/effect/ui/html/testing/HtmlScene), [Alchemy Story](https://alchemy.run/domain/story/), [Verifying models](https://alchemy.run/domain/verifying-models/)

</details>

<details>
<summary>Chaos</summary>

[Open the page](http://localhost:1337/cases?chaos=1#learn-chaos) and expand **How it works** · [Source](packages/ui/src/chaos-world.ts) · [Tests](packages/ui/test/chaos.test.ts)

A fault changes delivery, not domain rules. Lose a reply, retry its original
identity and explicitly Inspect saved state. For two held replies, open Try another
delivery scenario, choose reversed replies and add two different titles. Deferred holds independently
releasable answers. SubscriptionRef owns atomic fault transitions and Scope owns
cleanup. Reactivity marks inspected evidence stale after new projection commits,
including scheduled clears. A repeat receipt is not a new commit. Schema-derived
Arbitrary sampling and jittered Schedule delays record concrete choices for
command replay. Inspector paint is a separate operation with no new commands.

- [Deferred](https://effect.website/docs/v4/api/effect/Deferred), [SubscriptionRef](https://effect.website/docs/v4/api/effect/SubscriptionRef), [Scope](https://effect.website/docs/v4/api/effect/Scope), [Reactivity](https://effect.website/docs/v4/api/effect/reactivity/Reactivity), [Schema](https://effect.website/docs/v4/api/effect/Schema), [Arbitrary](https://effect.website/docs/v4/api/effect/Arbitrary), [Schedule](https://effect.website/docs/v4/api/effect/Schedule), [Effect UI DevTools](https://ui.effect.website/#devtools)

</details>

<details>
<summary>Handoffs</summary>

[Open the page](http://localhost:1337/cases?handoff=1#learn-handoffs) and expand **How it works** · [Source](packages/ui/src/notify-lab.ts) · [Tests](packages/ui/test/notify.test.ts)

A workflow remembers completed steps, but the recipient is outside that memory.
Send and lose reply, retry, then replay the recorded step. Deliberate suspension
before the Activity completion makes retry resend with the same idempotency key.
Only the keyed receiver suppresses that duplicate. Recorded replay skips sending.
DurableDeferred waits for acceptance. The real todo saga uses its existing
delivery identity to preserve declarative proofs, acceptance, expiry and courtesy
failure rules. Neither path claims exactly-once external delivery.

- [Workflow](https://effect.website/docs/v4/api/effect/workflow/Workflow), [Activity](https://effect.website/docs/v4/api/effect/workflow/Activity), [DurableDeferred](https://effect.website/docs/v4/api/effect/workflow/DurableDeferred), [Alchemy sagas](https://alchemy.run/domain/saga/), [Alchemy deadlines](https://alchemy.run/domain/deadlines/)

</details>

<details>
<summary>Offline drafts</summary>

[Open the page](http://localhost:1337/cases?eventlog=1#learn-eventlog) and expand **How it works** · [Source](packages/ui/src/eventlog-lab.ts) · [Tests](packages/ui/test/eventlog.test.ts)

An event log records edits that can be replayed. Stage edits on two disposable
devices and Sync. EventLog writes encoded EventJournal entries. EventRow merges
fields instead of replacing the whole record. Open Explore conflicts and delivery
order, choose Try a title conflict and reverse delivery order. Higher entry ID wins a shared field in this setup, not necessarily
the edit made last by wall clock. Entry deduplication and collision checks are
explicit. In the main app, return from History to Todos, type a title and open
Local drafts. Choose Set title aside, then Resume with the input empty to fill
the form without adding a todo. Those local EventLog actions do not sync devices.

- [EventLog](https://effect.website/docs/v4/api/effect/eventlog/EventLog), [EventJournal](https://effect.website/docs/v4/api/effect/eventlog/EventJournal), [EventRow](https://effect.website/docs/v4/api/effect/eventlog/EventRow), [Scope](https://effect.website/docs/v4/api/effect/Scope)

</details>

HTTP response/authentication boundaries, concurrent client identity and Verify
remain CLI/test demonstrations. Their [runnable recipe](#runnable-boundary-examples),
[proof report](#whats-proved) and [source map](#read-it-in-this-order) explain how
to run them. The pages point to those boundaries without pretending they are
interactive controls. DOM checks do not prove native browser layout, real
network failure recovery or process-restart durability.

## the ideas in it

- Domain rules stay independent of databases and HTTP.
- Commands record events, then views fold those events into what readers see.
- Rejections are values with surface-specific rendering, such as a 404 for `TodoNotFound`.
- Proofs and bounded searches state different strengths of claim.
- Stories describe examples as given, when, then.
- One Api derives typed clients, UI services, OpenAPI, CLI and agent tools.
- Live queries push changes while their readers remain subscribed.
- Streaming RPC cleans up its resources when the stream ends.
- Optimistic checkbox state can roll back after a refusal.
- Pure UI updates return state and Commands as data.
- The same model can use Durable Objects or fresh in-memory hosting.

## retry an uncertain Add

Both screens retain each unresolved Add in [logic.ts](packages/ui/src/logic.ts),
separately from the editable draft. A normal submit creates a fresh todo ID
and lets the adapter generate its command ID. If the answer is `Unknown`,
the UI keeps that command ID with the exact original normalized input.

- On the web, activate **retry add** for that intent.
- In the terminal, Tab to the list, select its retry row and press Enter.
- During retry, the status stays visible and another retry is suppressed.
- Retrying uses the original IDs and title, never today's draft.
- A new intentional submit gets fresh identities. Results affect only their
  own intent, preserving edited drafts, unrelated unresolved Adds and errors
  from other actions when replies arrive out of order.

Among UI commands, Add alone requests strong consistency in
[data.ts](packages/ui/src/data.ts). It waits for views associated with the
receipt so these outcomes stay distinct.

| Outcome | Meaning | Retry this write? |
|---|---|---|
| `Rejected` / `Denied` | Final refusal | No |
| `Unknown` | May already be committed | Explicitly, with original identity |
| `TimedOut` | Committed receipt, slow view | No |

This costs Add a view wait. Other UI commands retain their existing
consistency, while the friendly CLI requests strong consistency for writes.
The adapter carries receipts into reads without a manual version overlay.
Final refusal and view-lag notices remain for the mounted session. A view-lag
notice describes the timeout that happened, not whether the view is still behind.

### evidence and bounds

[add-recovery.test.ts](packages/ui/test/add-recovery.test.ts) drops the response
after a real in-memory commit through the installed adapter. Both renderers
retry through their controls and receive the original receipt at version 1.
The independent checks require one todo and one added history event. Changed
input with the same command ID fails with `CommandIdReused`. A deliberate new
submit gets fresh IDs, and a gate tests repeated requests during retry.

[add-order.test.ts](packages/ui/test/add-order.test.ts) explores production
`TodoLogic` with two todo IDs, three drafts, retries and success/uncertainty
outcomes for either command. Its oracle checks draft ownership, unrelated
intent/error isolation and one exact pending command per sending intent.
The bound is depth 9 and at most 10,000 states. This model visits 116 states
and reports `closed: false`, so it does not claim to cover every sequence,
title or application command.

[add-retry.test.ts](packages/ui/test/add-retry.test.ts) keeps minimal overlap
and late-refusal regressions. [add-overlap.test.ts](packages/ui/test/add-overlap.test.ts)
checks both renderers and distinguishes refusal, denial and committed view lag.
Recovery and overlap use `first`, `last` and seed 17 rendering, with
`Story.fromLog` replay checking for divergence.

These are deterministic in-process checks, not actual transport outages or
persistent-storage crash tests. Intent state lives only in the mounted UI
and its in-memory timeline. Reload, exit and restoring an old debug state
are not durable recovery. There is no offline queue or automatic write retry.
These tests do not cover schema migration or saga delivery.

### success feedback and completion controls

The web app wraps the shared screen in the installed Effect 4.2.1 kit's
`ToastProvider`. `TodoLogic` emits `Added` only when a still-outstanding Add
receives a successful reply, then removes that intent. Duplicate success
messages emit nothing, and an Unknown retry emits confirmation only when it
succeeds. The web bridge posts one success toast keyed by todo ID. The kit owns
its polite live region, five-second timeout, and keyboard/button dismissal.
Unknown, rejection, denial, and committed view lag keep their inline feedback
and never produce a success toast. The terminal keeps its existing presentation.

Completion uses the kit's controlled `Checkbox`, named by the enclosing todo
label, disabled when changes are forbidden, and connected to the existing
optimistic MarkTodo command. Its native button keeps Tab and Space behavior.
The kit suppresses Enter, matching a checkbox. Focus, label activation, disabled
state, Enter handling, confirmation ordering, and duplicate suppression are
checked with deterministic renderer tests. These do not simulate a browser's
native Space activation or CSS exit transitions.

### initial HTML and hydration

`pnpm build:web` prerenders the shared `WebApplication` shell with Effect 4.2.1
`HtmlServer` into generated `public/index.html`, alongside both JS bundles.
The source document is [packages/ui/index.html](packages/ui/index.html).
The normal dev/Worker asset path serves the generated document.
The heading and single `/docs` link share
a header before changing content, appear in the first response, and are adopted
by `HtmlHydrate.hydrate` using the same tree and empty props.

The serialized static state contains only the shell and deferred boundary,
with no visitor, todo, draft, receipt, or presence data. `HtmlServer.document`
uses the library's script-safe state serialization. Browser route, actor, live
queries, and presence are initialized behind `server: false`. Hash deep links
are resolved by the browser, including the existing unknown-route fallback.
The pre-session fallback stays “connecting…”. Once connected, the todo query
says “loading todos…” independently of “watching now” and query failure.
The separate cases entry keeps its existing rendering path.

[app.ts](packages/ui/src/app.ts) directly composes the known todos child and
records its initial browser props through a client-only query. The
[inspector walkthrough](#pause-step-and-resume) explains why putting that child
behind a Layer-provided feature broke frozen paint.

The [routing and reload tests](packages/ui/test/hydration.test.ts) also exercise
real browser-router clicks, Back/Forward, legacy entry links, parameter retention
and resume while the live URL differs from the selected recorded frame.

The pinned hydration guide is installed at
`node_modules/effect/ai-docs/src/90_ui/09_server/20_hydration.ts`.
It recommends matching tree/props and keeping browser-only work off the server.
This app does not fetch visitor data into its static artifact or mount a second
live tree over the prerendered shell. The [hydration tests](packages/ui/test/hydration.test.ts)
check escaped state, exact heading/docs node identity, query navigation,
interactivity and one live subscription per source. They block external resource
loading and use an offline in-memory domain at the transport boundary.

The [stylesheet](public/style.css) reserves compact identity/presence and query
status space, follows kit ARIA states and respects system light/dark mode.
Long text can wrap and grow. DOM tests cannot establish pixel stability or CLS.
The heading/docs remain ahead of changing content without freezing its height.

## try breaking it

- In `packages/domain/src/Todo.aggregate.ts`, change `if (!isNew(todo))` in `AddTodo` to `if (isListed(todo))`, then run `pnpm test`.
  The proof fails and shows how: adding a removed todo brings it back.
- In `packages/domain/src/TodoList.view.ts`, change `{ done: event.done }` to `{ done: true }`, then run `pnpm prove`.
  It finds the bug in three commands (add, tick, untick) and prints them as a test you can paste.
- In `packages/domain/src/Todo.aggregate.ts`, "fix" a failing rule by replacing it with `() => true`. The lock catches you.
- Add `priority: Schema.Int` to `TodoItem` in `packages/domain/src/TodoList.view.ts`, then run `pnpm typecheck`.
- Add `RequestedClear: {}` to `TodoMessage` in `packages/ui/src/logic.ts` and typecheck: `update` has to handle it.
- Start a UI with the server stopped, then start the server.

## docs

- [Alchemy Domain](https://alchemy.run/domain/)
- [Verifying a model](https://alchemy.run/domain/verifying-models/), and [what the prover can read](https://alchemy.run/domain/verifiable-code/)
- [Alchemy with Effect RPC](https://alchemy.run/cloudflare/apis/effect-rpc)
- [Alchemy Domain with Effect UI](https://alchemy.run/domain/effect-ui/)
- [Local development](https://alchemy.run/environments/local-development/)
- [Effect HttpApi](https://effect.website/docs/v4/api/effect/http-api/HttpApi)
- Longer guides ship with the packages, in `node_modules/@alchemy.run/domain/skills/` and `node_modules/effect/ai-docs/src/`

## Alchemy attribution

The [Alchemy Domain skill](.claude/skills/alchemy-domain/SKILL.md) is an unchanged
copy from [Alchemy at `7a86cceaf`](https://github.com/alchemy-run/alchemy/tree/7a86cceafbaecf9837326e7d4c06f10772e851fc/packages/domain/skills/alchemy-domain).
The [local patch](patches/@alchemy.run__domain@2.0.0-beta.88.patch) adds
`projectionName` to the prover’s identity lookup in `@alchemy.run/domain` beta.88.

Alchemy is copyright 2026 Functionless Corp. and licensed under the
[Apache License 2.0](third_party/alchemy/LICENSE).
See its [notice](third_party/alchemy/NOTICE) and
[third-party licenses](third_party/alchemy/THIRD_PARTY_LICENSES.md).

## Formatting and lint

Run `pnpm format` to wrap TypeScript at 100 columns and `pnpm format:check`
to check without writing. The [Oxlint config](oxlint.config.ts) extends
[Cloudflare’s preset](https://github.com/cloudflare/oxlint-config) and runs
type-aware rules alongside the separate Effect compiler check.
TypeScript checks indexed reads so a missing item needs explicit handling.

Four [anti-slop rules](tools/oxlint/anti-slop/README.md) cover blank lines,
module mocks, tagged errors in catch handlers, and repeated comparisons in
ternaries. For example, [olderIn](packages/ui/src/logic.ts) uses
`Match.valueTags` to name each History paging state. The compiler checks that
each state has a label.
