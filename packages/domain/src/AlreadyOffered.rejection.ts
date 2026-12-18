// It's on offer to someone. Until they answer, or the offer lapses, it stays
// as it is: nobody can tick it, remove it, or offer it again.
import * as Domain from "@alchemy.run/domain"

export class AlreadyOffered extends Domain.Rejection(
  "AlreadyOffered",
  {},
  { httpApiStatus: 409 }
) {}
