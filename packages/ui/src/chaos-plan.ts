import { ListId } from "@todos/domain/List.ts"
// Validated, bounded transport experiments, never domain policy.
import { Arbitrary, Data, Effect, Schema } from "effect"
import { TodoId } from "@todos/domain/Todo.id.ts"
import { Title } from "@todos/domain/Title.ts"

export const Millis = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2000 }))

export const Fault = Schema.Literals([
  "pass",
  "drop-request",
  "drop-reply",
  "hold-request",
  "hold-reply",
  "duplicate"
])

export const MarkFault = Schema.Literals([...Fault.literals, "refuse"])

export const Rule = Schema.Union([
  Schema.Struct({ target: Schema.Literal("AddTodo"), fault: Fault }),
  Schema.Struct({
    target: Schema.Literal("MarkTodo"),
    fault: MarkFault
  })
])

export type Rule = typeof Rule.Type

export const Plan = Schema.Struct({
  latency: Millis,
  rules: Schema.Array(Rule).check(Schema.isMaxLength(16))
})

export type Plan = typeof Plan.Type

export const quietPlan: Plan = { latency: 0, rules: [] }

export const lostReplyPlan: Plan = {
  latency: 0,
  rules: [{ target: "AddTodo", fault: "drop-reply" }]
}

const Identity = Schema.NonEmptyString.check(Schema.isMaxLength(128))

export const Call = Schema.Union([
  Schema.Struct({
    target: Schema.Literal("AddTodo"),
    input: Schema.Struct({ id: TodoId, title: Title, list: Schema.optionalKey(ListId) }),
    commandId: Identity,
    consistency: Schema.Literals(["strong", "eventual"])
  }),
  Schema.Struct({
    target: Schema.Literal("MarkTodo"),
    input: Schema.Struct({ id: TodoId, done: Schema.Boolean, list: Schema.optionalKey(ListId) }),
    commandId: Identity,
    consistency: Schema.Literals(["strong", "eventual"])
  })
])

export type Call = typeof Call.Type

export const Action = Schema.TaggedUnion({
  Plan: { plan: Plan },
  Network: { offline: Schema.Boolean },
  Pause: { paused: Schema.Boolean },
  Call: {
    id: Identity,
    call: Call,
    fault: MarkFault,
    delay: Millis
  },
  Settle: { id: Identity, deliver: Schema.Boolean },
  Jitter: { delay: Schema.Int.check(Schema.isBetween({ minimum: 800, maximum: 1200 })) }
})

export type Action = typeof Action.Type

export const recordingLimits = { actions: 128, millis: 120_000, bytes: 65_536 } as const

export const Recording = Schema.Struct({
  version: Schema.Literal(1),
  // Relative timestamps plus concrete choices, not a promise that a seed controls scheduling.
  steps: Schema.Array(
    Schema.Struct({
      at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: recordingLimits.millis })),
      action: Action
    })
  ).check(Schema.isMaxLength(recordingLimits.actions))
})

export type Recording = typeof Recording.Type

export class RecordingTooLarge extends Data.TaggedError("RecordingTooLarge")<{
  readonly message: string
}> {}

export class InvalidRecording extends Data.TaggedError("InvalidRecording")<{
  readonly message: string
}> {}

export class InvalidCallIdentity extends Data.TaggedError("InvalidCallIdentity")<{
  readonly message: string
}> {}

export class InvalidSettlement extends Data.TaggedError("InvalidSettlement")<{
  readonly message: string
}> {}

export const parseRecording = (text: string) =>
  Effect.gen(function* () {
    if (new TextEncoder().encode(text).byteLength > recordingLimits.bytes) {
      return yield* new RecordingTooLarge({ message: "Recording exceeds 64 KiB" })
    }

    const value = yield* Effect.try({
      try: () => Schema.decodeUnknownSync(Recording)(JSON.parse(text)),
      catch: () => new InvalidRecording({ message: "Expected a valid version 1 recording" })
    })

    if (value.steps.some((step, i) => step.at < (value.steps[i - 1]?.at ?? 0))) {
      return yield* new InvalidRecording({ message: "Recording times must be ordered" })
    }

    const calls = new Map<string, string>()
    const settled = new Set<string>()

    for (const { action } of value.steps) {
      if (action._tag === "Call") {
        if (
          calls.has(action.id) ||
          (action.fault === "refuse" && action.call.target !== "MarkTodo")
        ) {
          return yield* new InvalidCallIdentity({
            message: "Invalid call identity or refusal target"
          })
        }

        calls.set(action.id, action.fault)
      }

      if (action._tag === "Settle") {
        if (!calls.get(action.id)?.startsWith("hold-") || settled.has(action.id)) {
          return yield* new InvalidSettlement({
            message: "Settlement must name one earlier held call"
          })
        }

        settled.add(action.id)
      }
    }

    return value
  })

export const Sample = Schema.Struct({
  latency: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 800 })),
  fault: Schema.Literals(["drop-request", "drop-reply", "hold-request", "hold-reply", "duplicate"])
})

export const samplePlan = (seed: number) =>
  Arbitrary.sampleEffect(Arbitrary.schema(Sample), {
    seed,
    count: 1
  }).pipe(
    Effect.map(([choice]) => {
      if (!choice) {
        throw new Error("Expected one fault sample for seed " + seed)
      }

      return {
        latency: choice.latency,
        rules: [{ target: "AddTodo" as const, fault: choice.fault }]
      }
    })
  )

export const scenarios = {
  "retry across lists": {
    plan: lostReplyPlan,
    help: "Choose Home, then Add a title. Choose Work and retry that original Home Add. Inspect saved state. Home has exactly one todo and Work has none."
  },
  "lost reply": {
    plan: lostReplyPlan,
    help: "Add a todo. It is saved but the reply is lost. Inspect evidence, then retry its original intent once."
  },
  "lost request": {
    plan: { latency: 0, rules: [{ target: "AddTodo", fault: "drop-request" }] },
    help: "Add a todo. The same apparent no-answer has no saved event. Retry to execute it for the first time."
  },
  "reversed replies": {
    plan: {
      latency: 0,
      rules: [
        { target: "AddTodo", fault: "hold-reply" },
        { target: "AddTodo", fault: "hold-reply" }
      ]
    },
    help: "Add two different todos, edit the draft, then release the second reply before the first by request ID."
  },
  "optimistic rollback": {
    plan: { latency: 600, rules: [{ target: "MarkTodo", fault: "refuse" }] },
    help: "Add a todo, then tick it. A simulated NotYours refusal rolls back the optimistic tick; ownership never changed."
  },
  "duplicate delivery": {
    plan: { latency: 0, rules: [{ target: "AddTodo", fault: "duplicate" }] },
    help: "Add once. The wrapper delivers that exact command twice. Compare the two real receipts and one saved added event."
  }
} satisfies Record<string, { plan: Plan; help: string }>
