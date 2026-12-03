/**
 * Rendering of client-supplied text inside server log lines.
 *
 * Agent identity values (the `agentId`, `name` and `version` of an `auth`
 * message, a token name in the store) end up interpolated into `console.*`
 * messages. Read raw, a newline in such a value lets the client append a forged
 * line to the server log, and an escape or a bidi control can make a terminal
 * show text that was never sent. `logSafe()` renders every such character
 * visibly and caps the length, so one value is one line of a known size.
 *
 * The same character class backs the field bounds of `wsAuthMessageSchema` in
 * `schemas.ts`; it lives here so the log rendering and the rule that refuses
 * these characters at the edge cannot drift apart.
 */

/** Longest text `logSafe()` keeps before it marks the cut. */
export const LOG_TEXT_MAX_LENGTH = 128

/** Appended when `logSafe()` cut the value. */
const TRUNCATION_MARKER = '...'

// Cc: the C0 and C1 controls and DEL (a line feed, a carriage return, an
// escape). Cf: the format characters (the bidi controls, the zero-width marks,
// the byte order mark). U+2028 and U+2029 are the line and paragraph
// separators: they are not whitespace for `\s` everywhere, they end a line in
// some readers, and a JSON-encoded log line renders them ambiguously.
const UNSAFE_CHAR_CLASS = '[\\p{Cc}\\p{Cf}\\u2028\\u2029]'
const unsafeOne = new RegExp(UNSAFE_CHAR_CLASS, 'u')
const unsafeAll = new RegExp(UNSAFE_CHAR_CLASS, 'gu')

/** True when `value` holds a character that must not reach a log line raw. */
export function containsUnsafeText(value: string): boolean {
  return unsafeOne.test(value)
}

/**
 * `value` with every control, format or line-separator character replaced by
 * its visible `\uXXXX` escape, cut to `max` characters with a trailing `...`
 * when it was longer. Text without such a character comes back unchanged.
 */
export function logSafe(value: string, max: number = LOG_TEXT_MAX_LENGTH): string {
  const capped = value.length > max ? `${value.slice(0, max)}${TRUNCATION_MARKER}` : value
  return capped.replace(unsafeAll, (ch) => `\\u${(ch.codePointAt(0) as number).toString(16).padStart(4, '0')}`)
}
