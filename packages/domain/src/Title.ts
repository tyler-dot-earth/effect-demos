// A todo's title, as the domain keeps it: no spaces around it, not empty, and
// short enough for one line.
import { Schema } from "effect"

export const maxTitle = 80

export const Title = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxTitle))

// What someone typed, read as a Title: trimmed first, then checked. The add form
// and the CLI read titles through this, so they refuse what the domain would.
export const TitleFromInput = Schema.Trim.pipe(Schema.decodeTo(Title))
