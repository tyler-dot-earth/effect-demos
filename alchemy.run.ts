// What to run. `pnpm dev` runs it all on this machine, with no Cloudflare
// account. (`alchemy deploy` would put the same stack in a real one.)
import { providers as cloudflareProviders } from "@alchemy.run/cloudflare"
import { providers as domainProviders } from "@alchemy.run/domain/Cloudflare"
import { Stack, localState } from "alchemy"
import { Effect, Layer } from "effect"
import TodosWorker from "@todos/server/worker.ts"

export default Stack(
  "EffectTodos",
  {
    providers: Layer.mergeAll(cloudflareProviders(), domainProviders()),
    // What alchemy has created is recorded in .alchemy/, next to this file.
    state: localState()
  },
  Effect.gen(function* () {
    const worker = yield* TodosWorker

    return { url: worker.url.as<string>() }
  })
)
