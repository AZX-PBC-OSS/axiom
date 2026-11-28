/**
 * The location a validator reports (`#/rules/0/expr`), as the steps a caller can act on and
 * as the document-path notation every compiler diagnostic renders.
 *
 * The location is an RFC 6901 §6 URI fragment identifier, so each `/`-separated token is
 * percent-decoded first and then JSON-Pointer-unescaped (`~1` -> `/`, `~0` -> `~`): decoding
 * before splitting would turn a `/` inside a property name into a path step.
 *
 * When the validated document is supplied, the steps are unambiguous: a numeric token is an
 * index only where the container really is an array, and every other token is the member
 * name it spells. Without the document the pointer alone cannot distinguish `{"0": …}` from
 * `[…]`, so a numeric token stays the string it spells — the renderer keeps the historical
 * array spelling for it, while a caller that needs a decision must supply the document.
 */
export function documentSegments(
  instanceLocation: string,
  document?: unknown,
): readonly (string | number)[] {
  const pointer = instanceLocation.startsWith('#') ? instanceLocation.slice(1) : instanceLocation;
  if (pointer === '') return [];
  const names = pointer
    .split('/')
    .slice(1)
    .map((token) => decodeURIComponent(token).replaceAll('~1', '/').replaceAll('~0', '~'));
  const segments: (string | number)[] = [];
  let current: unknown = document;
  let known = document !== undefined;
  for (const name of names) {
    if (known && Array.isArray(current) && /^\d+$/.test(name)) {
      segments.push(Number(name));
      current = current[Number(name)];
      continue;
    }
    segments.push(name);
    if (!known) continue;
    if (typeof current !== 'object' || current === null) {
      known = false;
    } else {
      current = Reflect.get(current, name);
    }
  }
  return segments;
}

/** An identifier member name that renders dotted (`.name`) rather than bracket-quoted. */
const IDENTIFIER_MEMBER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * One object member step appended to `parent` in injective document-path notation:
 * `.name` when the member is an identifier and `["name"]` otherwise.
 *
 * Quoting covers a dot in a property name, a key that is all digits, a quote, a backslash
 * and every control character, so two distinct locations render distinctly.
 */
export function documentMemberPath(parent: string, member: string): string {
  return IDENTIFIER_MEMBER.test(member)
    ? `${parent}.${member}`
    : `${parent}[${JSON.stringify(member)}]`;
}

/**
 * A validator instance location rendered in the document-path notation every compiler
 * diagnostic uses (`$.rules[0].expr`).
 *
 * When the validated document is supplied, the notation is injective: a numeric token is
 * written `[n]` only where the container really is an array, and an object member whose
 * name is not an identifier is quoted. Without the document, a numeric token keeps the
 * array spelling, because the pointer alone cannot distinguish `{"0": …}` from `[…]`.
 */
export function documentPath(instanceLocation: string, document?: unknown): string {
  const known = document !== undefined;
  let rendered = '$';
  for (const segment of documentSegments(instanceLocation, document)) {
    if (typeof segment === 'number') {
      rendered += `[${String(segment)}]`;
      continue;
    }
    if (!known && /^\d+$/.test(segment)) {
      // Without the document the pointer cannot say whether this is an index or a member
      // named "0"; the array spelling is the historical rendering.
      rendered += `[${segment}]`;
      continue;
    }
    rendered = documentMemberPath(rendered, segment);
  }
  return rendered;
}

/**
 * The steps one rendered document path names: the inverse of `documentPath`.
 *
 * The result is tagged because a path that is not one `documentPath` produced is not a location
 * at all. A caller that needed a location could otherwise read a partial answer — `$.a.b]` as
 * `['a', 'b']` — and attach a diagnostic to a declaration it never named. The failure carries the
 * offset it stopped at, so a caller reporting an unreadable path can quote it.
 */
export type DocumentPathParse =
  | { readonly ok: true; readonly segments: readonly (string | number)[] }
  | { readonly ok: false; readonly at: number; readonly detail: string };

/** An identifier step: the dotted spelling `documentPath` emits for such a member. */
const IDENTIFIER_STEP = /^[A-Za-z_][A-Za-z0-9_]*/u;

