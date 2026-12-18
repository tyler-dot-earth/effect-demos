import { assert, it } from "@effect/vitest"
import { Effect, Exit, Option, Stream } from "effect"
import { AtomRegistry } from "effect/reactivity"
import { Actor } from "@todos/domain/Actor.ts"
import { draftSaveLimit, makeDraftShelf } from "../src/drafts.ts"

const sam = Actor.make("sam"),
  alex = Actor.make("alex")

const latest = <A>(stream: Stream.Stream<A>) =>
  Stream.runHead(stream).pipe(Effect.map(Option.getOrThrow))

it.effect(
  "real local EventRow writes feed count/list atoms, bound the journal and isolate actors and worlds",
  () =>
    Effect.gen(function* () {
      const a = yield* makeDraftShelf(sam)
      const b = yield* makeDraftShelf(alex)
      assert.strictEqual((yield* latest(a.status)).count, 0)
      assert.isTrue(Exit.isFailure(yield* Effect.exit(a.save(sam, "   "))))
      assert.isTrue(Exit.isFailure(yield* Effect.exit(a.save(alex, "wrong actor"))))
      const row = yield* a.save(sam, "  learn Effect  ")
      assert.strictEqual(row.title, "learn Effect")
      assert.deepStrictEqual(yield* latest(a.list), [row])
      assert.strictEqual((yield* latest(a.status)).count, 1)
      assert.deepStrictEqual(yield* latest(b.list), [])

      for (let i = 1; i < 5; i++) {
        yield* a.save(sam, "draft " + i)
      }

      assert.isTrue(Exit.isFailure(yield* Effect.exit(a.save(sam, "overflow"))))

      for (const saved of yield* latest(a.list)) {
        yield* a.remove(sam, saved.id)
      }

      for (let i = 5; i < draftSaveLimit; i++) {
        const saved = yield* a.save(sam, "bounded " + i)
        yield* a.remove(sam, saved.id)
      }

      assert.isTrue(Exit.isFailure(yield* Effect.exit(a.save(sam, "past budget"))))
      assert.strictEqual(yield* a.entries, 64)
      assert.deepStrictEqual(yield* latest(a.list), [])
      assert.strictEqual((yield* latest(a.status)).remaining, 0)
    }).pipe(Effect.scoped, Effect.provide(AtomRegistry.layer))
)
