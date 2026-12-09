import { canonicalLocale, isLocaleTag } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  CURRENCY_CODE_PATTERN,
  IDENTIFIER_PATTERN,
  ITEM_PRIMITIVES as RUNTIME_ITEM_PRIMITIVES,
  UNIT_CODE_PATTERN,
  isItemPrimitive,
  isRecord,
  isWireValue,
  parsePlainDate,
  toAccessOverlay,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  Control,
  DurationUnit,
  FieldRef,
  ItemPrimitive,
  Primitive,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type {
  AuthoringAnnotations,
  AuthoringItem,
  AuthoringRowKey,
  AuthoringTestCase,
} from '../../schema/document.js';
import { isCanonicalLocale } from '../../schema/document.js';
import { OPTION_ARRAY_ITEMS, fieldsControls } from '../../schema/palette.js';
import type { RuleExpression } from '../../visual/vocabulary.js';
import { parseVisual } from '../../visual/parse.js';
import { authoringRefusal } from '../refusals.js';
import type { AuthoringRefusal, AuthoringRefusalCode } from '../refusals.js';
import type { AuthoringRuleKind, LayoutPath } from './shapes.js';

/**
 * The shared narrowing every command family reads through.
 *
 * A command parse accumulates rather than threading a `Result` through every member read: a
 * command has a handful of members, exactly one reason is reported (the first, in the order the
 * contract lists them), and every reader below is a two-line branch instead of a combinator.
 */

/** One command's parse in progress: the first refusal met, if any. */
export interface ParseDraft {
  refusal: AuthoringRefusal | undefined;
}

export function draft(): ParseDraft {
  return { refusal: undefined };
}

export function fail(
  draftIn: ParseDraft,
  path: string,
  detail: string,
  code: AuthoringRefusalCode = 'MALFORMED_COMMAND',
): undefined {
  if (draftIn.refusal === undefined) {
    draftIn.refusal = authoringRefusal(code, path, detail);
  }
  return undefined;
}

export function describe(value: unknown): string {
  if (value === undefined) return 'nothing';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'a list';
  return `a ${typeof value}`;
}

function recordAt(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

export function readRecord(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
  what: string,
): Record<string, unknown> | undefined {
  const record = recordAt(value);
  if (record === undefined) {
    return fail(draftIn, path, `${what} is an object; received ${describe(value)}`);
  }
  return record;
}

/**
 * Whether `record` declares `key` as an own property whose value is defined.
 *
 * Under `exactOptionalPropertyTypes`, callers may pass optional command members explicitly as
 * `undefined`; treating an own `undefined` as absent lets every reader strip it into a clean
 * normalized command spec before it can reach a document or history step.
 */
export function hasDefinedOwn(record: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.hasOwn(record, key) && record[key] !== undefined;
}

/** Refuses the first member the contract does not list, so an unknown member cannot ride along. */
export function onlyMembers(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  path: string,
): void {
  for (const member of Object.keys(record)) {
    if (allowed.includes(member)) continue;
    fail(
      draftIn,
      path,
      `\`${member}\` is not a member this command states; the members are ${allowed.join(', ')}`,
    );
    return;
  }
}

export function readText(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): string | undefined {
  const value = record[key];
  if (typeof value !== 'string') {
    return fail(draftIn, `${path}.${key}`, `\`${key}\` must be text; received ${describe(value)}`);
  }
  return value;
}

/**
 * The closed metaschema's `messageKey` pattern: a dotted lower-case identifier.
 *
 * A catalogue key is an identity a declaration names, so a key the metaschema refuses is not one
 * a command may store: the candidate gate would refuse the whole document after the store had
 * already committed the edit. The parse refuses it at the member instead, with the spelling the
 * contract admits.
 */
const MESSAGE_KEY_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/u;

/** One message key, as the metaschema states it. */
export function readMessageKeyValue(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): string | undefined {
  if (typeof value !== 'string') {
    return fail(draftIn, path, `a message key is text; received ${describe(value)}`);
  }
  if (MESSAGE_KEY_PATTERN.test(value)) return value;
  return fail(
    draftIn,
    path,
    `a message key is a dotted lower-case identifier, as \`field.f_note.required\`; received ${describe(value)}`,
  );
}

/** One keyed message key member. */
export function readMessageKey(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): string | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  const value = record[key];
  if (typeof value !== 'string') {
    return fail(
      draftIn,
      `${path}.${key}`,
      `\`${key}\` is a message key; received ${describe(value)}`,
    );
  }
  if (MESSAGE_KEY_PATTERN.test(value)) return value;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` is a dotted lower-case identifier, as \`field.f_note.required\`; received ${describe(value)}`,
  );
}

