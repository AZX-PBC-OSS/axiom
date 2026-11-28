import { assertNever, AxiomError } from '../model/errors.js';
import type { CompiledMessage, MessageNode } from '../model/types.js';
import { MAX_DECIMAL_EXPONENT } from './decimal.js';
import { cardinalCategory } from './plural.js';
import { catalogueEntry, resolveSchemaLocale } from './select-locale.js';
import type { LocaleCatalogue } from './select-locale.js';

export { cardinalCategory } from './plural.js';
export type { PluralCategory } from './plural.js';
// `resolveSchemaLocale` is not re-exported here: selection reads the artifact and no CLDR data,
// so the root entry carries it and a rule-only host never reaches this entry for it. A renderer
// imports the selector from the root door beside the rendering from this one.
export type {
  LocaleCatalogue,
  SchemaLocaleMatch,
  SchemaLocaleOptions,
  SchemaLocaleRefusal,
  SchemaLocaleResolution,
} from './select-locale.js';

/**
 * Message rendering for the compiled ICU MF1 subset, section 6 of the model spec. This module
 * is the runtime's `./messages` entry: the format-only renderer and the cardinal selector a
 * message needs — and nothing that loads the compiler's category lists. `formatCatalogueMessage`
 * selects its entry through `resolveSchemaLocale`, whose public door is the root entry: selection
 * reads the artifact and no CLDR data, so it must not be reachable only through this heavier one.
 *
 * The compiler parses the authored text once with `@messageformat/parser` and emits a
 * data-only AST; this module folds that AST. Plural categories come from `./plural.js`: the
 * vendored CLDR registry is the contract and the only source, so no host locale database is
 * read and a message renders the same text on every target.
 */

/** A value a message argument may interpolate: a canonical scalar. */
export type MessageParam = string | number | boolean;

/** A parameter by name, from the message's own arguments only. */
function paramOf(
  params: Readonly<Record<string, MessageParam>>,
  name: string,
): MessageParam | undefined {
  // A catalogued message is data, so `params[name]` must not walk a prototype: an argument
  // called `constructor` would otherwise resolve to a function and be rendered as text.
  return Object.hasOwn(params, name) ? params[name] : undefined;
}

function decimalText(value: MessageParam, name: string): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `message argument \`${name}\` must be a finite number; \`Infinity\` and \`NaN\` cannot be rendered`,
      );
    }
    return String(value);
  }
  if (typeof value === 'string') return value;
  throw new AxiomError(
    'ENGINE_ERROR',
    `message argument \`${name}\` must be text or a decimal; a list, a record or any other value cannot be interpolated`,
  );
}

function textParam(value: MessageParam, name: string): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return decimalText(value, name);
}

function selectBranch(
  cases: Readonly<Record<string, readonly MessageNode[]>>,
  key: string,
): readonly MessageNode[] {
  const branch = Object.hasOwn(cases, key) ? cases[key] : cases['other'];
  if (branch === undefined) {
    // Rendering nothing would turn an invalid catalogue into a shorter safety message.
    throw new AxiomError('ENGINE_ERROR', `message branch ${JSON.stringify(key)} has no \`other\``);
  }
  return branch;
}

/**
 * The integer amount a count spelling names, when it names one exactly, as comparable text.
 *
 * A plural's `=n` keys are integers, so an exact branch can only match a count whose amount is
 * that integer. ICU compares amounts rather than spellings: the count `1.0` and the key `=1`
 * name one amount even though `1.0` is not canonical decimal text — while the *category* still
 * reads that visible fraction digit (`pl` puts `1.0` in `other`). Digit runs are compared as
 * text so an amount beyond 2^53 keeps every digit, which a numeric compare would round.
 */
function integerAmount(text: string): string | undefined {
  const match = /^(-?)([0-9]+)(?:\.([0-9]*))?$/.exec(text);
  if (match === null) return undefined;
  const [, sign, whole = '', fraction] = match;
  if (fraction !== undefined && /[1-9]/.test(fraction)) return undefined;
  const digits = whole.replace(/^0+(?=[0-9])/, '');
  // `-0` is the amount zero, so the sign belongs to the digits rather than beside them.
  return digits === '0' ? '0' : `${sign ?? ''}${digits}`;
}

/**
 * The `=n` branch whose amount equals `count`.
 *
 * The key is a spelling, so `=1` and a count of `1.0` name the same amount: compare amounts
 * rather than the text, or an exact branch silently falls through to a category.
 */
function exactBranch(
  cases: Readonly<Record<string, readonly MessageNode[]>>,
  count: string,
): readonly MessageNode[] | undefined {
  const direct = Object.hasOwn(cases, `=${count}`) ? cases[`=${count}`] : undefined;
  if (direct !== undefined) return direct;
  // A count that names no integer cannot equal an integer key, and a canonical spelling of one
  // it can has already been found above; every remaining match needs the amount compared.
  const amount = integerAmount(count);
  if (amount === undefined) return undefined;
  for (const [key, branch] of Object.entries(cases)) {
    if (!key.startsWith('=')) continue;
    if (integerAmount(key.slice(1)) === amount) return branch;
  }
  return undefined;
}

