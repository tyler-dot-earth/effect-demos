// Only a todo's owner may tick it, remove it, or hand it to someone.
import * as Domain from "@alchemy.run/domain"

export class NotYours extends Domain.Rejection("NotYours", {}, { httpApiStatus: 403 }) {}