export function readOptionalText(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): string | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  return readText(draftIn, record, key, path);
}

/**
 * A rule's author-facing `note`: plain text of 1 to 500 characters after trimming.
 *
 * A note documents why a rule exists, so an empty or whitespace-only one is refused at the
 * member rather than stored as an empty explanation. The bound is counted in code points, the
 * way the model counts string length, and the reader states the repair with the value's length.
 */
export function readRuleNote(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): string | undefined {
  if (typeof value !== 'string') {
    return fail(
      draftIn,
      path,
      `\`note\` must be text; it is author-facing documentation a respondent never sees; received ${describe(value)}`,
    );
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return fail(
      draftIn,
      path,
      '`note` is blank after trimming, so it documents nothing; write the reason the rule exists in 1 to 500 characters, or omit `note`',
    );
  }
  const length = Array.from(trimmed).length;
  if (length > 500) {
    return fail(
      draftIn,
      path,
      `\`note\` is ${String(length)} characters after trimming; a note is 1 to 500 characters, so shorten it to the reason the rule exists`,
    );
  }
  return value;
}

export function readIdentifier(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): string | undefined {
  const value = readText(draftIn, record, key, path);
  if (value === undefined) return undefined;
  if (IDENTIFIER_PATTERN.test(value)) return value;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` is \`${value}\`; write a lower-case identifier: a letter first, then up to 63 lower-case letters, digits or underscores`,
  );
}

export function readOptionalIdentifier(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): string | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  return readIdentifier(draftIn, record, key, path);
}

export function readOptionalLiteral(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): string | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  return readLiteral(draftIn, record, key, path);
}

/**
 * The locale a text is written in, narrowed to a canonical tag.
 *
 * A catalogue key is compared as an exact string against `locales`, so `PT-br` and `pt-BR` are two
 * different keys and one of them can never be selected. The refusal names the canonical form when
 * the value is a tag at all, and the tag's shape when it is not — the same two repairs
 * `createEmptySchema` states.
 */
export function readLocale(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): string | undefined {
  return narrowLocale(draftIn, record[key], `${path}.${key}`);
}

/** One locale tag, narrowed to the canonical spelling the catalogue is keyed by. */
export function narrowLocale(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): string | undefined {
  if (typeof value !== 'string') {
    return fail(
      draftIn,
      path,
      `a locale tag is text; received ${describe(value)}`,
      'INVALID_LOCALE',
    );
  }
  if (isCanonicalLocale(value)) return value;
  const canonical = isLocaleTag(value) ? canonicalLocale(value) : undefined;
  return fail(
    draftIn,
    path,
    canonical === undefined
      ? `\`${value}\` is not a locale tag; write a locale tag such as \`en\`, \`pt-BR\` or \`es-419\``
      : `\`${value}\` is not the canonical form; write \`${canonical}\``,
    'INVALID_LOCALE',
  );
}

export function readLiteral(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): string | undefined {
  const value = readText(draftIn, record, key, path);
  if (value === undefined) return undefined;
  if (value.trim() !== '') return value;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` is the text a reader sees, so it is not empty`,
  );
}

/**
 * One expression slot written as source text, as a declaration member or a suggestion states it.
 *
 * The text is stored as it was written: a half-typed expression remains draft source for the
 * compiler to judge, so this refuses only what no expression could ever mean — an empty slot.
 */
