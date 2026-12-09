import type { MessageParam } from '@azx-pbc/axiom-runtime/messages';
import { assertNever, AxiomError, isRecord } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import type { ValueDisplay } from '../render/value-text.js';
import type { SessionPresentation } from '../session-source.js';

/**
 * What a message argument means, so a value the wire cannot format by itself is still shown.
 *
 * A message AST carries argument names and nothing else, so a `"2026-01-31"` and a `"café"` are
 * one `string`. The host says which is which — and only the host can, because rendering a date,
 * an instant, a money amount or a percentage for display is the host's job and never the
 * runtime's (`[MODEL-6.1.3]`).
 */
export type MessageValueKind =
  | 'text'
  | 'integer'
  | 'decimal'
  | 'boolean'
  | 'null'
  | 'array'
  | 'record'
  | 'money'
  | 'date'
  | 'instant'
  | 'timeslot'
  | 'percentage';

/** One argument with the meaning the wire shape alone cannot state. */
export interface DeclaredMessageValue {
  readonly value: WireValue;
  readonly descriptor: MessageValueKind;
}

/**
 * One message argument: a canonical wire value, or a value with the meaning it carries.
 *
 * A bare wire value is read by its shape, so a plain string, a number and a boolean render as
 * they are and a money or `timeslot` record is structured. A wrapped value states what a date,
 * an instant or a percentage is, which shape alone cannot answer.
 */
export type MessageArgument = WireValue | DeclaredMessageValue;

/**
 * The host's display formatter, `formatValue(name, value, descriptor)`.
 *
 * It receives every argument and answers the text a message interpolates, or `undefined` when
 * this host does not format that kind. A structured value — money, a date, an instant, a
 * `timeslot`, a percentage — that no formatter answers falls back to the message key, because
 * rendering the wire spelling as though it were display text is a wrong answer, not a
 * fallback.
 */
export type FormatValue = (
  name: string,
  value: WireValue,
  descriptor: MessageValueKind,
) => MessageParam | undefined;

/** Options one message formatting call may carry beside its parameters. */
export interface MessageFormatOptions {
  /**
   * Present as `true` when at least one declared parameter was omitted because its expression read
   * a `write_only` or otherwise withheld binding (`RULES-1.1.8`, `ACCESS-1.3.4`).
   */
  readonly paramsWithheld?: true | undefined;
}

/** Facts handed to a missing-argument fallback handler when a placeholder has no value. */
export interface MissingMessageArgumentDetails {
  readonly key: string;
  readonly argumentName: string;
  readonly locale: string;
  readonly paramsWithheld: boolean;
}

/**
 * Host fallback for a declared message whose placeholder had no argument supplied.
 *
 * Returning a `string` renders that text; returning `undefined` declines to the next handler
 * (provider handler, then the raw message `key`).
 */
export type MissingMessageArgumentHandler = (
  details: MissingMessageArgumentDetails,
) => string | undefined;

/**
 * Alias of `FormatValue` for hosts composing message value formatting with `formatValueFromDisplay`.
 */
export type FormatMessageValue = FormatValue;

/** A formatter bound to one artifact and one requested locale. */
export type MessageFormatter = (
  key: string,
  params?: Readonly<Record<string, MessageArgument>>,
  options?: MessageFormatOptions,
) => string;

/** Resolves one compiled message key for the locale being rendered. */
export type RenderTranslate = (
  key: string,
  params?: Readonly<Record<string, WireValue>>,
  options?: MessageFormatOptions,
) => string;

/**
 * Translates one compiled message key while respecting withheld parameters.
 *
 * Forwards `{ paramsWithheld: true }` only when `paramsWithheld` is `true` and omits trailing
 * `undefined` arguments cleanly. Host `SessionProps.onMissingArgument` handlers run first inside
 * `translate`; static messages that do not reference the omitted parameter pass through untouched;
 * and if `translate` still returned the raw `key` while `paramsWithheld` is `true`, the
 * non-disclosing `withheldMessage()` sentence replaces it so callers never print an internal key.
 */
