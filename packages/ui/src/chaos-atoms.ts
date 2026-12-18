// Read-only shared definitions. Values, the bridge and its single ref
// subscription live in one disposable world's registry.
import { Effect, Layer, Schema } from "effect"
import { Atom, AtomRegistry } from "effect/reactivity"
import { UiAtom } from "effect/ui"
import { Chaos } from "./chaos-world.ts"
import type { Status } from "./chaos-world.ts"
import { Plan } from "./chaos-plan.ts"

const source = Atom.make<Atom.Atom<Status> | null>(null).pipe(Atom.keepAlive)

const select = <A, I>(schema: Schema.Codec<A, I>, f: (state: Status) => A) =>
  Atom.make((get) => {
    const bridge = get(source)

    return bridge ? f(get(bridge)) : null
  }).pipe(Atom.withEquality(Schema.toEquivalence(Schema.NullOr(schema))))

const controlsSchema = Schema.Struct({ plan: Plan, paused: Schema.Boolean })

const pendingSchema = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    target: Schema.String,
    stage: Schema.Literals(["request", "reply"]),
    commandId: Schema.String
  })
).check(Schema.isMaxLength(16))

const traceSchema = Schema.Array(
  Schema.Struct({
    id: Schema.Int,
    side: Schema.Literals(["client", "backend", "control"]),
    text: Schema.String
  })
).check(Schema.isMaxLength(80))

const controls = select(controlsSchema, ({ plan, paused }) => ({ plan, paused }))
const pending = select(pendingSchema, ({ pending }) => pending)
const pendingCount = Atom.make((get) => get(pending)?.length ?? null)
const trace = select(traceSchema, ({ trace }) => trace)

export const ChaosReads = {
  Controls: UiAtom.share(controls, {
    name: "AtomDemoControls",
    schema: Schema.NullOr(controlsSchema)
  }),
  Pending: UiAtom.share(pending, { name: "AtomDemoHeld", schema: Schema.NullOr(pendingSchema) }),
  Count: UiAtom.share(pendingCount, {
    name: "AtomDemoCount",
    schema: Schema.NullOr(Schema.Number)
  }),
  Trace: UiAtom.share(trace, { name: "AtomDemoTrace", schema: Schema.NullOr(traceSchema) })
}

// The private source holds an Atom handle, not a second copy of engine state.
// Its only assignment is initialization; no shared key exposes a writer.
export const ChaosAtomsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const world = yield* Chaos
    const registry = yield* AtomRegistry.AtomRegistry
    registry.set(source, Atom.subscriptionRef(world.state).pipe(Atom.keepAlive))
  })
)