export function readExpressionSource(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
  member: string,
): string | undefined {
  if (typeof value !== 'string') {
    return fail(
      draftIn,
      path,
      `\`${member}\` is an Expr v1 expression written as source text; received ${describe(value)}`,
    );
  }
  if (value.trim() === '') {
    return fail(draftIn, path, `\`${member}\` is an Expr v1 expression, so it is not empty`);
  }
  return value;
}

export function isCanonicalInteger(value: unknown): value is number {
  return typeof value === 'number' && isWireValue(value);
}

export function readInteger(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): number | undefined {
  const value = record[key];
  if (isCanonicalInteger(value)) return value;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` is a whole number; received ${describe(value)}`,
  );
}

export function readOptionalInteger(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): number | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  return readInteger(draftIn, record, key, path);
}

/**
 * A value bound: a canonical JSON number, or the text a `date`/`instant` bound states.
 *
 * The member's domain is the field's, which the compiler decides; the command's job is only to
 * keep a number and a date string from being confused, so it accepts the two shapes the
 * metaschema's `oneOf` admits and lets `SCHEMA_INVALID` name a bound the field cannot hold.
 */
export function readBound(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): number | string | undefined {
  const value = record[key];
  if (isCanonicalInteger(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') return value;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` is a whole number or a canonical date/instant text; received ${describe(value)}`,
  );
}

export function readBoolean(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): boolean | undefined {
  const value = record[key];
  if (typeof value === 'boolean') return value;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` is \`true\` or \`false\`; received ${describe(value)}`,
  );
}

/**
 * The one unit a `duration` declaration may name, `MODEL-2.1.24`.
 *
 * The unit is optional on the declaration — an absent one means `minutes` — but a stated one is
 * one of the three the metaschema enumerates, because v1 defines no conversion and the unit is
 * part of the value rather than a display choice.
 */
export function readOptionalDurationUnit(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): DurationUnit | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  const value = readText(draftIn, record, key, path);
  if (value === undefined) return undefined;
  if (value === 'minutes' || value === 'hours' || value === 'seconds') return value;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` is \`${value}\`; a duration unit is \`minutes\`, \`hours\` or \`seconds\``,
  );
}

/**
 * A `quantity` declaration's unit domain, `MODEL-2.1.21`.
 *
 * A unit code is identifier-like and a domain is a set: the list names at least one unit, each
 * entry is a lower-case unit code, and no code appears twice. An absent member is `undefined`
 * here; whether the declaration requires one is the metaschema's `then.required`, which the
 * candidate gate reports for a quantity field that states none.
 */
export function readUnitList(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
  what: string,
): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return fail(draftIn, path, `${what} states at least one unit code`);
  }
  const narrowed: string[] = [];
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string' || !UNIT_CODE_PATTERN.test(entry)) {
      return fail(
        draftIn,
        `${path}[${String(index)}]`,
        `${what} holds lower-case unit codes such as \`sqm\`, \`each\` or \`m3\`; received ${describe(entry)}`,
      );
    }
    if (narrowed.includes(entry)) {
      return fail(draftIn, `${path}[${String(index)}]`, `${what} names \`${entry}\` twice`);
    }
    narrowed.push(entry);
  }
  return narrowed;
}

/** A non-empty list of non-empty text, for the media types an `accept` list states. */
export function readTextList(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
  what: string,
): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return fail(draftIn, path, `${what} states at least one entry`);
  }
  const narrowed: string[] = [];
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string' || entry === '') {
      return fail(
        draftIn,
        `${path}[${String(index)}]`,
        `${what} holds non-empty text; received ${describe(entry)}`,
      );
    }
    narrowed.push(entry);
  }
  return narrowed;
}

/** A positive whole-number member, as a byte bound states it, `MODEL-2.1.20`. */
export function readPositiveInteger(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): number | undefined {
  const value = readInteger(draftIn, record, key, path);
  if (value === undefined) return undefined;
  if (value > 0) return value;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` counts at least one; received ${String(value)}`,
  );
}