/**
 * A message count spelling: the canonical grammar with one difference — the fraction may end in
 * zeros.
 *
 * ICU selects a plural branch from the count's visible fraction digits (`pl` puts `1` in `one`
 * and `1.0` in `other`), so a count is not canonical decimal text and the canonical constructor
 * must not judge it. Nothing else is optional: no leading zeros, no exponent, no bare point, and
 * a sign only on a non-zero amount.
 */
const MESSAGE_COUNT_PATTERN: RegExp = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

/**
 * Admits a message count, or refuses its spelling.
 *
 * This is the one admission every plural path passes through, before the exact branch and
 * whether or not an offset applies: `01` must not reach `exactBranch`, whose amount comparison
 * would otherwise take `=1`, and `abc` must not be rendered as a keyword count. The width bound
 * is the arithmetic budget `expr/decimal.ts` exports, so a count and an operand cannot disagree
 * about how wide a value the engine carries.
 */
function assertMessageCount(count: string, name: string): void {
  if (!MESSAGE_COUNT_PATTERN.test(count) || /^-0(?:\.0+)?$/.test(count)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `not a decimal message count: ${count}`,
      name,
      'not a decimal message count',
    );
  }
  const unsigned = count.startsWith('-') ? count.slice(1) : count;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned.length : point;
  const fraction = point === -1 ? 0 : unsigned.length - point - 1;
  if (whole <= MAX_DECIMAL_EXPONENT && fraction <= MAX_DECIMAL_EXPONENT) return;
  throw new AxiomError(
    'ENGINE_ERROR',
    `message count exceeds ${String(MAX_DECIMAL_EXPONENT)} digits before or after the point`,
    name,
  );
}

/**
 * `count - offset`, in a spelling that keeps the visible fraction digits canonical text drops.
 *
 * `#` renders the count minus the offset and the plural rule selects on it, so `1.0` with
 * `offset:1` must select on and render `0.0` — not canonicalise to `0`, and not throw because
 * `0.0` has a trailing-zero fraction. The subtraction is exact integer arithmetic over the
 * count's own scale, so a count beyond 2^53 keeps every digit. A negative result keeps the
 * fraction width too: `0.5` with `offset:1` is `-0.5`, never a rounded `-1` or a bare `-0`.
 *
 * The count has already been admitted by `assertMessageCount`; this function only subtracts, so
 * admission and subtraction answer from one grammar.
 */
function offsetCountText(count: string, offset: number, name: string): string {
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `plural offset is not a non-negative integer: ${String(offset)}`,
      name,
    );
  }
  const negative = count.startsWith('-');
  const unsigned = negative ? count.slice(1) : count;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned : unsigned.slice(0, point);
  const fraction = point === -1 ? '' : unsigned.slice(point + 1);
  const scale = fraction.length;
  const units = BigInt(`${whole}${fraction}`);
  const adjusted = (negative ? -units : units) - BigInt(offset) * 10n ** BigInt(scale);
  const magnitude = (adjusted < 0n ? -adjusted : adjusted).toString().padStart(scale + 1, '0');
  const wholeText = magnitude.slice(0, magnitude.length - scale);
  const fractionText = magnitude.slice(magnitude.length - scale);
  const text = scale === 0 ? wholeText : `${wholeText}.${fractionText}`;
  return adjusted < 0n ? `-${text}` : text;
}

/**
 * Refusal for a placeholder whose argument was not supplied.
 *
 * Subclasses `AxiomError` so `detail` keeps the actionable placeholder name while host fallbacks
 * can branch on the structured `reason` discriminator rather than matching prose.
 */
class MissingMessageArgumentError extends AxiomError {
  readonly reason = 'missing_message_argument' as const;
  readonly argumentName: string;

  constructor(name: string) {
    super(
      'ENGINE_ERROR',
      `the message uses \`{${name}}\`, but no argument named \`${name}\` was supplied; pass it in the message params`,
    );
    this.argumentName = name;
  }
}

/** The refusal for an absent message argument, keeping the placeholder name in `detail`. */
function missingArgument(name: string): AxiomError {
  return new MissingMessageArgumentError(name);
}

