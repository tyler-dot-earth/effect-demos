// Prints the OpenAPI document without starting a server:  pnpm openapi
import { Console, Effect } from "effect"
import { OpenApi } from "effect/http-api"
import { TodosHttp } from "./http.ts"

Effect.runSync(Console.log(JSON.stringify(OpenApi.fromApi(TodosHttp.api), null, 2)))