/**
 * The `control` a field of this shape may state, narrowed to the matrix's own vocabulary.
 *
 * The pairing is `CONTROLS_BY_PRIMITIVE`'s answer, not a second table: a control the matrix does
 * not pair with this primitive is refused here, because a hint a renderer ignores is worse than
 * no hint at all.
 */
export function readControl(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  primitive: Primitive,
  items: ItemPrimitive | undefined,
  path: string,
): Control | undefined {
  const value = readOptionalText(draftIn, record, 'control', path);
  if (value === undefined) return undefined;
  const admitted = fieldsControls(primitive, items);
  const matched = admitted.find((control) => control === value);
  if (matched !== undefined) return matched;
  return fail(
    draftIn,
    `${path}.control`,
    admitted.length === 0
      ? `a \`${primitive}\` field admits no control`
      : `\`${value}\` is not a \`${primitive}\` control; the matrix pairs ${admitted.join(', ')}`,
  );
}

export function readChoice<T extends string>(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
  choices: readonly T[],
): T | undefined {
  const value = readText(draftIn, record, key, path);
  if (value === undefined) return undefined;
  const matched = choices.find((choice) => choice === value);
  if (matched !== undefined) return matched;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` is \`${value}\`; the vocabulary is ${choices.join(', ')}`,
  );
}

export function readOptionalChoice<T extends string>(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
  choices: readonly T[],
): T | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  return readChoice(draftIn, record, key, path, choices);
}

/**
 * A member an edit leaves alone (`undefined`), clears (`null`) or sets.
 *
 * The reader is passed rather than the key's vocabulary because each member has its own reader:
 * a control is the matrix's choice, a message key is text, and the annotations are a block. The
 * three-state member is what makes one command express a change, a clearing and no opinion.
 */
export function readEditable<T>(
  record: Readonly<Record<string, unknown>>,
  key: string,
  read: () => T | undefined,
): T | null | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  if (record[key] === null) return null;
  return read();
}

export function readPath(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): LayoutPath | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  const value = record[key];
  if (!Array.isArray(value)) {
    return fail(draftIn, `${path}.${key}`, `\`${key}\` is a list of child indexes`);
  }
  const steps: number[] = [];
  for (const step of value) {
    if (typeof step !== 'number' || !Number.isSafeInteger(step) || step < 0) {
      return fail(
        draftIn,
        `${path}.${key}`,
        `\`${key}\` holds non-negative whole child indexes; received ${describe(step)}`,
      );
    }
    steps.push(step);
  }
  return steps;
}

/** A path that names one node inside `layout`; the root is the list, not a node. */
export function readNodePath(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): LayoutPath | undefined {
  const read = readPath(draftIn, record, key, path);
  if (read === undefined) {
    if (draftIn.refusal === undefined) {
      fail(
        draftIn,
        `${path}.${key}`,
        `\`${key}\` is a list of child indexes naming one layout node`,
      );
    }
    return undefined;
  }
  if (read.length === 0) {
    return fail(
      draftIn,
      `${path}.${key}`,
      `\`${key}\` names a node inside \`layout\`; pass at least one index, as \`[0]\` for the first node`,
    );
  }
  return read;
}

export function readAnnotations(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  path: string,
): AuthoringAnnotations | undefined {
  if (!hasDefinedOwn(record, 'annotations')) return undefined;
  const value = record['annotations'];
  const annotations = readRecord(draftIn, value, `${path}.annotations`, '`annotations`');
  if (annotations === undefined) return undefined;
  const narrowed: [string, boolean | string][] = [];
  for (const [name, member] of Object.entries(annotations)) {
    if (typeof member !== 'boolean' && typeof member !== 'string') {
      return fail(
        draftIn,
        `${path}.annotations.${name}`,
        `annotation \`${name}\` is a boolean or a code; received ${describe(member)}`,
      );
    }
    narrowed.push([name, member]);
  }
  // Define own properties rather than assigning them: `__proto__` must reach the closed validator.
  return Object.fromEntries(narrowed);
}

