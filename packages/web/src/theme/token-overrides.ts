/**
 * Fail-closed validator for host-controlled `--ax-*` token overrides.
 *
 * A host restates a token either as a concrete literal or as a reference to one of its own CSS
 * custom properties, `var(--ui-primary)` or `var(--ui-primary, <literal fallback>)`. The reference
 * grammar is closed rather than delegated to CSS: one non-empty custom-property name, an optional
 * literal fallback, no nested function, no declaration delimiter, and no loop through the token
 * being restated or the sheet's own font alias. The whole map is validated before any
 * write, so a refused entry leaves the target untouched.
 */

/** The colour roles. Each is a `#rgb` / `#rrggbb` spelling, the form the sheet declares. */
const COLOUR_TOKENS = [
  '--ax-accent',
  '--ax-accent-contrast',
  '--ax-accent-hover',
  '--ax-accent-soft',
  '--ax-bg',
  '--ax-border',
  '--ax-border-strong',
  '--ax-danger',
  '--ax-danger-soft',
  '--ax-dialog-surface',
  '--ax-divider',
  '--ax-fg',
  '--ax-fg-muted',
  '--ax-fg-on-accent',
  '--ax-fg-subtle',
  '--ax-focus-ring',
  '--ax-info',
  '--ax-info-soft',
  '--ax-ok',
  '--ax-ok-soft',
  '--ax-surface',
  '--ax-surface-2',
  '--ax-surface-3',
  '--ax-warn',
  '--ax-warn-soft',
] as const;

/** Lengths: a control size, a spacing step, a type size, a width or a radius. */
const LENGTH_TOKENS = [
  '--ax-checkpoint-size',
  '--ax-chrome-height',
  '--ax-control-height',
  '--ax-control-mark',
  '--ax-control-switch-block',
  '--ax-control-switch-inline',
  '--ax-control-switch-thumb',
  '--ax-dialog-width',
  '--ax-letter-label',
  '--ax-measure',
  '--ax-radius-0',
  '--ax-radius-full',
  '--ax-radius-lg',
  '--ax-radius-md',
  '--ax-radius-sm',
  '--ax-radius-xs',
  '--ax-row-height',
  '--ax-space-0',
  '--ax-space-1',
  '--ax-space-2',
  '--ax-space-3',
  '--ax-space-4',
  '--ax-space-5',
  '--ax-space-6',
  '--ax-space-7',
  '--ax-space-8',
  '--ax-text-2xl',
  '--ax-text-base',
  '--ax-text-body',
  '--ax-text-control',
  '--ax-text-error',
  '--ax-text-group',
  '--ax-text-hint',
  '--ax-text-label',
  '--ax-text-lg',
  '--ax-text-page',
  '--ax-text-question',
  '--ax-text-section',
  '--ax-text-sm',
  '--ax-text-xl',
  '--ax-text-xs',
  '--ax-touch-height',
  '--ax-width-fill',
  '--ax-width-narrow',
] as const;

/** Outline geometry accepts CSS lengths, but unlike radii and sizes it cannot use percentages. */
const FOCUS_RING_LENGTH_TOKENS = ['--ax-focus-ring-offset', '--ax-focus-ring-width'] as const;

/** Unitless numbers: line heights and font weights. */
const NUMBER_TOKENS = [
  '--ax-leading-body',
  '--ax-leading-tight',
  '--ax-weight-bold',
  '--ax-weight-medium',
  '--ax-weight-regular',
  '--ax-weight-semibold',
] as const;

const DURATION_TOKENS = ['--ax-duration-base', '--ax-duration-fast'] as const;
const EASING_TOKENS = ['--ax-ease'] as const;
const FONT_TOKENS = ['--ax-font-mono', '--ax-font-sans'] as const;

/** The one translucent fill; it carries an alpha channel the other colours do not. */
const SCRIM_TOKENS = ['--ax-overlay-scrim'] as const;

/** Every token a host may restate. */
export const THEME_TOKEN_NAMES: readonly ThemeTokenName[] = [
  ...COLOUR_TOKENS,
  ...SCRIM_TOKENS,
  ...LENGTH_TOKENS,
  ...FOCUS_RING_LENGTH_TOKENS,
  ...NUMBER_TOKENS,
  ...DURATION_TOKENS,
  ...EASING_TOKENS,
  ...FONT_TOKENS,
];

/** One `--ax-*` name a host may restate. */
export type ThemeTokenName =
  | (typeof COLOUR_TOKENS)[number]
  | (typeof SCRIM_TOKENS)[number]
  | (typeof LENGTH_TOKENS)[number]
  | (typeof FOCUS_RING_LENGTH_TOKENS)[number]
  | (typeof NUMBER_TOKENS)[number]
  | (typeof DURATION_TOKENS)[number]
  | (typeof EASING_TOKENS)[number]
  | (typeof FONT_TOKENS)[number];

