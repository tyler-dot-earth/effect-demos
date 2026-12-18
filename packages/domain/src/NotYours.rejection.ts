// Only a todo's owner may tick it, remove it, or hand it to someone.
import { Rejection } from "@alchemy.run/domain"

export class NotYours extends Rejection("NotYours", {}, { httpApiStatus: 403 }) {}
