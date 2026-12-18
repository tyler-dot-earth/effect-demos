import { work } from "@todos/domain/List.ts"
// A disposable world. Faults live at its client boundary, before TodosUi.
import { make as makeInMemory } from "@alchemy.run/domain/InMemory"
import type { Control as MemoryControl } from "@alchemy.run/domain/InMemory"
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Ref,
  Schedule,
  Stream,
  SubscriptionRef
} from "effect"
import { Reactivity } from "effect/reactivity"
import { RpcTest } from "effect/rpc"
import { TodosApi } from "@todos/domain/Todos.api.ts"
import { Todos } from "@todos/domain/Todos.model.ts"
import { TodosHandlers } from "@todos/domain/Todos.handlers.ts"
import { HistoryStore, HistoryStoreMemory } from "@todos/domain/HistoryStore.ts"
import { NotifierNowhere } from "@todos/domain/notifier.ts"
import { NotYours } from "@todos/domain/NotYours.rejection.ts"
import { sendAs, SessionLive } from "@todos/domain/session.ts"
import { sam } from "@todos/domain/people.ts"
import { allTodos } from "@todos/domain/TodoList.view.ts"
import { Presence, PresenceClient } from "@todos/presence/client.ts"
import { PresenceHandlers } from "@todos/presence/handlers.ts"
import { PresenceRpcs } from "@todos/presence/rpcs.ts"
import { DisposableDomainFibers } from "./chaos-fibers.ts"
import { makeRecording } from "./chaos-recording.ts"
import { lostReplyPlan, samplePlan } from "./chaos-plan.ts"
import type { Action, Call, Plan, Recording } from "./chaos-plan.ts"

const enter = (playback?: Playback) =>
  playback ? Deferred.succeed(playback.entered, undefined).pipe(Effect.asVoid) : Effect.void

const progress = (phase: "Running" | "Held" | "Done", playback?: Playback) =>
  playback ? SubscriptionRef.set(playback.phase, phase) : Effect.void

const quiescent = (task: Playback) =>
  SubscriptionRef.changes(task.phase).pipe(
    Stream.filter((phase) => phase !== "Running"),
    Stream.take(1),
    Stream.runDrain
  )

type Client = typeof TodosApi.Client.Service

type Receipt = Effect.Success<ReturnType<Client["AddTodo"]>>

type Fault = Extract<Action, { _tag: "Call" }>["fault"]

const failureText = (cause: Cause.Cause<unknown>, injected: NotYours) => {
  if (Cause.hasInterrupts(cause)) {
    return " canceled"
  }

  if (Cause.hasDies(cause)) {
    return " no successful reply"
  }

  const error = Cause.findErrorOption(cause)

  if (Option.isNone(error)) {
    return " no successful reply"
  }

  if (error.value === injected) {
    return " received simulated refusal"
  }

  const tag =
    typeof error.value === "object" && error.value !== null && "_tag" in error.value
      ? String(error.value._tag)
      : "unknown"

  return " received typed failure " + tag
}

export interface Trace {
  readonly id: number
  readonly side: "client" | "backend" | "control"
  readonly text: string
}

export interface Pending {
  readonly id: string
  readonly target: string
  readonly stage: "request" | "reply"
  readonly commandId: string
}

export interface Evidence {
  readonly work: { readonly todos: Evidence["todos"]; readonly history: Evidence["history"] }
  readonly todos: ReadonlyArray<{
    readonly id: string
    readonly title: string
    readonly done: boolean
  }>
  readonly history: ReadonlyArray<{
    readonly todoId: string
    readonly change: string
    readonly title: string
  }>
  readonly events: number
}

export interface Status {
  readonly plan: Plan
  readonly offline: boolean
  readonly paused: boolean
  readonly pending: ReadonlyArray<Pending>
  readonly trace: ReadonlyArray<Trace>
  readonly evidence: Evidence | null
  readonly inspectedAtCommit: number | null
  readonly observedCommit: number
  readonly recordingFull: boolean
  readonly replaying: boolean
  readonly intermittent: boolean
}