/**
 * The overrides a host controls, as a partial map of the token contract.
 *
 * A key that is not in the map is a token the host leaves to the sheet; removing a key on a later
 * call returns that token to what the sheet — or a brand, or the host's own inline style — said.
 */
export type ThemeTokens = Readonly<Partial<Record<ThemeTokenName, string | undefined>>>;

/** Why one entry was refused, named by the token and the value as it was passed. */
export interface TokenOverrideRefusal {
  /** The token whose entry failed, so a host can point at the line that wrote it. */
  readonly token: string;
  /** The refusal in one sentence, naming the value and the grammar it had to satisfy. */
  readonly reason: string;
}

/** The outcome of validating a whole override map: every entry, or the first one that failed. */
export type TokenOverrideValidation =
  | { readonly kind: 'valid'; readonly properties: Readonly<Record<string, string>> }
  | { readonly kind: 'invalid'; readonly refusal: TokenOverrideRefusal };

const HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu;
const SCRIM_HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/iu;
const SCRIM_SPACE =
  /^rgb\(\s*\d{1,3}\s+\d{1,3}\s+\d{1,3}\s*(?:\/\s*(?:\d+(?:\.\d+)?|\.\d+)%?)?\s*\)$/iu;
const SCRIM_COMMA =
  /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:\d+(?:\.\d+)?|\.\d+)%?)?\s*\)$/iu;
const LENGTH =
  /^(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|%|ch|ex|rlh|lh|vw|vh|vmin|vmax|vi|vb|svh|lvh|dvh|cqw|cqh|cqi|cqb|cqmin|cqmax|pt|pc|in|cm|mm|q)$/iu;
