import type {
  FieldReference,
  ReferenceIndex,
  ReferenceInsertion,
  ReferableField,
} from './types.js';

/**
 * The short token a field is shown by, `$F1` for the first field, `$F2` for the second.
 *
 * A token is positional by design: it is a pointing handle, not an identity. The field's declared
 * id is what an expression stores, so reordering the picker changes the token and never changes
 * the meaning of a saved expression.
 *
 * `field` is the field the token belongs to; `index` is its zero-based position in the ordered
 * field list. The field is read only to refuse a token the caller could not have meant, and the
 * returned token always names the position.
 */
export function referenceTokenOf(field: ReferableField, index: number): string {
  if (field.fieldId.length === 0) {
    throw new Error('a reference token needs a field with a declared id');
  }
  if (!Number.isInteger(index) || index < 0) {
    throw new Error('a reference token needs a non-negative whole index');
  }
  return `$F${String(index + 1)}`;
}

/** Builds the ordered token index for a list of fields, in the order the picker shows them. */
export function referenceIndex(fields: readonly ReferableField[]): ReferenceIndex {
  const ordered: FieldReference[] = [];
  const byId = new Map<string, FieldReference>();
  const byToken = new Map<string, FieldReference>();
  fields.forEach((field, index) => {
    const token = referenceTokenOf(field, index);
    const reference: FieldReference = {
      fieldId: field.fieldId,
      label: field.label,
      token,
      ...(field.pageLabel === undefined ? {} : { pageLabel: field.pageLabel }),
      ...(field.sectionLabel === undefined ? {} : { sectionLabel: field.sectionLabel }),
    };
    ordered.push(reference);
    byId.set(reference.fieldId, reference);
    byToken.set(reference.token, reference);
  });
  return { ordered, byId, byToken };
}

/** The field a token names, or `undefined` when no field in the index carries the token. */
export function resolveReferenceToken(
  index: ReferenceIndex,
  token: string,
): FieldReference | undefined {
  return index.byToken.get(token);
}

/** The reference a field id names, or `undefined` when the id is not in the index. */
export function resolveReferenceField(
  index: ReferenceIndex,
  fieldId: string,
): FieldReference | undefined {
  return index.byId.get(fieldId);
}

/**
 * Inserts a reference at the caret in an expression target.
 *
 * The inserted text is the field's **declared id**, which is what an expression compiles against;
 * the token the author picks by is shown beside the label in the picker and never stored. A
 * selection is replaced. A caret position outside the text is clamped, so a stale selection from
 * another render cannot throw through the picker's callback.
 */
export function insertReferenceAtCaret(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  fieldId: string,
): ReferenceInsertion {
  const start = Math.max(0, Math.min(selectionStart, text.length));
  const end = Math.max(start, Math.min(selectionEnd, text.length));
  const value = `${text.slice(0, start)}${fieldId}${text.slice(end)}`;
  return { value, caret: start + fieldId.length };
}

/**
 * Inserts a token at the caret, for a target that is a token-aware preview rather than an
 * expression target. `insertReferenceAtCaret` is the function an expression editor calls.
 */
export function insertTokenAtCaret(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  token: string,
): ReferenceInsertion {
  const start = Math.max(0, Math.min(selectionStart, text.length));
  const end = Math.max(start, Math.min(selectionEnd, text.length));
  const value = `${text.slice(0, start)}${token}${text.slice(end)}`;
  return { value, caret: start + token.length };
}

/**
 * Replaces every token in a token-aware draft with the declared id it stands for.
 *
 * A draft may be written with the short tokens the picker inserts; this is the one-way read that
 * turns it into Expr v1 source. Tokens are matched longest-first and only at an identifier
 * boundary, so `$F12` is not mistaken for `$F1` followed by `2`. A token inside a string literal
 * is part of the value the author wrote and is left untouched, because rewriting it would change
 * what the expression means.
 */
export function resolveTokensInSource(text: string, index: ReferenceIndex): string {
  const tokens = [...index.byToken.keys()].sort((left, right) => right.length - left.length);
  if (tokens.length === 0) return text;
  let result = '';
  let position = 0;
  while (position < text.length) {
    const char = text[position];
    if (char === '"' || char === "'") {
      const end = stringEnd(text, position);
      result += text.slice(position, end);
      position = end;
      continue;
    }
    const token = tokenAt(text, position, tokens);
    if (token === undefined) {
      result += char;
      position += 1;
      continue;
    }
    result += index.byToken.get(token)?.fieldId ?? token;
    position += token.length;
  }
  return result;
}

/** The index after the closing quote of the literal that starts at `start`, or the text's end. */
function stringEnd(text: string, start: number): number {
  const quote = text[start];
  let position = start + 1;
  while (position < text.length) {
    const char = text[position];
    if (char === '\\') {
      position += 2;
      continue;
    }
    position += 1;
    if (char === quote) return position;
  }
  return text.length;
}

/** The token that starts at `position` and sits between identifier boundaries, if one does. */
function tokenAt(text: string, position: number, tokens: readonly string[]): string | undefined {
  const before = text[position - 1];
  if (before !== undefined && isIdentifierPart(before)) return undefined;
  for (const token of tokens) {
    if (!text.startsWith(token, position)) continue;
    const after = text[position + token.length];
    if (after !== undefined && isIdentifierPart(after)) continue;
    return token;
  }
  return undefined;
}

function isIdentifierPart(char: string): boolean {
  return /[\w$]/.test(char);
}
