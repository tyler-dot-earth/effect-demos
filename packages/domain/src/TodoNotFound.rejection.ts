// A way a command can be refused. Over plain HTTP it answers with a 404.
import * as Domain from "@alchemy.run/domain"

export class TodoNotFound extends Domain.Rejection("TodoNotFound", {}, { httpApiStatus: 404 }) {}
