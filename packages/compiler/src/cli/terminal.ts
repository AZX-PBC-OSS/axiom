/**
 * The terminal boundary.
 *
 * Nothing that reaches a terminal is trusted. Every line the command line writes
 * interpolates text an untrusted document declared — a field name, an option code, a CSV
 * cell, a file path — so the last step before a byte leaves is `terminalText`, which spells
 * out every code point a terminal acts on. An emitted JSON document goes through `jsonText`
 * instead, which spells those code points as JSON escapes and so stays parseable.
 */
import process from 'node:process';

/** Whether a terminal acts on this code point, or a bidi control reorders the line with it. */
function isTerminalControl(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/**
 * Text safe to write to an operator's terminal.
 *
 * A diagnostic interpolates what an untrusted document declared, and not all of it is
 * constrained: the validator quotes an offending property name back in its message, a
 * message catalogue carries free text, and `option.code` is any non-empty string. Emitting
 * those bytes raw would let the document drive the terminal — rewriting the screen, setting
 * a title, writing the clipboard, or injecting a clickable OSC 8 link into an operator's
 * terminal and a CI log — and a newline inside one would forge extra diagnostic lines.
 * Unicode bidirectional controls are spelled out for the same reason: they reorder the rest
 * of the line, so a document could disguise which path a refusal names. Every C0, C1, DEL
 * code point and every code point with the Unicode `Bidi_Control` property — U+061C,
 * U+200E, U+200F, U+202A-U+202E and U+2066-U+2069 — is spelled as `<hex>` instead of
 * emitted; the terminal is the boundary, and nothing crosses it unencoded.
 */
function terminalText(text: string): string {
  let encoded = '';
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    encoded += isTerminalControl(code) ? `<${code.toString(16).padStart(2, '0')}>` : character;
  }
  return encoded;
}

/**
 * The code points that reach a terminal hostile through JSON text: DEL, the C1 range and
 * every bidi control. C0 is absent because `JSON.stringify` already spells those inside a
 * string literal, and the structural characters a pretty-printed document contains are
 * ASCII, so neither can be hit by this replacement.
 */
const JSON_TERMINAL_CONTROL = /[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * A document serialized as JSON text a terminal can be shown.
 *
 * An emitted artifact carries message catalogues, which are free text, so the bytes go to
 * stdout through the same boundary as a diagnostic: each code point a terminal acts on
 * becomes its JSON `\uXXXX` escape. That is a legal spelling of the same string, so what a
 * caller pipes onward still parses back to the document that was compiled.
 */
export function jsonText(value: unknown): string {
  return jsonTerminalText(JSON.stringify(value, null, 2));
}

/**
 * Already-serialized JSON text, spelled for a terminal.
 *
 * A command that writes its own canonical bytes rather than a pretty document still crosses the
 * same boundary when it writes them to a stream: RFC 8785 spells a C0 control as an escape, but
 * DEL, the C1 range and the bidi controls stay literal, and a document those bytes came from
 * declared them. Each becomes its JSON escape, which parses back to the same string.
 */
export function jsonTerminalText(text: string): string {
  return text.replace(
    JSON_TERMINAL_CONTROL,
    (character) => `\\u${(character.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`,
  );
}

/** One escaped line of a command's own output. */
export function printLine(text: string): void {
  process.stdout.write(`${terminalText(text)}\n`);
}

/** One escaped line of a command's diagnostics. */
export function printErrorLine(text: string): void {
  process.stderr.write(`${terminalText(text)}\n`);
}

/**
 * This module's own constant text — help and usage — written verbatim.
 * Nothing an untrusted document declared may reach this function: it is not escaped, which
 * is why the only callers pass a member of `USAGE` or `HELP`.
 */
export function printStaticText(text: string): void {
  process.stdout.write(text);
}

/** The same constant text on the diagnostics stream, for a command that cannot run. */
export function printStaticError(text: string): void {
  process.stderr.write(text);
}

/** Whether a write failed because the reader closed the pipe it was reading from. */
function isClosedPipe(cause: unknown): boolean {
  return cause instanceof Error && 'code' in cause && cause.code === 'EPIPE';
}

/**
 * A reader that stops reading is not a document failure.
 *
 * `compile` and `compile-dataset` emit artifacts that can be megabytes long, so
 * `axiom-cli compile … | head` closes the pipe while the document is still being written. An
 * unhandled `EPIPE` ends the run with a Node stack trace and exit code 1 — the code this
 * program's own contract reserves for a document that failed to compile — so the rest of the
 * document is dropped instead and the command's own verdict stands. Every other write failure
 * is still thrown: this handler knows how to ignore one condition, not how to report all of
 * them, and a stream that failed for another reason must stay as loud as it was.
 */
export function ignoreClosedPipe(stream: NodeJS.WriteStream): void {
  stream.on('error', (cause: unknown) => {
    if (isClosedPipe(cause)) return;
    throw cause;
  });
}

/** The underlying cause of a failure, so the operator sees what the system actually said. */
export function causeText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