const NUMBER = /^\d+(?:\.\d+)?$/u;
const DURATION = /^(?:\d+(?:\.\d+)?)(?:ms|s)$/iu;
const EASING_KEYWORDS = new Set(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']);
const DECIMAL = String.raw`-?(?:\d+(?:\.\d+)?|\.\d+)`;
const CUBIC_BEZIER = new RegExp(
  String.raw`^cubic-bezier\(\s*(${DECIMAL})\s*,\s*(${DECIMAL})\s*,\s*(${DECIMAL})\s*,\s*(${DECIMAL})\s*\)$`,
  'iu',
);
/**
 * A font stack: family names, quoted or bare, and comma separators.
 *
 * The character class is the guard, not a parser: it admits every spelling the sheet uses and
 * refuses the delimiters that would end a declaration or open a second one (`;`, `{`, `}`, `/`,
 * `(`, `\\`). A stack may span lines — `tokens.css` wraps its own.
 */
const FONT_STACK = /^[A-Za-z0-9\s,"'._-]+$/u;

function isColour(value: string): boolean {
  return HEX_COLOUR.test(value);
}

function isScrim(value: string): boolean {
  return SCRIM_HEX.test(value) || SCRIM_SPACE.test(value) || SCRIM_COMMA.test(value);
}

function isLength(value: string): boolean {
  return value === '0' || LENGTH.test(value);
}

function isFocusRingLength(value: string): boolean {
  return isLength(value) && !value.endsWith('%');
}

function isNumber(value: string): boolean {
  return NUMBER.test(value) && Number(value) > 0;
}

function isDuration(value: string): boolean {
  return value === '0' || DURATION.test(value);
}

function isEasing(value: string): boolean {
  if (EASING_KEYWORDS.has(value.toLowerCase())) return true;
  const curve = CUBIC_BEZIER.exec(value);
  if (curve === null) return false;
  const coordinates = curve.slice(1).map(Number);
  const x1 = coordinates[0];
  const x2 = coordinates[2];
  if (x1 === undefined || x2 === undefined || !coordinates.every(Number.isFinite)) return false;
  // CSS rejects the whole timing function when either x coordinate leaves the unit interval.
  return x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1;
}

/** One comma-separated family, with quotes balanced inside the family they delimit. */
function isFontFamily(value: string): boolean {
  const family = value.trim();
  if (family === '') return false;
  const quote = family[0];
  if (quote === '"' || quote === "'") {
    if (family.length < 2 || !family.endsWith(quote)) return false;
    const contents = family.slice(1, -1);
    return contents.trim() !== '' && !contents.includes(quote) && !/[\r\n]/u.test(contents);
  }
  return !/["'\r\n]/u.test(family) && /[A-Za-z]/u.test(family);
}

function isFontStack(value: string): boolean {
  if (!FONT_STACK.test(value)) return false;
  let quote: '"' | "'" | undefined;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (quote !== undefined) {
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character !== ',') continue;
    if (!isFontFamily(value.slice(start, index))) return false;
    start = index + 1;
  }
  return quote === undefined && isFontFamily(value.slice(start));
}

/** The mono stack may alias sans; any variable on sans can cycle through the default mono alias. */
const SHEET_ALIASES: ReadonlyMap<string, string> = new Map([['--ax-font-mono', '--ax-font-sans']]);

/** The grammar one token accepts, keyed by name so the allow-list is one lookup. */
type Grammar = (value: string) => boolean;

const GRAMMARS: ReadonlyMap<string, Grammar> = new Map<string, Grammar>([
  ...COLOUR_TOKENS.map((token): readonly [string, Grammar] => [token, isColour]),
  ...SCRIM_TOKENS.map((token): readonly [string, Grammar] => [token, isScrim]),
  ...LENGTH_TOKENS.map((token): readonly [string, Grammar] => [token, isLength]),
  ...FOCUS_RING_LENGTH_TOKENS.map((token): readonly [string, Grammar] => [
    token,
    isFocusRingLength,
  ]),
  ...NUMBER_TOKENS.map((token): readonly [string, Grammar] => [token, isNumber]),
  ...DURATION_TOKENS.map((token): readonly [string, Grammar] => [token, isDuration]),
  ...EASING_TOKENS.map((token): readonly [string, Grammar] => [token, isEasing]),
  ...FONT_TOKENS.map((token): readonly [string, Grammar] => [token, isFontStack]),
]);

/** The grammar one token accepts, or `undefined` when the token is unknown. */
function grammarOf(token: string): Grammar | undefined {
  return GRAMMARS.get(token);
}

/** The grammar one token accepts, in the words a refusal uses after `is not`. */
function grammarName(accepts: Grammar): string {
  if (accepts === isScrim) return 'a hex, rgb() or rgba() colour with an alpha channel';
  if (accepts === isColour) return 'a #rgb or #rrggbb colour';
  if (accepts === isLength) return 'a length such as 0, 8px or 1.5rem';
  if (accepts === isFocusRingLength) {
    return 'a non-percentage length such as 0, 2px or 1.5rem';
  }
  if (accepts === isNumber) return 'a positive unitless number';
  if (accepts === isDuration) return '0 or a duration such as 120ms or 0.2s';
  if (accepts === isEasing) return 'a timing keyword or a cubic-bezier() curve';
  return 'a comma-separated font stack or a font token reference';
}

/** The grammar one token accepts, without a leading article so `not a usable …` reads cleanly. */
function usableGrammarName(accepts: Grammar): string {
  if (accepts === isDuration) return 'duration such as 0, 120ms or 0.2s';
  return grammarName(accepts).replace(/^a\s+/u, '');
}

/**
 * What a host value that opens with `var(` turned out to be.
 *
 * `absent` is every value that is not a reference at all, which the token's own grammar then
 * judges. The other two arms are the reference and the reason a reference-shaped value is not
 * safe to write.
 */
type VariableReference =
  | { readonly kind: 'absent' }
  | { readonly kind: 'malformed'; readonly reason: string }
  | { readonly kind: 'reference'; readonly name: string; readonly fallback?: string };

const VAR_PREFIX = /^var\(/iu;
const VAR_REFERENCE = /^var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([\s\S]*?)\s*)?\)$/iu;
/** A custom-property value is not a declaration: no declaration delimiter or CSS comment may ride in it. */
const VAR_DELIMITER = /[;{}]|\/\*|\*\//u;
const VAR_URL = /url\(/iu;

/** Whether every opening parenthesis is closed, without a close arriving first. */
function balancedParens(value: string): boolean {
  let depth = 0;
  for (const character of value) {
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/**
 * Read one `var(--name)` or `var(--name, literal)` reference, or say why it is not safe to write.
 *
 * CSS resolves a custom property reference lazily, so a value that only looks like one is still a
 * value the sheet may carry. The grammar is therefore closed: one non-empty custom property name,
 * an optional literal fallback, and no nested function call.
 */
function variableReferenceOf(value: string): VariableReference {
  if (!VAR_PREFIX.test(value)) return { kind: 'absent' };
  if (VAR_DELIMITER.test(value)) {
    return {
      kind: 'malformed',
      reason: 'a var() value cannot carry a declaration delimiter or comment',
    };
  }
  if (VAR_URL.test(value)) {
    return { kind: 'malformed', reason: 'a var() value cannot name a url()' };
  }
  if ((value.match(/var\(/giu) ?? []).length > 1) {
    return {
      kind: 'malformed',
      reason: 'a var() fallback must be a literal, so a nested var() is refused',
    };
  }
  if (!balancedParens(value)) {
    return { kind: 'malformed', reason: 'its parentheses are not balanced' };
  }
  const match = VAR_REFERENCE.exec(value);
  if (match === null) {
    return {
      kind: 'malformed',
      reason:
        'a var() reference must name a custom property such as var(--ui-primary), optionally with a literal fallback',
    };
  }
  const name = match[1] ?? '';
  if (name === '') {
    return { kind: 'malformed', reason: 'its custom property name is empty' };
  }
  if (match[2] === undefined) return { kind: 'reference', name };
  const fallback = match[2].trim();
  if (fallback === '') {
    return { kind: 'malformed', reason: 'an empty fallback would leave the token with no value' };
  }
  return { kind: 'reference', name, fallback };
}

/**
 * The first overridden token whose references close a loop, in the map's own order.
 *
 * Every reference is an edge, including one with a fallback: CSS builds the dependency graph before
 * fallback substitution, so a fallback does not rescue a consumer of the cyclic custom property.
 * The sheet's own alias is an edge too while the host has not replaced it: `--ax-font-mono` defaults
 * to `var(--ax-font-sans)`, and an override that points sans back at mono would leave both empty.
 */
function cycleTokenOf(
  references: ReadonlyMap<string, string>,
  overriddenTokens: ReadonlySet<string>,
): string | undefined {
  const edges = new Map<string, string>(references);
  for (const [token, target] of SHEET_ALIASES) {
    // Any override replaces the sheet's declaration, including a literal or a reference with a
    // fallback. Only an untouched alias remains an edge in the graph.
    if (!overriddenTokens.has(token)) edges.set(token, target);
  }
  for (const start of references.keys()) {
    const seen = new Set<string>();
    let cursor: string | undefined = start;
    while (cursor !== undefined) {
      if (seen.has(cursor)) return start;
      seen.add(cursor);
      cursor = edges.get(cursor);
    }
  }
  return undefined;
}

/**
 * Validate a whole override map without touching the document.
 *
 * The map crosses from host code, so its members are read as `unknown`: the type is a promise the
 * runtime cannot check, and a value that is not a string is refused rather than coerced.
 */
export function validateTokenOverrides(tokens: ThemeTokens | undefined): TokenOverrideValidation {
  const properties: Record<string, string> = {};
  // CSS counts a reference as a dependency even when it carries a fallback. Only literal values
  // add no edge; the fallback itself is literal because nested references were refused above.
  const references = new Map<string, string>();
  if (tokens === undefined) return { kind: 'valid', properties };
  for (const [token, raw] of Object.entries<string | undefined>(tokens)) {
    if (raw === undefined) continue;
    // The map crosses from host code as `unknown` in fact if not in type: a non-string member is
    // refused rather than coerced, because `String(value)` in a custom property is a value nobody
    // chose.
    if (typeof raw !== 'string') {
      return {
        kind: 'invalid',
        refusal: {
          token,
          reason: `${token} was restated as ${JSON.stringify(raw)}, which is not a string.`,
        },
      };
    }
    const value = raw.trim();
    const accepts = grammarOf(token);
    if (accepts === undefined) {
      return {
        kind: 'invalid',
        refusal: {
          token,
          reason: `${token} is not a token this sheet declares, so no value can be checked for it.`,
        },
      };
    }
    const reference = variableReferenceOf(value);
    if (reference.kind === 'malformed') {
      return {
        kind: 'invalid',
        refusal: {
          token,
          reason: `${token} was restated as ${JSON.stringify(value)}, which cannot be read as a token value: ${reference.reason}.`,
        },
      };
    }
    if (reference.kind === 'reference') {
      if (reference.name === token) {
        return {
          kind: 'invalid',
          refusal: {
            token,
            reason: `${token} was restated as ${JSON.stringify(value)}, which refers to itself, so it is not a usable ${usableGrammarName(accepts)}.`,
          },
        };
      }
      if (reference.fallback !== undefined && !accepts(reference.fallback)) {
        return {
          kind: 'invalid',
          refusal: {
            token,
            reason: `${token} was restated as ${JSON.stringify(value)}, whose fallback is not ${grammarName(accepts)}.`,
          },
        };
      }
      references.set(token, reference.name);
      properties[token] = value;
      continue;
    }
    if (!accepts(value)) {
      return {
        kind: 'invalid',
        refusal: {
          token,
          reason: `${token} was restated as ${JSON.stringify(value)}, which is not ${grammarName(accepts)}.`,
        },
      };
    }
    properties[token] = value;
  }
  const cycle = cycleTokenOf(references, new Set(Object.keys(properties)));
  if (cycle !== undefined) {
    const cycleGrammar = grammarOf(cycle);
    return {
      kind: 'invalid',
      refusal: {
        token: cycle,
        reason: `${cycle} was restated as ${JSON.stringify(properties[cycle])}, which closes a var() loop, so every token in it would be left with no value and it is not a usable ${cycleGrammar === undefined ? 'token value' : usableGrammarName(cycleGrammar)}.`,
      },
    };
  }
  return { kind: 'valid', properties };
}