export function readRowKey(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  path: string,
): AuthoringRowKey | undefined {
  if (!hasDefinedOwn(record, 'rowKey')) return undefined;
  const value = record['rowKey'];
  const rowKey = readRecord(draftIn, value, `${path}.rowKey`, '`rowKey`');
  if (rowKey === undefined) return undefined;
  onlyMembers(draftIn, rowKey, ['mode', 'fieldId'], `${path}.rowKey`);
  const mode = readChoice(draftIn, rowKey, 'mode', `${path}.rowKey`, [
    'natural',
    'assigned',
  ] as const);
  const fieldId = readOptionalText(draftIn, rowKey, 'fieldId', `${path}.rowKey`);
  if (mode === 'natural' && fieldId === undefined) {
    fail(
      draftIn,
      `${path}.rowKey`,
      'a `natural` row key names the member that identifies a row in `fieldId`',
    );
    return undefined;
  }
  if (mode === 'assigned' && fieldId !== undefined) {
    fail(
      draftIn,
      `${path}.rowKey`,
      'an `assigned` row key is minted by the host, so it declares no `fieldId`',
    );
    return undefined;
  }
  if (mode === undefined) return undefined;
  return fieldId === undefined ? { mode } : { mode, fieldId };
}

/** One option code, as every option-bearing command states it. */
export function readOptionCode(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): string | number | undefined {
  if (typeof value === 'string' && value !== '') return value;
  if (isCanonicalInteger(value)) return value;
  return fail(
    draftIn,
    path,
    `an option \`code\` is non-empty text or a whole number; received ${describe(value)}`,
  );
}

/**
 * One rule expression, as the editor holds it.
 *
 * The visual arm is narrowed by the vocabulary's own reader, so a value that is not one of its
 * forms is refused at the bound the reader names rather than reaching the document. The source arm
 * is text and stays text: an unfinished expression is a draft state the store accepts.
 */
export function readRuleExpression(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): RuleExpression | undefined {
  const expression = readRecord(draftIn, value, path, 'an expression');
  if (expression === undefined) return undefined;
  const mode = readText(draftIn, expression, 'mode', path);
  if (mode === undefined) return undefined;
  if (mode === 'advanced') {
    onlyMembers(draftIn, expression, ['mode', 'source'], path);
    const source = readLiteral(draftIn, expression, 'source', path);
    return source === undefined ? undefined : { mode, source };
  }
  if (mode !== 'visual') {
    return fail(draftIn, `${path}.mode`, '`mode` is `visual` or `advanced`');
  }
  onlyMembers(draftIn, expression, ['mode', 'visual'], path);
  const parsed = parseVisual(expression['visual'], `${path}.visual`);
  if (!parsed.ok) return fail(draftIn, parsed.path, parsed.detail);
  return { mode, visual: parsed.visual };
}

/** One optional rule expression: absent leaves the member alone rather than refusing it. */
export function readOptionalRuleExpression(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): RuleExpression | undefined {
  if (!hasDefinedOwn(record, key)) return undefined;
  return readRuleExpression(draftIn, record[key], `${path}.${key}`);
}

/** The `params` block of a rule, gate item, screen reason or option availability. */
export function readParams(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  path: string,
): Readonly<Record<string, string>> | undefined {
  if (!hasDefinedOwn(record, 'params')) return undefined;
  const value = record['params'];
  const params = readRecord(draftIn, value, `${path}.params`, '`params`');
  if (params === undefined) return undefined;
  const narrowed: [string, string][] = [];
  for (const [name, source] of Object.entries(params)) {
    if (typeof source !== 'string' || source.trim() === '') {
      return fail(
        draftIn,
        `${path}.params.${name}`,
        `parameter \`${name}\` is an expression; received ${describe(source)}`,
      );
    }
    narrowed.push([name, source]);
  }
  return Object.fromEntries(narrowed);
}