function renderNodes(
  nodes: readonly MessageNode[],
  locale: string,
  params: Readonly<Record<string, MessageParam>>,
  pound: string | undefined,
): string {
  let text = '';
  for (const node of nodes) {
    switch (node.kind) {
      case 'content':
        text += node.value;
        break;
      case 'argument': {
        const value = paramOf(params, node.name);
        if (value === undefined) throw missingArgument(node.name);
        text += textParam(value, node.name);
        break;
      }
      case 'pound':
        if (pound === undefined) {
          throw new AxiomError('ENGINE_ERROR', 'message uses # outside a plural branch');
        }
        text += pound;
        break;
      case 'select': {
        const value = paramOf(params, node.name);
        if (value === undefined) throw missingArgument(node.name);
        text += renderNodes(
          selectBranch(node.cases, textParam(value, node.name)),
          locale,
          params,
          pound,
        );
        break;
      }
      case 'plural': {
        const value = paramOf(params, node.name);
        if (value === undefined) throw missingArgument(node.name);
        const count = decimalText(value, node.name);
        // One admission, before the exact branch and whether or not an offset applies: the
        // exact comparison would otherwise read `01` as the amount one, and a count is not
        // canonical decimal text (`1.0` is a valid count).
        assertMessageCount(count, node.name);
        // ICU MF1: an explicit `=n` key matches the original count, before the offset. Deciding
        // it first is what lets `1.0` take the `=1` branch: the adjusted spelling `0.0` is a
        // visible-fraction count, not canonical decimal text, and must never be validated as
        // such. The keyword branch is then chosen by the plural category of the count minus the
        // offset, which is also what `#` renders.
        const exact = exactBranch(node.cases, count);
        const adjusted = node.offset === 0 ? count : offsetCountText(count, node.offset, node.name);
        const branch =
          exact ?? node.cases[cardinalCategory(locale, adjusted)] ?? node.cases['other'];
        if (branch === undefined) {
          throw new AxiomError(
            'ENGINE_ERROR',
            `message plural ${JSON.stringify(node.name)} has no \`other\` branch`,
          );
        }
        text += renderNodes(branch, locale, params, adjusted);
        break;
      }
      default:
        assertNever(node);
    }
  }
  return text;
}

/**
 * The locale a message renders in.
 *
 * A message carries the catalogue key it was compiled for, so a renderer that forwards an
 * entry needs to pass nothing; an AST a host assembled itself carries none and has to be given
 * one. Both at once is a contradiction rather than a preference: the two locales select
 * different plural branches (`pt` puts 0 in `one`, `pt-PT` in `other`), so choosing the
 * caller's would render one locale's text with another's grammar and say nothing about it.
 */
function localeOf(message: CompiledMessage, locale: string | undefined): string {
  const carried = message.locale;
  if (carried === undefined) {
    if (locale === undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        'formatMessage needs a locale: the message carries none, and a host must name the catalogue key it was compiled for',
      );
    }
    return locale;
  }
  if (locale !== undefined && locale !== carried) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `formatMessage was given locale \`${locale}\` for a message compiled for \`${carried}\`; render the entry's own catalogue key, or compile the text for the locale you mean`,
    );
  }
  return carried;
}

/**
 * Renders a compiled message. Parameters are canonical values; a value Axiom cannot format
 * without `Intl` (a money object, a date) is refused, because the host owns display formatting
 * and the engine must not invent one.
 *
 * The locale is the **resolved catalogue key**, never the host's requested tag: `pt` text
 * ruled by `pt-PT` takes the wrong plural branch, and no entry exists under the request. A
 * message compiled from a catalogue states that key, so passing nothing is the route that
 * cannot get it wrong; a locale passed beside a different carried one is refused rather than
 * silently preferred. A host with a preference to resolve calls `formatCatalogueMessage`.
 */
export function formatMessage(
  message: CompiledMessage,
  locale?: string,
  params: Readonly<Record<string, MessageParam>> = {},
): string {
  return renderNodes(message.nodes, localeOf(message, locale), params, undefined);
}

/**
 * Renders the catalogue entry for `key` that `requested` selects.
 *
 * This is the call a renderer should make: it resolves the request to a declared catalogue
 * key and renders that entry with that key, so the text and the plural rules always belong to
 * the same locale. `pt-PT` against a catalogue carrying `pt` renders the `pt` entry under `pt`
 * rules; the requested tag itself is never handed to the formatter.
 *
 * An artifact the compiler produced always answers: every named key resolves, and every
 * declared locale has an entry. A key, locale or entry that is absent is a compiler bug rather
 * than data, so it is refused instead of rendering nothing.
 */
export function formatCatalogueMessage(
  schema: LocaleCatalogue,
  key: string,
  requested: string | undefined,
  params: Readonly<Record<string, MessageParam>> = {},
): string {
  const entry = catalogueEntry(schema, key);
  if (entry === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `message key ${JSON.stringify(key)} is not in the catalogue; a compiled document resolves every message key it names`,
    );
  }

  const resolution = resolveSchemaLocale(schema, requested);
  if (!resolution.ok) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `no catalogue locale answers ${
        requested === undefined ? 'the document default' : JSON.stringify(requested)
      }: ${resolution.reason}`,
    );
  }

  const message = Object.hasOwn(entry, resolution.locale) ? entry[resolution.locale] : undefined;
  if (message === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `message ${JSON.stringify(key)} has no \`${resolution.locale}\` entry, and the resolution selected it; a compiled catalogue states every declared locale`,
    );
  }
  if (typeof message === 'string') {
    throw new AxiomError(
      'ENGINE_ERROR',
      `message ${JSON.stringify(key)} entry \`${resolution.locale}\` is authored source text, not a compiled message; a runtime never parses message text`,
    );
  }
  return formatMessage(message, resolution.locale, params);
}