export class Chaos extends Context.Service<
  Chaos,
  {
    readonly state: SubscriptionRef.SubscriptionRef<Status>
    readonly client: Client
    readonly original: Client
    readonly sample: (seed: number) => Effect.Effect<void>
    readonly plan: (value: Plan) => Effect.Effect<void>
    readonly tracePlan: Effect.Effect<void>
    readonly network: (offline: boolean) => Effect.Effect<void>
    readonly pause: (paused: boolean) => Effect.Effect<void>
    readonly settle: (id: string, deliver: boolean) => Effect.Effect<void>
    readonly inspect: Effect.Effect<void>
    readonly export: Effect.Effect<string>
    readonly replay: (recording: Recording) => Effect.Effect<void>
    readonly intermittent: Effect.Effect<void>
    readonly counts: { activeWatches: number; disposed: boolean; readonly events: number }
  }
>()("sandbox/Chaos") {}

// A replay task lives only in its bounded driver and any outstanding hold.
type Playback = {
  readonly chosen: Extract<Action, { _tag: "Call" }>
  readonly entered: Deferred.Deferred<void>
  readonly phase: SubscriptionRef.SubscriptionRef<"Running" | "Held" | "Done">
}

type Held = { readonly gate: Deferred.Deferred<boolean>; readonly playback?: Playback }

type Control = Extract<Action, { _tag: "Plan" | "Network" | "Pause" | "Settle" }>

const claimPlan = (plan: Plan, target: Call["target"]) => {
  const rule = plan.rules.find((rule) => rule.target === target)

  if (!rule) {
    return { fault: "pass" as const, delay: plan.latency, plan }
  }

  return {
    fault: rule.fault,
    delay: plan.latency,
    plan: { ...plan, rules: plan.rules.toSpliced(plan.rules.indexOf(rule), 1) }
  }
}

const evidenceKey = ["sandbox-evidence"] as const