/** One canonical wire value. */
export function readWireValue(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): WireValue | undefined {
  if (isWireValue(value)) return value;
  return fail(
    draftIn,
    path,
    'a value is a canonical wire value: a string, a whole number, a boolean, `null`, money, a timeslot, a list or a record of those',
  );
}

/** A map keyed by an identifier, holding canonical wire values. */
export function readWireRecord(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
  what: string,
): Readonly<Record<string, WireValue>> | undefined {
  const record = readRecord(draftIn, value, path, what);
  if (record === undefined) return undefined;
  const narrowed: [string, WireValue][] = [];
  for (const [key, member] of Object.entries(record)) {
    const read = readWireValue(draftIn, member, `${path}.${key}`);
    if (read === undefined) return undefined;
    narrowed.push([key, read]);
  }
  return Object.fromEntries(narrowed);
}

/**
 * One row key: a non-empty string or a safe whole number.
 *
 * A key is the record's own data, so its spelling is the record's: a text key is kept exactly as it
 * was written, and `1` and `"1"` stay two rows. The reserved spelling `current` is a string like any
 * other here; the engine resolves it as the row an item-scoped rule judged, which is the one place a
 * suggestion's row address is read.
 */
export function readRowKeyValue(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): string | number | undefined {
  if (typeof value === 'string' && value !== '') return value;
  if (isCanonicalInteger(value)) return value;
  return fail(draftIn, path, '`rowKey` is a non-empty string or a safe whole number');
}

/** One field reference, `schema.v1.json` `fieldRef`. */
function readFieldRef(draftIn: ParseDraft, value: unknown, path: string): FieldRef | undefined {
  const record = readRecord(draftIn, value, path, 'a field reference');
  if (record === undefined) return undefined;
  onlyMembers(draftIn, record, ['fieldId', 'rowKey'], path);
  const fieldId = readIdentifier(draftIn, record, 'fieldId', path);
  const key = hasDefinedOwn(record, 'rowKey')
    ? readRowKeyValue(draftIn, record['rowKey'], `${path}.rowKey`)
    : undefined;
  if (fieldId === undefined || draftIn.refusal !== undefined) return undefined;
  return key === undefined ? { fieldId } : { fieldId, rowKey: key };
}

/** A list of field references, or `undefined` when the value is not one. */
export function readFieldRefs(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
  what: string,
): readonly FieldRef[] | undefined {
  if (!Array.isArray(value)) {
    return fail(draftIn, path, `${what} is a list of field references`);
  }
  const narrowed: FieldRef[] = [];
  for (const [index, entry] of value.entries()) {
    const read = readFieldRef(draftIn, entry, `${path}[${String(index)}]`);
    if (read === undefined) return undefined;
    narrowed.push(read);
  }
  return narrowed;
}

/**
 * The access overlay a case evaluates under, read by the runtime's own overlay parser.
 *
 * The authored slot keeps an omitted `defaultAccess` omitted: the runtime resolves that omission
 * as the fail-closed `read_only`, and stating it here would rewrite a stored case on a
 * load-and-save that changed nothing.
 */
export function readAccessOverlay(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): AuthoringTestCase['accessOverlay'] | undefined {
  try {
    const overlay: AccessOverlay = toAccessOverlay(value, path);
    const stated = isRecord(value) && hasDefinedOwn(value, 'defaultAccess');
    return {
      accessVersion: overlay.accessVersion,
      ...(stated ? { defaultAccess: overlay.defaultAccess } : {}),
      ...(overlay.allowMaskedRead === undefined
        ? {}
        : { allowMaskedRead: overlay.allowMaskedRead }),
      rules: overlay.rules,
    };
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return fail(draftIn, cause.path === '' ? path : cause.path, cause.message);
  }
}

