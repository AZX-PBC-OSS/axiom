import fc from 'fast-check';
import { compile } from '@azx-pbc/axiom-compiler';
import { AxiomError, JsonIngestError } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The shared fixtures the robustness properties attack.
 *
 * One small, legal document is compiled once and reused by the boundary and determinism
 * properties, so a failure names the input rather than the compiler. The generators are the
 * adversarial half of the wire profile: values a host can hand over after `JSON.parse`, a
 * `structuredClone` or a `postMessage`, which TypeScript's types never saw. None of them is a
 * shape the profile admits, so every door must answer them with its own refusal rather than a
 * host exception.
 */

/**
 * A legal document whose three declarations cover the scalar and list arms the evaluator reads.
 *
 * The rules are deliberately independent: one reads `f_count`, one reads `f_note`, and neither
 * reads `f_amounts`, so an unread value can be added and the decisions must not move.
 */
const VALID_DOCUMENT = {
  schemaId: 'robustness_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_amounts',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_value', primitive: 'integer', control: 'integer' }],
    },
  ],
  rules: [
    {
      ruleId: 'r_count',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_count',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.validation',
      expr: 'f_count >= 0',
    },
    {
      ruleId: 'r_note',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'm.validation',
      expr: "f_note != 'bad'",
    },
  ],
  messages: { 'm.validation': { en: 'validation' } },
} as const;

/** The document as the compiler's JSON front door reads it. */
export const VALID_DOCUMENT_TEXT = JSON.stringify(VALID_DOCUMENT);

/** A record that decides both rules, for determinism and unread-value properties. */
export const VALID_VALUES = {
  f_count: 3,
  f_note: 'ok',
  f_amounts: [{ f_value: 1 }, { f_value: 2 }, { f_value: 3 }],
} as const;

let artifact: CompiledSchema | undefined;