/** An array index as `documentPath` spells it: decimal, no sign, no leading zero. */
const INDEX_STEP = /^(?:0|[1-9][0-9]*)$/u;

/**
 * Reads one rendered document path back into its steps.
 *
 * This reads the three step forms `documentPath` writes — `$`, then `.name` for a member the
 * renderer spells as an identifier, `[n]` for a non-negative array index, and `["name"]` for a
 * member it had to quote — so every path the renderer produces reads back to the steps it
 * rendered. A quoted member is read whether or not the renderer would have spelled it dotted,
 * because the two name one step; a step it does not recognise stops the parse rather than yielding
 * the steps read so far, an index with a leading zero is refused because the renderer never writes
 * one, and an index beyond `Number.MAX_SAFE_INTEGER` is refused because no array has one.
 */
export function parseDocumentPath(path: string): DocumentPathParse {
  if (!path.startsWith('$')) {
    return { ok: false, at: 0, detail: 'a document path starts with `$`' };
  }
  const segments: (string | number)[] = [];
  let index = 1;
  while (index < path.length) {
    if (path[index] === '.') {
      const name = IDENTIFIER_STEP.exec(path.slice(index + 1));
      if (name === null) {
        return {
          ok: false,
          at: index,
          detail:
            'a `.` step names an identifier: a letter or underscore first, then letters, digits or underscores',
        };
      }
      segments.push(name[0]);
      index += name[0].length + 1;
      continue;
    }
    if (path[index] !== '[') {
      return {
        ok: false,
        at: index,
        detail: 'a document-path step is `.name`, `[n]` or `["name"]`',
      };
    }
    if (path[index + 1] === '"') {
      const quoted = quotedStep(path, index);
      if (!quoted.ok) return quoted;
      segments.push(quoted.member);
      index = quoted.end;
      continue;
    }
    const close = path.indexOf(']', index + 1);
    if (close < 0) {
      return { ok: false, at: index, detail: 'an `[` step is not closed by `]`' };
    }
    const token = path.slice(index + 1, close);
    if (!INDEX_STEP.test(token)) {
      return {
        ok: false,
        at: index,
        detail:
          'an index step is decimal, unsigned and without a leading zero; a member whose name is not an identifier is quoted',
      };
    }
    const arrayIndex = Number(token);
    if (!Number.isSafeInteger(arrayIndex)) {
      return {
        ok: false,
        at: index,
        detail: 'an index step names an array element, so it is a safe integer',
      };
    }
    segments.push(arrayIndex);
    index = close + 1;
  }
  return { ok: true, segments };
}

/** One quoted member step, decoded, and the offset just past its closing `]`. */
type QuotedStep =
  | { readonly ok: true; readonly member: string; readonly end: number }
  | { readonly ok: false; readonly at: number; readonly detail: string };

/**
 * The member a `["…"]` step spells.
 *
 * The token is a JSON string literal — `JSON.stringify` wrote it — so the closing quote is found
 * by walking the escapes rather than by the next `"`, which a member containing a quote would
 * end early. A token that is not valid JSON is not one the renderer produced.
 */
function quotedStep(path: string, start: number): QuotedStep {
  // `start` is the `[`, so `start + 1` is the opening quote the caller found.
  let index = start + 2;
  let close = -1;
  while (index < path.length) {
    if (path[index] === '\\') {
      index += 2;
      continue;
    }
    if (path[index] === '"') {
      close = index;
      break;
    }
    index += 1;
  }
  if (close < 0) {
    return { ok: false, at: start, detail: 'a quoted member is not closed by `"`' };
  }
  if (path[close + 1] !== ']') {
    return { ok: false, at: close + 1, detail: 'a quoted member is closed by `]`' };
  }
  const literal = path.slice(start + 1, close + 1);
  let decoded: unknown;
  try {
    decoded = JSON.parse(literal);
  } catch {
    return { ok: false, at: start, detail: 'a quoted member is a JSON string literal' };
  }
  return typeof decoded === 'string'
    ? { ok: true, member: decoded, end: close + 2 }
    : { ok: false, at: start, detail: 'a quoted member is a JSON string literal' };
}
