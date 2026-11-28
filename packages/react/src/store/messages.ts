import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import type { MessageParam } from '@azx-pbc/axiom-runtime/messages';
import { AxiomError, isRecord } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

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

/** A formatter bound to one artifact and one requested locale. */
export type MessageFormatter = (
  key: string,
  params?: Readonly<Record<string, MessageArgument>>,
) => string;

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
 * The formatter one artifact and one requested locale answer with.
 *
 * `locale` is a request, not a promise: the runtime resolves it to a declared catalogue key
 * and renders that entry under that key's own plural rules, so `pt-PT` against a `pt`
 * catalogue renders `pt` text with `pt` rules and the requested tag is never handed to a
 * formatter. Passing no locale renders the document's default.
 */
export function messageFormatter(
  compiled: CompiledSchema,
  locale: string | undefined,
  formatValue?: FormatValue,
): MessageFormatter {
  return (key, params = {}) => {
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
      text = formatCatalogueMessage(compiled, key, locale, formatted);
    } catch (error) {
      // Only a declared message missing an argument falls back to the key: a rule's params name
      // record fields, and an undecided computed value is absent from them. Every other failure
      // (undeclared key, invalid locale tag, missing locale entry, malformed plural or select
      // AST, missing `other` branch, malformed count, or runtime argument failure) is a caller or
      // artifact defect and must surface rather than degrade silently into raw message keys.
      if (hasCatalogueMessage(compiled, key) && isMissingArgumentError(error)) {
        return key;
      }
      throw error;
    }
    return fallback ? key : text;
  };
}

/** Whether `error` is the runtime's structured refusal for an absent message argument. */
function isMissingArgumentError(error: unknown): boolean {
  if (!(error instanceof AxiomError) || error.code !== 'ENGINE_ERROR') return false;
  const reason: unknown = Object.getOwnPropertyDescriptor(error, 'reason')?.value;
  return reason === 'missing_message_argument';
}

/**
 * The formatter for keys the *host* supplies rather than the artifact.
 *
 * An option loader answers at runtime with a `labelKey` the artifact never declared, and a
 * server that names one key the catalogue lacks must not crash the render. Such a key renders
 * as itself, exactly as a structured value with no host formatter does; the artifact's own
 * message path (`messageFormatter`, behind `useMessage`) stays strict, because a key the
 * compiler declared and the catalogue lacks is a bug in the artifact, not in host data.
 */
export function hostMessageFormatter(
  compiled: CompiledSchema,
  locale: string | undefined,
  formatValue?: FormatValue,
): MessageFormatter {
  const format = messageFormatter(compiled, locale, formatValue);
  return (key, params) => (hasCatalogueMessage(compiled, key) ? format(key, params) : key);
}

/** Whether the artifact's catalogue declares one message key. */
function hasCatalogueMessage(compiled: CompiledSchema, key: string): boolean {
  return compiled.messages !== undefined && Object.hasOwn(compiled.messages, key);
}

/** Whether the host wrapped an argument with the meaning its wire shape cannot state. */
function isDeclaredArgument(argument: MessageArgument): argument is DeclaredMessageValue {
  if (!isRecord(argument)) return false;
  const descriptor = argument['descriptor'];
  return (
    typeof descriptor === 'string' && KINDS.has(descriptor) && Object.hasOwn(argument, 'value')
  );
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
  return (
    isRecord(value) &&
    typeof value['minor'] === 'string' &&
    typeof value['currency'] === 'string' &&
    typeof value['scale'] === 'number'
  );
}

function isTimeslot(value: WireValue): boolean {
  return (
    isRecord(value) &&
    typeof value['slotId'] === 'string' &&
    typeof value['start'] === 'string' &&
    typeof value['end'] === 'string'
  );
}

/** The text a canonical scalar interpolates, or `undefined` for a value with no plain spelling. */
function canonicalParam(value: WireValue): MessageParam | undefined {
  if (value === null) return '';
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  return undefined;
}
