// A way a command can be refused. Over plain HTTP it answers with a 404.
import { Rejection } from "@alchemy.run/domain"

export class TodoNotFound extends Rejection("TodoNotFound", {}, { httpApiStatus: 404 }) {}