const makeChaos = (
  original: Client,
  control: MemoryControl,
  reactivity: Reactivity.Reactivity,
  initial: Plan = lostReplyPlan
) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const clock = yield* Clock.Clock
    const recording = yield* makeRecording(initial)

    const state = yield* SubscriptionRef.make<Status>({
      plan: initial,
      offline: false,
      paused: false,
      pending: [],
      trace: [],
      evidence: null,
      recordingFull: false,
      replaying: false,
      intermittent: false,
      inspectedAtCommit: null,
      observedCommit: 0
    })

    // Reactivity reruns only this local metadata read after projection success.
    // It neither inspects nor supplies hidden truth to the todo client.
    yield* reactivity
      .stream(
        evidenceKey,
        Effect.sync(() => control.commits.length)
      )
      .pipe(
        Stream.runForEach((observedCommit) =>
          SubscriptionRef.update(state, (s) =>
            s.observedCommit === observedCommit ? s : { ...s, observedCommit }
          )
        ),
        Effect.forkScoped
      )
    const holds = yield* Ref.make<ReadonlyMap<string, Held>>(new Map())

    const counts = {
      activeWatches: 0,
      disposed: false,
      get events() {
        return control.commits.length
      }
    }

    const set = (patch: Partial<Status>) =>
      SubscriptionRef.update(state, (s) => ({ ...s, ...patch }))

    const claim = (flag: "replaying" | "intermittent") =>
      SubscriptionRef.modify(state, (s) => [!s[flag], s[flag] ? s : { ...s, [flag]: true }])

    const trace = (side: Trace["side"], text: string) =>
      SubscriptionRef.update(state, (s) => ({
        ...s,
        trace: [...s.trace, { id: (s.trace.at(-1)?.id ?? 0) + 1, side, text }].slice(-80)
      }))

    const record = (action: Action) =>
      recording
        .record(action)
        .pipe(Effect.flatMap((full) => (full ? set({ recordingFull: true }) : Effect.void)))

    const hold = (pending: Pending, playback?: Playback) =>
      Effect.acquireUseRelease(
        Effect.gen(function* () {
          const gate = yield* Deferred.make<boolean>()

          const added = yield* Ref.modify(holds, (current) =>
            current.size >= 16
              ? [false, current]
              : [true, new Map(current).set(pending.id, playback ? { gate, playback } : { gate })]
          )

          if (!added) {
            return yield* Effect.die("sandbox hold limit reached")
          }

          yield* SubscriptionRef.update(state, (s) => ({ ...s, pending: [...s.pending, pending] }))
          yield* trace("control", pending.id + " holding " + pending.stage)
          yield* progress("Held", playback)
          yield* enter(playback)

          return gate
        }),
        (gate) => Deferred.await(gate),
        () =>
          Ref.update(holds, (current) => {
            const next = new Map(current)
            next.delete(pending.id)

            return next
          }).pipe(
            Effect.andThen(
              SubscriptionRef.update(state, (s) => ({
                ...s,
                pending: s.pending.filter((p) => p.id !== pending.id)
              }))
            )
          )
      )

    const apply = (action: Control, playback = false) =>
      Effect.gen(function* () {
        if (action._tag === "Settle") {
          const held = yield* Ref.modify(holds, (current) => {
            const next = new Map(current)
            next.delete(action.id)

            return [current.get(action.id), next]
          })

          if (!held) {
            yield* trace("control", action.id + " is no longer held")

            return
          }

          if (!playback) {
            yield* record(action)
          }

          // Released work is Running before signaling, so replay cannot finish on its old Held state.
          yield* progress("Running", held.playback)
          yield* Deferred.succeed(held.gate, action.deliver)

          return
        }

        if (!playback) {
          yield* record(action)
        }

        switch (action._tag) {
          case "Plan":
            yield* set({ plan: action.plan })
            yield* trace("control", "armed " + JSON.stringify(action.plan))
            break
          case "Network":
            yield* set({ offline: action.offline })
            yield* trace(
              "control",
              action.offline ? "network offline (sandbox only)" : "network restored"
            )
            break
          case "Pause":
            yield* set({ paused: action.paused })
            yield* trace(
              "control",
              action.paused
                ? "list delivery paused; backend still runs"
                : "latest list delivery resumed"
            )
            break
        }
      })

    const plan = (value: Plan) => apply({ _tag: "Plan", plan: value })
    const network = (offline: boolean) => apply({ _tag: "Network", offline })
    const pause = (paused: boolean) => apply({ _tag: "Pause", paused })
    const settle = (id: string, deliver: boolean) => apply({ _tag: "Settle", id, deliver })

    const online = Effect.flatMap(SubscriptionRef.get(state), (s) =>
      s.offline ? Effect.die("sandbox offline before execution") : Effect.void
    )

    const invoke = (
      call: Call
    ): Effect.Effect<
      Receipt,
      Effect.Error<ReturnType<Client["AddTodo"]>> | Effect.Error<ReturnType<Client["MarkTodo"]>>
    > =>
      call.target === "AddTodo"
        ? original.AddTodo(call.input, { commandId: call.commandId, consistency: call.consistency })
        : original.MarkTodo(call.input, {
            commandId: call.commandId,
            consistency: call.consistency
          })

    const execute = <E>(
      call: Call,
      send: (fault: Fault, injected: NotYours) => Effect.Effect<Receipt, E>,
      playback?: Playback
    ) =>
      Effect.gen(function* () {
        const id = playback?.chosen.id ?? (yield* recording.nextId)

        const claimed = yield* SubscriptionRef.modify(state, (s) => {
          const choice = claimPlan(s.plan, call.target)

          return [choice, { ...s, plan: choice.plan }]
        })

        const { fault, delay } = playback?.chosen ?? claimed
        const injected = new NotYours()

        // Explicit provenance, not replay's lifetime flag, excludes late playback work.
        if (!playback) {
          yield* record({ _tag: "Call", id, call, fault, delay })
        }

        yield* trace(
          "client",
          id + " " + call.target + " " + call.commandId + " " + JSON.stringify(call.input)
        )

        return yield* Effect.gen(function* () {
          yield* online

          if (delay > 0) {
            yield* trace("control", id + " latency " + delay + "ms")
            yield* enter(playback)
            yield* Effect.sleep(delay)
          }

          yield* online

          if (fault === "drop-request") {
            return yield* Effect.die("request dropped before execution")
          }

          if (
            fault === "hold-request" &&
            !(yield* hold(
              { id, target: call.target, stage: "request", commandId: call.commandId },
              playback
            ))
          ) {
            return yield* Effect.die("held request dropped before execution")
          }

          yield* online

          // startImmediately starts the real client send before the replay driver
          // can apply a later network/plan action. The joined child
          // preserves concurrency and is interrupted with this command.
          const sent = yield* send(fault, injected).pipe(
            Effect.tapError((error) =>
              error === injected
                ? trace("control", id + " SIMULATED refusal NotYours; not a domain decision")
                : Effect.void
            ),
            Effect.forkChild({ startImmediately: true })
          )

          yield* enter(playback)
          const receipt = yield* Fiber.join(sent)
          yield* trace(
            "backend",
            id + " returned receipt " + receipt.stream + " version " + receipt.version
          )

          if (fault === "duplicate") {
            const duplicate = yield* send(fault, injected)
            yield* trace(
              "backend",
              id +
                " duplicate delivery receipt " +
                duplicate.stream +
                " version " +
                duplicate.version
            )
          }

          if (fault === "drop-reply") {
            return yield* Effect.die("reply dropped after genuine commit")
          }

          if (
            fault === "hold-reply" &&
            !(yield* hold(
              { id, target: call.target, stage: "reply", commandId: call.commandId },
              playback
            ))
          ) {
            return yield* Effect.die("held reply dropped after genuine commit")
          }

          if ((yield* SubscriptionRef.get(state)).offline) {
            return yield* Effect.die("sandbox offline after execution")
          }

          yield* trace("client", id + " received receipt version " + receipt.version)

          return receipt
        }).pipe(
          Effect.onExit((exit) =>
            Exit.isFailure(exit)
              ? trace("client", id + failureText(exit.cause, injected))
              : Effect.void
          )
        )
      }).pipe(Effect.ensuring(progress("Done", playback).pipe(Effect.andThen(enter(playback)))))

    // Select signals from the one status ref; traces and other controls never reconnect a stream.
    const offline = SubscriptionRef.changes(state).pipe(
      Stream.map((s) => s.offline),
      Stream.changes
    )

    const paused = SubscriptionRef.changes(state).pipe(
      Stream.map((s) => s.paused),
      Stream.changes
    )

    const connected = <A, E>(effect: Effect.Effect<A, E>) => online.pipe(Effect.andThen(effect))

    const client: Client = {
      ...original,
      AddTodo: (input, options) => {
        const call = {
          target: "AddTodo" as const,
          input,
          commandId: options?.commandId ?? crypto.randomUUID(),
          consistency: options?.consistency ?? "eventual"
        }

        return execute(call, () =>
          original.AddTodo(input, { ...options, commandId: call.commandId })
        )
      },
      MarkTodo: (input, options) => {
        const call = {
          target: "MarkTodo" as const,
          input,
          commandId: options?.commandId ?? crypto.randomUUID(),
          consistency: options?.consistency ?? "eventual"
        }

        return execute(call, (fault, injected) =>
          fault === "refuse"
            ? Effect.fail(injected)
            : original.MarkTodo(input, { ...options, commandId: call.commandId })
        )
      },
      MoveTodo: (...args) => connected(original.MoveTodo(...args)),
      RemoveTodo: (...args) => connected(original.RemoveTodo(...args)),
      OfferTodo: (...args) => connected(original.OfferTodo(...args)),
      AnswerOffer: (...args) => connected(original.AnswerOffer(...args)),
      RecentHistory: Object.assign(
        (...args: Parameters<Client["RecentHistory"]>) =>
          connected(original.RecentHistory(...args)),
        original.RecentHistory
      ),
      HistoryFeed: {
        ...original.HistoryFeed,
        watch: (...args) =>
          offline.pipe(
            Stream.switchMap((down) =>
              down ? Stream.die("sandbox offline") : original.HistoryFeed.watch(...args)
            )
          )
      },
      TodoList: {
        ...original.TodoList,
        get: (...args) => connected(original.TodoList.get(...args)),
        snapshot: (...args) => connected(original.TodoList.snapshot(...args)),
        watch: (...args) =>
          Stream.unwrap(
            Effect.sync(() => {
              counts.activeWatches++

              return offline.pipe(
                Stream.switchMap((down) =>
                  down
                    ? Stream.die("sandbox offline")
                    : Stream.zipLatestWith(
                        original.TodoList.watch(...args),
                        paused,
                        (snapshot, held) => ({ snapshot, held })
                      ).pipe(
                        Stream.filter((value) => !value.held),
                        Stream.map((value) => value.snapshot)
                      )
                ),
                Stream.ensuring(
                  Effect.sync(() => {
                    counts.activeWatches--
                  })
                )
              )
            })
          )
      }
    }

    const inspect = Effect.gen(function* () {
      // An inspection is four non-atomic reads, a list and a History page for each key. The watermark marks its start,
      // never a claim that a later projection or view must equal this snapshot.
      const inspectedAtCommit = control.commits.length

      const [list, history, workList, workHistory] = yield* Effect.all([
        original.TodoList.get(allTodos),
        original.RecentHistory({}, { take: 100 }),
        original.TodoList.get(work),
        original.RecentHistory({ list: work }, { take: 100 })
      ])

      yield* set({
        inspectedAtCommit,
        evidence: {
          todos: (list?.todos ?? [])
            .slice(0, 100)
            .map(({ id, title, done }) => ({ id, title, done })),
          history: history.entries.map(({ todoId, title, change }) => ({ todoId, title, change })),
          work: {
            todos: (workList?.todos ?? [])
              .slice(0, 100)
              .map(({ id, title, done }) => ({ id, title, done })),
            history: workHistory.entries.map(({ todoId, title, change }) => ({
              todoId,
              title,
              change
            }))
          },
          events: control.commits.length
        }
      })
    }).pipe(Effect.catch(() => trace("backend", "evidence read failed; no truth inferred")))

    const replay = (value: Recording) =>
      Effect.gen(function* () {
        if (!(yield* claim("replaying"))) {
          return
        }

        return yield* Effect.gen(function* () {
          yield* recording.load(value)
          yield* set({ recordingFull: false })
          yield* trace("control", "replaying concrete boundary actions in a fresh world")
          const tasks = new Map<string, Playback>()
          const started = clock.currentTimeMillisUnsafe()

          for (const { at, action } of value.steps) {
            // Barriers may postpone a due action; they never add another relative delay.
            yield* Effect.sleep(Math.max(0, at - (clock.currentTimeMillisUnsafe() - started)))

            switch (action._tag) {
              case "Plan":
              case "Network":
              case "Pause":
                yield* apply(action, true)
                break
              case "Settle": {
                const task = tasks.get(action.id)

                if (task) {
                  yield* quiescent(task)
                }

                yield* apply(action, true)
                break
              }

              case "Call": {
                const task: Playback = {
                  chosen: action,
                  entered: yield* Deferred.make<void>(),
                  phase: yield* SubscriptionRef.make<"Running" | "Held" | "Done">("Running")
                }

                tasks.set(action.id, task)
                yield* execute(
                  action.call,
                  (fault, injected) =>
                    fault === "refuse" ? Effect.fail(injected) : invoke(action.call),
                  task
                ).pipe(Effect.exit, Effect.forkIn(scope))
                yield* Deferred.await(task.entered)
                break
              }

              case "Jitter":
                yield* trace(
                  "control",
                  "replaying recorded jitter " + action.delay + "ms via action timestamps"
                )
                break
            }
          }

          yield* Effect.forEach(tasks.values(), quiescent, {
            concurrency: "unbounded",
            discard: true
          })
          // Drain currently due domain reactions without advancing its clock or awaiting future timers.
          yield* control.drain
          yield* inspect
          yield* trace("control", "replay settled; outstanding holds still need settlement")
        }).pipe(Effect.ensuring(set({ replaying: false })))
      })

    const disruptions = Effect.gen(function* () {
      if (!(yield* claim("intermittent"))) {
        return
      }

      return yield* Effect.gen(function* () {
        const step = yield* Schedule.toStep(Schedule.spaced("1 second").pipe(Schedule.jittered))

        for (let i = 0; i < 3; i++) {
          const [, delay] = yield* step(clock.currentTimeMillisUnsafe(), undefined)
          const realized = Math.round(Duration.toMillis(delay))
          yield* record({ _tag: "Jitter", delay: realized })
          yield* trace("control", "jittered disruption " + (i + 1) + " wait " + realized + "ms")
          yield* Effect.sleep(realized)
          yield* network(true)
          yield* Effect.sleep("300 millis")
          yield* network(false)
        }
      }).pipe(Effect.ensuring(set({ intermittent: false })))
    })

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        counts.disposed = true
      })
    )

    return {
      state,
      client,
      original,
      counts,
      plan,
      network,
      pause,
      settle,
      inspect,
      replay,
      tracePlan: SubscriptionRef.get(state).pipe(
        Effect.flatMap((s) => trace("control", "current plan " + JSON.stringify(s.plan)))
      ),
      sample: (seed) =>
        samplePlan(seed).pipe(
          Effect.flatMap(plan),
          Effect.andThen(trace("control", "schema sample seed " + seed)),
          Effect.catch(() => trace("control", "sampling failed; plan unchanged"))
        ),
      export: recording.export,
      intermittent: disruptions.pipe(Effect.forkIn(scope), Effect.asVoid)
    } satisfies typeof Chaos.Service
  })