export function translateMessage(
  translate: RenderTranslate,
  key: string,
  params: Readonly<Record<string, WireValue>> | undefined,
  paramsWithheld: true | undefined,
  withheldMessage: () => string,
): string {
  const rendered =
    paramsWithheld === true
      ? translate(key, params, { paramsWithheld: true })
      : params === undefined
        ? translate(key)
        : translate(key, params);
  return paramsWithheld === true && rendered === key ? withheldMessage() : rendered;
}

/**
 * Adapts a host `ValueDisplay` port into a message `FormatMessageValue` formatter.
 *
 * Only structured value kinds (`money`, `date`, `instant`, `timeslot`, `array`) and generic
 * `record` values (`primitive: undefined`) are delegated to `display`. Plain scalars (`text`,
 * `integer`, `decimal`, `boolean`, `null`) and `percentage` return `undefined` so canonical scalar
 * values continue to feed ICU `plural` and `select` selectors unchanged.
 */
export function formatValueFromDisplay(display: ValueDisplay): FormatMessageValue {
  return (_name, value, descriptor) => {
    if (value === null) return undefined;
    switch (descriptor) {
      case 'money':
        return display(value, 'money');
      case 'date':
        return display(value, 'date');
      case 'instant':
        return display(value, 'instant');
      case 'timeslot':
        return display(value, 'timeslot');
      case 'array':
        return display(value, 'array');
      case 'record':
        return display(value, undefined);
      case 'text':
      case 'integer':
      case 'decimal':
      case 'boolean':
      case 'null':
      case 'percentage':
        return undefined;
      default:
        return assertNever(descriptor);
    }
  };
}

/** Composes two missing-argument handlers with `primary` taking precedence over `fallback`. */
export function composeMissingArgumentHandlers(
  primary: MissingMessageArgumentHandler | undefined,
  fallback: MissingMessageArgumentHandler | undefined,
): MissingMessageArgumentHandler | undefined {
  if (primary === undefined) return fallback;
  if (fallback === undefined) return primary;
  return (details) => primary(details) ?? fallback(details);
}

/** The kinds the host must format: their wire spelling is not display text. */
const STRUCTURED: ReadonlySet<MessageValueKind> = new Set([
  'money',
  'date',
  'instant',
  'timeslot',
  'percentage',
]);

const KINDS: ReadonlySet<string> = new Set<MessageValueKind>([
  'text',
  'integer',
  'decimal',
  'boolean',
  'null',
  'array',
  'record',
  'money',
  'date',
  'instant',
  'timeslot',
  'percentage',
]);

/**
 * The formatter one session and one requested locale answer with.
 *
 * `locale` is a request, not a promise: the source resolves it to a catalogue key it declares and
 * renders that entry under that key's own plural rules, so `pt-PT` against a `pt` catalogue
 * renders `pt` text with `pt` rules and the requested tag is never handed to a formatter.
 * Passing no locale renders the document's default.
 */
export function messageFormatter(
  presentation: SessionPresentation,
  locale: string | undefined,
  formatValue?: FormatValue,
  onMissingArgument?: MissingMessageArgumentHandler,
): MessageFormatter {
  return (key, params = {}, options) => {
    const formatted: Record<string, MessageParam> = {};
    let fallback = false;
    for (const [name, argument] of Object.entries(params)) {
      // The runtime reads a param only when the selected message branch uses it. A lazy getter
      // keeps an unused structured value from forcing the key fallback or calling the host's
      // formatter. `0` is a valid plural/select placeholder; an unavailable answer discards the
      // rendered text below, so that placeholder never reaches the caller.
      let answered = false;
      let resolved: MessageParam = '0';
      Object.defineProperty(formatted, name, {
        enumerable: true,
        get: (): MessageParam => {
          if (answered) return resolved;
          answered = true;
          const declared = isDeclaredArgument(argument);
          const value: WireValue = declared ? argument.value : argument;
          const descriptor = declared ? argument.descriptor : shapeKind(value);
          const answer = formatValue?.(name, value, descriptor);
          if (answer !== undefined) {
            resolved = answer;
            return resolved;
          }
          const canonical = STRUCTURED.has(descriptor) ? undefined : canonicalParam(value);
          if (canonical === undefined) {
            fallback = true;
            return resolved;
          }
          resolved = canonical;
          return resolved;
        },
      });
    }
    let text: string;
    try {
      text = presentation.formatMessage(key, locale, formatted);
    } catch (error) {
      // Only a declared message missing an argument falls back: a rule's params name record fields,
      // and an undecided computed value or withheld binding is absent from them. Every other
      // failure (undeclared key, invalid locale tag, missing locale entry, malformed plural or
      // select AST, missing `other` branch, malformed count, or runtime argument failure) is a
      // caller or artifact defect and must surface rather than degrade silently into raw message
      // keys.
      const argumentName = missingArgumentName(error);
      if (presentation.declaresMessage(key) && argumentName !== undefined) {
        const handled = onMissingArgument?.({
          key,
          argumentName,
          locale: resolvedLocaleOf(presentation, locale),
          paramsWithheld: options?.paramsWithheld === true,
        });
        return handled ?? key;
      }
      throw error;
    }
    return fallback ? key : text;
  };
}