/** The one compiled form of {@link VALID_DOCUMENT}; a compile failure fails the suite loudly. */
export function validArtifact(): CompiledSchema {
  if (artifact !== undefined) return artifact;
  const result = compile(VALID_DOCUMENT_TEXT);
  if (!result.ok) {
    throw new Error(
      `the robustness fixture did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  artifact = result.schema;
  return artifact;
}

/** A value with the property `ok` a door's result carries. */
export interface TaggedResult {
  readonly ok: boolean;
}

/**
 * Whether a value is a tagged result, narrowed without a cast.
 *
 * `in` narrows the object arm and `Reflect.get` reads the member without asserting a shape the
 * value has not been shown to have.
 */
export function isTaggedResult(value: unknown): value is TaggedResult {
  if (typeof value !== 'object' || value === null) return false;
  if (!('ok' in value)) return false;
  return typeof Reflect.get(value, 'ok') === 'boolean';
}

/** Whether a thrown value is one of the language's typed refusals rather than a host fault. */
export function isTypedRefusal(error: unknown): boolean {
  return error instanceof AxiomError || error instanceof JsonIngestError;
}

/** How a thrown value reads in a property's failure message, without echoing a payload. */
export function describeThrown(value: unknown): string {
  if (typeof value === 'string') return `a thrown string ${JSON.stringify(value)}`;
  if (typeof value !== 'object' || value === null) return `a thrown ${typeof value}`;
  const name: unknown = Reflect.get(value, 'name');
  const message: unknown = Reflect.get(value, 'message');
  return `${typeof name === 'string' ? name : 'an object'}: ${
    typeof message === 'string' ? message : 'no message'
  }`;
}

/**
 * A value a host could hold after parsing, cloning or forwarding untrusted JSON.
 *
 * The generator states the failure classes the brief names: deep nesting, NaN/Infinity,
 * sparse arrays, the prototype member names, unpaired surrogates, functions, symbols, bigints
 * and a value that is a cycle. A door must answer every one with its own refusal or a report.
 */
export const hostileUnknown: fc.Arbitrary<unknown> = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 3, withCrossShrink: true },
    fc.constant(undefined),
    fc.constant(null),
    fc.boolean(),
    fc.integer(),
    fc.double(),
    fc.string({ maxLength: 24 }),
    fc.constant(Number.NaN),
    fc.constant(Number.POSITIVE_INFINITY),
    fc.constant(Number.NEGATIVE_INFINITY),
    fc.constant(Number.MAX_VALUE),
    fc.bigInt(),
    fc.func(fc.anything()),
    fc.constant(Symbol('hostile')),
    fc.array(tie('value'), { maxLength: 3 }),
    fc.dictionary(fc.string({ maxLength: 6 }), tie('value'), { maxKeys: 3 }),
    // An own `__proto__` member is data to `Object.fromEntries` and a prototype to assignment;
    // both trees are values a hostile body can carry.
    fc.constant(Object.fromEntries([['__proto__', { polluted: true }]])),
    fc.constant(Object.fromEntries([['constructor', { prototype: { polluted: true } }]])),
    fc.constant(sparseArray()),
    fc.constant(cyclicValue()),
    fc.constant(nestedObject(200)),
  ),
})).value;

/** A sparse array: two elements declared by length and one written. */
function sparseArray(): unknown[] {
  const sparse: unknown[] = [];
  sparse.length = 2;
  sparse[1] = 'x';
  return sparse;
}

/** A record whose member points back at the record, which no canonical form admits. */
function cyclicValue(): Record<string, unknown> {
  const cycle: Record<string, unknown> = {};
  cycle['self'] = cycle;
  return cycle;
}

/**
 * A value nested `depth` containers deep.
 *
 * Building one is iterative: only the consumer's recursive reader can overflow, which is what
 * the depth property proves the readers bound before they descend.
 */
export function nestedObject(depth: number): unknown {
  let value: unknown = 'leaf';
  for (let index = 0; index < depth; index += 1) value = { a: value };
  return value;
}

/** A list nested `depth` containers deep. */
export function nestedArray(depth: number): unknown {
  let value: unknown = 'leaf';
  for (let index = 0; index < depth; index += 1) value = [value];
  return value;
}

/** A JSON text nested `depth` objects deep, as an authoring file would spell it. */
export function nestedObjectText(depth: number): string {
  return `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`;
}

/** A JSON text nested `depth` lists deep. */
export function nestedArrayText(depth: number): string {
  return `${'['.repeat(depth)}${']'.repeat(depth)}`;
}

/** A YAML block mapping nested `depth` keys deep, with a scalar at the innermost leaf. */
export function nestedYamlText(depth: number): string {
  const lines = Array.from({ length: depth }, (_unused, index) => `${'  '.repeat(index)}a:`);
  return `${lines.join('\n')}\n${'  '.repeat(depth)}1`;
}

/** A YAML block sequence nested `depth` lists deep, with a scalar at the innermost item. */
export function nestedYamlSequenceText(depth: number): string {
  return `${'- '.repeat(depth)}1`;
}

/**
 * A YAML block mapping nested `depth` containers deep whose innermost mapping writes `k` twice.
 *
 * The duplicate is what makes the parser report a source offset, which the front door then
 * locates in the syntax tree; planting it at the innermost mapping is what proves the depth is
 * bounded before that lookup descends rather than after it has walked the whole chain.
 */
export function duplicateKeyYamlText(depth: number): string {
  const spine = Array.from({ length: depth - 1 }, (_unused, index) => `${'  '.repeat(index)}a:`);
  const indent = '  '.repeat(depth - 1);
  return `${[...spine, `${indent}k: 1`, `${indent}k: 2`].join('\n')}\n`;
}

/**
 * A YAML block sequence nested `sequenceDepth` lists deep whose innermost item is a mapping that
 * writes `k` twice, so the duplicate sits one container below the sequences.
 */
export function duplicateKeyInSequenceYamlText(sequenceDepth: number): string {
  const indent = '  '.repeat(sequenceDepth);
  return `${'- '.repeat(sequenceDepth)}k: 1\n${indent}k: 2\n`;
}

/**
 * Text a document reader could be handed: arbitrary strings, plus fragments that name the
 * reader's own refusal paths — duplicate members, lone-surrogate escapes, non-canonical
 * numbers, unmatched delimiters and the prototype names.
 */
export const hostileText: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 120 }),
  fc
    .array(
      fc.constantFrom(
        '{',
        '}',
        '[',
        ']',
        '"a":',
        '"a":1,"a":2',
        '__proto__',
        'constructor',
        '1',
        '0.5',
        '1e9',
        '-0',
        'null',
        'true',
        '(',
        ')',
        ':',
        ',',
        '\\ud800',
        '"\\ud800"',
        '\ud800',
        '\udfff',
        ' ',
      ),
      { maxLength: 30 },
    )
    .map((fragments) => fragments.join('')),
  // A duplicate member is valid JSON to a host parser and a refusal to this profile, so text
  // from the other generator would rarely reach it.
  fc.constant('{"a":1,"a":2}'),
  fc.constant('{"__proto__":{"polluted":true}}'),
);

/** A canonical decimal text, never `-0` and never a trailing fractional zero. */
function canonicalDecimalText(whole: number, fraction: number): string {
  const sign = whole < 0 ? '-' : '';
  const digits = String(fraction).padStart(6, '0').replace(/0+$/u, '');
  const magnitude = Math.abs(whole);
  if (digits === '') return `${sign}${String(magnitude)}`;
  return `${sign}${String(magnitude)}.${digits}`;
}

/** A generated canonical decimal, of the shape the wire contract admits. */
export const decimalText: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: -10_000, max: 10_000 }), fc.integer({ min: 0, max: 999_999 }))
  .map(([whole, fraction]) => canonicalDecimalText(whole, fraction));

/**
 * The numeric order of two canonical decimals, computed independently of the engine.
 *
 * Canonical decimal text has no exponent and no trailing fractional zero, so aligning the
 * fractional runs to the wider scale and comparing signed bigints is exact for every value
 * the generator can produce. Comparing the strings as text would order `"10"` before `"9"`,
 * which is the defect this oracle exists to catch.
 */
export function compareCanonicalDecimals(left: string, right: string): -1 | 0 | 1 {
  const scale = Math.max(fractionLength(left), fractionLength(right));
  const leftUnits = scaledUnits(left, scale);
  const rightUnits = scaledUnits(right, scale);
  if (leftUnits < rightUnits) return -1;
  if (leftUnits > rightUnits) return 1;
  return 0;
}

function fractionLength(text: string): number {
  const point = text.indexOf('.');
  return point === -1 ? 0 : text.length - point - 1;
}

function scaledUnits(text: string, scale: number): bigint {
  const negative = text.startsWith('-');
  const body = negative ? text.slice(1) : text;
  const point = body.indexOf('.');
  const whole = point === -1 ? body : body.slice(0, point);
  const fraction = point === -1 ? '' : body.slice(point + 1);
  const units = BigInt(`${whole}${fraction}`);
  const magnitude = units * 10n ** BigInt(scale - fraction.length);
  return negative ? -magnitude : magnitude;
}

/** A small integer list, the shape the aggregate oracle folds. */
export const integerList: fc.Arbitrary<readonly number[]> = fc.array(
  fc.integer({ min: -1_000, max: 1_000 }),
  { maxLength: 32 },
);
