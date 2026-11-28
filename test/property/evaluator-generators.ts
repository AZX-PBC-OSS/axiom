import fc from 'fast-check';
import { compile } from '@azx-pbc/axiom-compiler';
import type {
  AccessOverlay,
  CompiledSchema,
  EvaluationInput,
  FieldAccess,
} from '@azx-pbc/axiom-runtime';

/**
 * The generated artifacts and records the evaluator properties attack.
 *
 * The artifact is a real compile of a generated document, not a hand-assembled shape: a field
 * list in a generated order and a generated subset of the rule families, so a property that
 * holds here holds for an artifact the compiler would emit. The record generator fills every
 * declaration the artifact can name — absent, `null`, empty, single, many, nested — and the
 * input generator states the three access sources the runtime admits.
 *
 * The palette is deliberately closed. A generator that could emit an artifact the compiler
 * refuses would test the compiler's refusals, not the evaluator, and a generator that emitted a
 * value outside the wire profile would test the boundary reader, not the answer.
 */

/** The field declarations every generated artifact carries, in a generated order. */
const ARTIFACT_FIELDS: readonly Readonly<Record<string, unknown>>[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_int', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_dec', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_text', primitive: 'string', control: 'text' },
  { fieldId: 'f_money', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
  {
    fieldId: 'f_rec',
    primitive: 'record',
    fields: [
      { fieldId: 'f_member', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    ],
  },
];

/** Every message key the generated rules name, so the artifact is complete. */
const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'validate.int': { en: 'the integer must not be negative' },
  'validate.text': { en: 'the text must not be bad' },
  'validate.server': { en: 'the server has one more check' },
  'validate.qty': { en: 'each quantity must not be negative' },
  'validate.context': { en: 'the visit date must not be x' },
};

/** One rule family the generator may include; the set is ordered, the selection is not. */
const RULE_POOL: readonly Readonly<Record<string, unknown>>[] = [
  {
    ruleId: 'r_int_nonneg',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_int',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.int',
    expr: 'f_int >= 0',
  },
  {
    ruleId: 'r_text_valid',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_text',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.text',
    expr: "f_text != 'bad'",
  },
  {
    ruleId: 'r_server',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_int',
    severity: 'block',
    evaluateOn: 'server',
    messageKey: 'validate.server',
    expr: 'f_int < 100',
  },
  {
    ruleId: 'r_required',
    kind: 'required',
    scope: 'field',
    fieldId: 'f_text',
    evaluateOn: 'client',
    expr: 'f_flag',
  },
  {
    ruleId: 'r_visible',
    kind: 'visible',
    scope: 'field',
    fieldId: 'f_text',
    evaluateOn: 'client',
    expr: 'f_flag',
  },
  {
    ruleId: 'r_total',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_total',
    evaluateOn: 'client',
    expr: 'f_int + 1',
  },
  {
    ruleId: 'r_row_qty',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_qty',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.qty',
    expr: '$it.f_qty >= 0',
  },
  {
    ruleId: 'r_context',
    kind: 'validate',
    scope: 'record',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.context',
    expr: "context.visit_date != 'x'",
  },
] as const;

/** Compiles one generated document or fails the property with the compiler's own reason. */
function compileArtifact(document: Readonly<Record<string, unknown>>): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      `the generated artifact did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

/** Every subset of a small ordered list, including the empty one. */
function subsets<T>(items: readonly T[]): readonly (readonly T[])[] {
  const all: T[][] = [[]];
  for (const item of items) {
    for (const subset of [...all]) all.push([...subset, item]);
  }
  return all;
}

/**
 * The artifacts the generator samples: every rule subset over three field orders.
 *
 * Compiling on every property case made a soak run spend its budget in the compiler rather than
 * the evaluator. The catalogue is generated once from the same closed palette — every subset of
 * the rule families is present, and three field orders cover a declaration list that is not the
 * author's insertion order — so the sampler is cheap without shrinking the space.
 */
const ARTIFACT_CATALOG: readonly CompiledSchema[] = [
  ARTIFACT_FIELDS,
  [...ARTIFACT_FIELDS].reverse(),
  [...ARTIFACT_FIELDS.slice(4), ...ARTIFACT_FIELDS.slice(0, 4)],
].flatMap((fields) =>
  subsets(RULE_POOL).map((rules) =>
    compileArtifact({
      schemaId: 'property_evaluator',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules,
      messages: MESSAGES,
      context: {
        roots: [
          { path: 'visit_date', primitive: 'string' },
          { path: 'band', primitive: 'string' },
        ],
      },
    }),
  ),
);

/** A compiled artifact: field order and rule selection are both generated. */
export const artifactArbitrary: fc.Arbitrary<CompiledSchema> = fc.constantFrom(...ARTIFACT_CATALOG);

/** A canonical integer string, the form a money minor amount carries. */
function integerText(value: number): string {
  return value === 0 ? '0' : String(value);
}

/** A canonical decimal string: no leading zeros, no trailing fractional zeros, never `-0`. */
function decimalText(whole: number, fraction: number): string {
  const sign = whole < 0 ? '-' : '';
  const digits = String(fraction).padStart(6, '0').replace(/0+$/u, '');
  const magnitude = Math.abs(whole);
  if (digits === '') return `${sign}${String(magnitude)}`;
  return `${sign}${String(magnitude)}.${digits}`;
}

const ABSENT_OR = <T>(arbitrary: fc.Arbitrary<T>): fc.Arbitrary<T | undefined> =>
  fc.oneof(fc.constant(undefined), arbitrary);

const ROW = fc.record({
  f_key: fc.string({ maxLength: 8 }),
  f_qty: fc.integer({ min: -3, max: 9 }),
});

const RECORD = fc
  .record({
    f_member: ABSENT_OR(fc.string({ maxLength: 10 })),
    f_secret: ABSENT_OR(fc.string({ maxLength: 10 })),
  })
  .map(omitUndefined);

/** Removes members whose generator stated absence, so a record has no `undefined` value. */
function omitUndefined(record: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));
}

/** A record over the generated artifact's declarations, with every shape of absence. */
export const recordArbitrary: fc.Arbitrary<Readonly<Record<string, unknown>>> = fc
  .record({
    f_flag: ABSENT_OR(fc.boolean()),
    f_int: ABSENT_OR(fc.integer({ min: -5, max: 20 })),
    f_dec: ABSENT_OR(
      fc
        .tuple(fc.integer({ min: -50, max: 50 }), fc.integer({ min: 0, max: 999_999 }))
        .map(([whole, fraction]) => decimalText(whole, fraction)),
    ),
    f_text: ABSENT_OR(
      fc.oneof(
        fc.constant(''),
        fc.constant('bad'),
        fc.constant('ok'),
        fc.string({ maxLength: 12, unit: 'grapheme' }),
      ),
    ),
    f_money: ABSENT_OR(
      fc
        .integer({ min: -100_000, max: 100_000 })
        .map((minor) => ({ minor: integerText(minor), currency: 'AUD', scale: 2 })),
    ),
    f_total: ABSENT_OR(fc.integer({ min: -5, max: 20 })),
    f_rows: fc.oneof(fc.constant(null), fc.constant(undefined), fc.array(ROW, { maxLength: 4 })),
    f_rec: fc.oneof(fc.constant(null), fc.constant(undefined), RECORD),
  })
  .map(omitUndefined);

/** The declarations an overlay may name, including nested members. */
const OVERLAY_TARGETS = [
  'f_flag',
  'f_int',
  'f_dec',
  'f_text',
  'f_money',
  'f_total',
  'f_rows',
  'f_key',
  'f_qty',
  'f_rec',
  'f_member',
  'f_secret',
] as const;

const ACCESS_STATES: readonly FieldAccess[] = [
  'read_write',
  'read_only',
  'write_only',
  'masked',
  'hidden',
];

/** An overlay stating one access answer for a generated subset of declarations. */
const overlayArbitrary: fc.Arbitrary<AccessOverlay> = fc
  .dictionary(fc.constantFrom(...OVERLAY_TARGETS), fc.constantFrom(...ACCESS_STATES), {
    maxKeys: 5,
  })
  .map((entries) => ({
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: Object.entries(entries).map(([match, access]) => ({
      kind: 'exact' as const,
      match,
      access,
    })),
  }));

/** The references a caller may state as redacted. */
const redactedArbitrary = fc
  .uniqueArray(fc.constantFrom(...OVERLAY_TARGETS), {
    maxLength: 2,
  })
  .map((fieldIds) => fieldIds.map((fieldId) => ({ fieldId })));

/** One evaluation input: a record alone, under an overlay, or with host-withheld references. */
export const evaluationInputArbitrary: fc.Arbitrary<EvaluationInput> = fc.oneof(
  recordArbitrary.map((values) => ({ values })),
  fc.tuple(recordArbitrary, overlayArbitrary).map(([values, overlay]) => ({ values, overlay })),
  fc.tuple(recordArbitrary, redactedArbitrary).map(([values, redacted]) => ({ values, redacted })),
);