/** The resolved catalogue locale for `locale`, matching `useDirection`'s resolution order. */
function resolvedLocaleOf(presentation: SessionPresentation, locale: string | undefined): string {
  const requested = locale ?? presentation.defaultLocale ?? presentation.locales?.[0];
  const resolution = presentation.resolveLocale(requested);
  return resolution.ok ? resolution.locale : (requested ?? '');
}

/** The missing placeholder name when `error` is the runtime's structured missing-argument refusal. */
function missingArgumentName(error: unknown): string | undefined {
  if (!(error instanceof AxiomError) || error.code !== 'ENGINE_ERROR') return undefined;
  const reason: unknown = Object.getOwnPropertyDescriptor(error, 'reason')?.value;
  if (reason !== 'missing_message_argument') return undefined;
  const argumentName: unknown = Object.getOwnPropertyDescriptor(error, 'argumentName')?.value;
  return typeof argumentName === 'string' ? argumentName : '';
}

/**
 * The formatter for keys the *host* supplies rather than the draft.
 *
 * An option loader answers at runtime with a `labelKey` the artifact never declared, and a server
 * that names one key the catalogue lacks must not crash the render. Such a key renders as
 * itself, exactly as a structured value with no host formatter does; the session's own message
 * path (`messageFormatter`, behind `useMessage`) stays strict, because a key the compiler
 * declared and the catalogue lacks is a bug in the artifact, not in host data.
 */
export function hostMessageFormatter(
  presentation: SessionPresentation,
  locale: string | undefined,
  formatValue?: FormatValue,
  onMissingArgument?: MissingMessageArgumentHandler,
): MessageFormatter {
  const format = messageFormatter(presentation, locale, formatValue, onMissingArgument);
  return (key, params, options) =>
    presentation.declaresMessage(key) ? format(key, params, options) : key;
}

/** Whether the host wrapped an argument with the meaning its wire shape cannot state. */
function isDeclaredArgument(argument: MessageArgument): argument is DeclaredMessageValue {
  const raw: unknown = argument;
  if (!isRecord(raw)) return false;
  const descriptor = raw['descriptor'];
  return typeof descriptor === 'string' && KINDS.has(descriptor) && Object.hasOwn(raw, 'value');
}

/** The meaning a bare wire value carries by its shape. */
function shapeKind(value: WireValue): MessageValueKind {
  if (value === null) return 'null';
  if (typeof value === 'string') return 'text';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'integer';
  if (Array.isArray(value)) return 'array';
  if (isMoney(value)) return 'money';
  if (isTimeslot(value)) return 'timeslot';
  return 'record';
}

function isMoney(value: WireValue): boolean {
  const raw: unknown = value;
  return (
    isRecord(raw) &&
    typeof raw['minor'] === 'string' &&
    typeof raw['currency'] === 'string' &&
    typeof raw['scale'] === 'number'
  );
}

function isTimeslot(value: WireValue): boolean {
  const raw: unknown = value;
  return (
    isRecord(raw) &&
    typeof raw['slotId'] === 'string' &&
    typeof raw['start'] === 'string' &&
    typeof raw['end'] === 'string'
  );
}

/** The text a canonical scalar interpolates, or `undefined` for a value with no plain spelling. */
function canonicalParam(value: WireValue): MessageParam | undefined {
  if (value === null) return '';
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  return undefined;
}