/** A civil date text, read by the runtime's own calendar check. */
export function readPlainDate(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): string | undefined {
  if (typeof value !== 'string') {
    return fail(draftIn, path, `\`recordDate\` is a civil date; received ${describe(value)}`);
  }
  try {
    parsePlainDate(value, path);
    return value;
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return fail(draftIn, path, cause.message);
  }
}

/** A list of non-empty capability names. */
export function readCapabilities(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): readonly string[] | undefined {
  if (!Array.isArray(value)) {
    return fail(draftIn, path, '`capabilities` is a list of capability names');
  }
  const narrowed: string[] = [];
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string' || entry === '') {
      return fail(
        draftIn,
        `${path}[${String(index)}]`,
        `a capability is a non-empty name; received ${describe(entry)}`,
      );
    }
    narrowed.push(entry);
  }
  return narrowed;
}

/** One `diagnosticCode`: the upper-case problem grammar a screen reason states. */
export function readDiagnosticCode(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): string | undefined {
  const value = readText(draftIn, record, key, path);
  if (value === undefined) return undefined;
  if (/^[A-Z][A-Z0-9_]{2,63}$/u.test(value)) return value;
  return fail(
    draftIn,
    `${path}.${key}`,
    `\`${key}\` is \`${value}\`; write an upper-case problem code, as \`AMOUNT_REVIEW\``,
  );
}

/** One list of identifiers, duplicate-free, for `covers` and `fieldIds`. */
export function readIdentifierList(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
  what: string,
): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return fail(draftIn, path, `${what} states at least one identifier`);
  }
  const narrowed: string[] = [];
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string' || !IDENTIFIER_PATTERN.test(entry)) {
      return fail(
        draftIn,
        `${path}[${String(index)}]`,
        `${what} holds lower-case identifiers; received ${describe(entry)}`,
      );
    }
    if (narrowed.includes(entry)) {
      return fail(draftIn, `${path}[${String(index)}]`, `${what} names \`${entry}\` twice`);
    }
    narrowed.push(entry);
  }
  return narrowed;
}

/** One `itemDeclaration`: a scalar or attachment array's element domain. */
/**
 * The four members that narrow a declaration's value domain, read from a record.
 *
 * A `money`, `quantity` or `duration` declaration states its currency, its scale, its unit domain
 * or its unit; every other primitive states none of them, and the metaschema says so through an
 * `if`/`then` per primitive. Field items and context roots spell the domain the same way, so they
 * read it through this one function and cannot disagree about which member belongs to which
 * primitive.
 */
export function readDeclarationDomain(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  path: string,
  primitive: string | undefined,
):
  | {
      readonly currency?: string;
      readonly scale?: number;
      readonly units?: readonly string[];
      readonly unit?: 'minutes' | 'hours' | 'seconds';
    }
  | undefined {
  const currency = readOptionalText(draftIn, record, 'currency', path);
  const scale = readOptionalInteger(draftIn, record, 'scale', path);
  const units = hasDefinedOwn(record, 'units')
    ? readIdentifierList(draftIn, record['units'], `${path}.units`, '`units`')
    : undefined;
  const unitText = readOptionalText(draftIn, record, 'unit', path);
  const unit =
    unitText === undefined
      ? undefined
      : unitText === 'minutes' || unitText === 'hours' || unitText === 'seconds'
        ? unitText
        : fail(draftIn, `${path}.unit`, 'a duration unit is `minutes`, `hours` or `seconds`');
  if (primitive === undefined) return undefined;
  if (primitive !== 'money' && currency !== undefined) {
    fail(draftIn, `${path}.currency`, 'only a `money` declaration states a currency');
  }
  // A quantity states a scale too: money carries its own scale in the value, a quantity's is the
  // declaration's (`MODEL-2.1.21`). Every other primitive holds a value whose digits are fixed.
  if (primitive !== 'money' && primitive !== 'quantity' && scale !== undefined) {
    fail(draftIn, `${path}.scale`, 'only a `money` or `quantity` declaration states a scale');
  }
  if (primitive !== 'quantity' && units !== undefined) {
    fail(draftIn, `${path}.units`, 'only a `quantity` declaration states its unit domain');
  }
  if (primitive !== 'duration' && unit !== undefined) {
    fail(draftIn, `${path}.unit`, 'only a `duration` declaration states a unit');
  }
  if (primitive === 'money') {
    if (currency === undefined) {
      fail(draftIn, `${path}.currency`, 'a `money` declaration states its ISO 4217 currency');
    } else if (!CURRENCY_CODE_PATTERN.test(currency)) {
      fail(
        draftIn,
        `${path}.currency`,
        `\`currency\` is \`${currency}\`; write three upper-case letters, as \`USD\``,
      );
    }
    if (scale === undefined) {
      fail(
        draftIn,
        `${path}.scale`,
        'a `money` declaration states its `scale`, the minor-unit digits',
      );
    }
  }
  if (draftIn.refusal !== undefined) return undefined;
  return {
    ...(currency === undefined ? {} : { currency }),
    ...(scale === undefined ? {} : { scale }),
    ...(units === undefined || units.length === 0 ? {} : { units }),
    ...(unit === undefined ? {} : { unit }),
  };
}

