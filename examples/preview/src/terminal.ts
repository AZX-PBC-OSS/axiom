/**
 * Terminal output encoding for the preview command.
 *
 * Diagnostics and startup errors can echo untrusted schema members, option codes, message text, or
 * file paths onto stderr. Spelling every C0, C1, DEL, and Unicode Bidi_Control code point as
 * `<hex>` prevents terminal escape injection, OSC hyperlinks, visual reordering, and forged
 * diagnostic lines.
 */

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
 * Code points that can reach a terminal unescaped inside serialized JSON text: DEL (0x7f),
 * the C1 range (0x80..0x9f), and Unicode Bidi_Control characters. Matches the CLI counterpart
 * in `packages/compiler/src/cli/terminal.ts`.
 */
const JSON_TERMINAL_CONTROL = /[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** Encodes terminal control and Unicode bidi control code points as `<hex>`. */
export function terminalText(text: string): string {
  let encoded = '';
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    encoded += isTerminalControl(code) ? `<${code.toString(16).padStart(2, '0')}>` : character;
  }
  return encoded;
}

/**
 * Escapes DEL, C1, and Unicode bidi controls inside already-serialized JSON text as `\uXXXX`
 * escapes so terminal output stays parseable JSON without emitting raw terminal controls.
 * Mirrors `jsonTerminalText` in `packages/compiler/src/cli/terminal.ts`.
 */
export function jsonTerminalText(json: string): string {
  return json.replace(
    JSON_TERMINAL_CONTROL,
    (character) => `\\u${(character.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`,
  );
}
