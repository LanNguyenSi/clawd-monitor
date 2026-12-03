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
 * A backslash and a double quote are rendered too, although neither can forge a
 * line: several log sites put the value between quotes, and an unescaped `"`
 * there lets the client close the quote and make the delimiter of the line
 * belong to its own text. Escaping the backslash keeps the rendering one-to-one
 * (an input that already spells `\u0007` as six characters comes back as
 * `\\u0007`, which no reader confuses with a real BEL), and it keeps a value
 * ending in a backslash from swallowing the character after it.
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
// The class body is shared by both rules below, so the characters `logSafe()`
// escapes cannot drift away from the ones the schema refuses; the delimiters it
// escapes besides are added by the second constant only.
const UNSAFE_CLASS_BODY = '\\p{Cc}\\p{Cf}\\u2028\\u2029'
const unsafeOne = new RegExp(`[${UNSAFE_CLASS_BODY}]`, 'u')

// The characters `logSafe()` escapes: the class above plus the backslash (it
// starts an escape) and the double quote (it closes one). `containsUnsafeText`
// stays on the class above: a backslash or a quote in an `agentId` is
// inconvenient, not a way to forge a line, and the field bounds of `schemas.ts`
// must not change with the rendering rule.
const logSafeAll = new RegExp(`[${UNSAFE_CLASS_BODY}\\\\"]`, 'gu')

/** True when `value` holds a character that must not reach a log line raw. */
export function containsUnsafeText(value: string): boolean {
  return unsafeOne.test(value)
}

/** The visible escape `logSafe()` renders one escaped character as. */
function escapeChar(ch: string): string {
  if (ch === '\\') return '\\\\'
  if (ch === '"') return '\\"'
  const code = ch.codePointAt(0) as number
  // Above the BMP four hex digits are not enough, and a variable-width plain
  // `\uXXXX` would run into the text after it, so the code point is written in
  // braces the way JavaScript spells it: `\u{1d173}`.
  return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, '0')}`
}

/**
 * `value` with every control, format or line-separator character replaced by
 * its visible `\uXXXX` escape (a code point above U+FFFF by `\u{XXXXX}`), with
 * every backslash and double quote escaped, and cut to `max` characters with a
 * trailing `...` when it was longer. Text without such a character comes back
 * unchanged. One pass over both sets, so the escape character the output adds
 * is never escaped again: an input `\u0007` and a real BEL render differently.
 */
export function logSafe(value: string, max: number = LOG_TEXT_MAX_LENGTH): string {
  const capped = value.length > max ? `${value.slice(0, max)}${TRUNCATION_MARKER}` : value
  return capped.replace(logSafeAll, escapeChar)
}