/** One `itemDeclaration`: the element domain of a scalar or attachment array. */
export function readItemDeclaration(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): AuthoringItem | undefined {
  const record = readRecord(draftIn, value, path, 'an item declaration');
  if (record === undefined) return undefined;
  onlyMembers(draftIn, record, ['primitive', 'currency', 'scale', 'units', 'unit'], path);
  const primitive = readChoice(draftIn, record, 'primitive', path, ITEM_PRIMITIVES);
  const domain = readDeclarationDomain(draftIn, record, path, primitive);
  if (primitive === undefined || domain === undefined) return undefined;
  return { primitive, ...domain };
}

/** The rule kinds the metaschema's `rule.kind` enumerates, as this module reads them. */
export const RULE_KINDS: readonly AuthoringRuleKind[] = [
  'validate',
  'visible',
  'required',
  'enabled',
  'compute',
  'defaultCompute',
  'gate',
  'screen',
];

export const RULE_SCOPES: readonly ('field' | 'record' | 'array' | 'item')[] = [
  'field',
  'record',
  'array',
  'item',
];

/** The primitives whose values an option domain can name, `schema.v1.json` `field` `allOf`. */
const OPTION_PRIMITIVES: ReadonlySet<string> = new Set([
  'string',
  'integer',
  'boolean',
  'duration',
]);

/** Whether a field of this shape may declare an option domain at all. */
export function admitsOptions(primitive: string | undefined, items: string | undefined): boolean {
  if (primitive === undefined) return false;
  if (OPTION_PRIMITIVES.has(primitive)) return true;
  return (
    primitive === 'array' &&
    items !== undefined &&
    isItemPrimitive(items) &&
    OPTION_ARRAY_ITEMS.has(items)
  );
}

export const RULE_SEVERITIES: readonly ('block' | 'warn' | 'info')[] = ['block', 'warn', 'info'];
export const EVALUATE_ON: readonly ('client' | 'server')[] = ['client', 'server'];
export const ON_HIDE_POLICIES: readonly ('preserve' | 'exclude')[] = ['preserve', 'exclude'];
export const GATE_POLICIES: readonly ('defer' | 'warn' | 'block')[] = ['defer', 'warn', 'block'];

/** The item primitives a scalar or attachment array states, from the runtime registry. */
export const ITEM_PRIMITIVES: readonly ItemPrimitive[] = RUNTIME_ITEM_PRIMITIVES;

/**
 * The deepest a container member tree may nest.
 *
 * A record inside a record is legal in the format, and a builder authors a handful of levels at
 * most. The bound is stated because the parse is recursive: without it a stored draft nested
 * thousands deep overflows the stack instead of being refused, and a refusal is the whole
 * contract of this door.
 */
export const MAX_MEMBER_NESTING: number = 16;