export const ChaosWorldLayer = Layer.unwrap(
  Effect.gen(function* () {
    const clock = yield* Clock.Clock
    const memory = makeInMemory({ now: () => clock.currentTimeMillisUnsafe() })
    const reactivity = yield* Reactivity.make

    // Projection success covers scheduled clears too. Duplicate receipts create no
    // new commit, and a duplicate projection delivery has the same watermark.
    const history = Layer.effect(
      HistoryStore,
      Effect.map(HistoryStore, (store) => ({
        ...store,
        save: (
          entries: Parameters<HistoryStore["Service"]["save"]>[0],
          list?: Parameters<HistoryStore["Service"]["save"]>[1]
        ) => reactivity.mutation(evidenceKey, store.save(entries, list))
      }))
    ).pipe(Layer.provide(HistoryStoreMemory))

    const handlers = TodosHandlers.pipe(Layer.provide(history))

    const domain = Todos.layer(handlers).pipe(
      Layer.provide(Layer.merge(memory.layer, NotifierNowhere)),
      Layer.provideMerge(SessionLive)
    )

    const base = TodosApi.layerClientInProcess.pipe(
      Layer.provide(Layer.merge(domain, sendAs(sam))),
      Layer.provide(DisposableDomainFibers)
    )

    const chaos = Layer.effect(
      Chaos,
      Effect.flatMap(TodosApi.Client, (client) => makeChaos(client, memory.control, reactivity))
    ).pipe(Layer.provide(base))

    const boundary = Layer.effect(
      TodosApi.Client,
      Effect.map(Chaos, (world) => world.client)
    ).pipe(Layer.provideMerge(chaos))

    const presence = Presence.layer("web").pipe(
      Layer.provide(Layer.effect(PresenceClient, RpcTest.makeClient(PresenceRpcs))),
      Layer.provide(PresenceHandlers)
    )

    return Layer.merge(boundary, presence)
  })
)
