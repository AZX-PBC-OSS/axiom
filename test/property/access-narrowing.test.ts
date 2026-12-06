import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { compileDataset, compileExpr } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  describeFormState,
  evaluate,
  evaluateForm,
  isRecord,
  projectSubmission,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  AccessOverlay,
  CompiledField,
  CompiledSchema,
  EvaluationInput,
  ExpressionDeclarations,
  FieldAccess,
} from '@azx-pbc/axiom-runtime';
import { propertyOptions } from '../support/property.js';

/**
 * Access is a narrowing, never a widening.
 *
 * For any overlay, a projection never yields a value the full projection does not, and a value
 * the access answer withheld is not spelled by any diagnostic, message parameter, report entry or
 * lookup key. The canaries are unique per leaf, so a surface that emits one fails by name; the
 * full projection is the positive control that each canary was a readable value to begin with.
 */

const CANARIES = {
  a: 'CANARY-access-a-1c7e',
  b: 'CANARY-access-b-9a42',
  inner: 'CANARY-access-inner-5d18',
  secret: 'CANARY-access-secret-7f30',
  key0: 'CANARY-access-key0-2b64',
  cell0: 'CANARY-access-cell0-8e91',
  key1: 'CANARY-access-key1-4c05',
  cell1: 'CANARY-access-cell1-6d73',
} as const;

const VALUES = {
  f_a: CANARIES.a,
  f_b: CANARIES.b,
  f_rec: { f_inner: CANARIES.inner, f_secret: CANARIES.secret },
  f_rows: [
    { f_key: CANARIES.key0, f_cell: CANARIES.cell0 },
    { f_key: CANARIES.key1, f_cell: CANARIES.cell1 },
  ],
};

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_a', primitive: 'string', control: 'text' },
  { fieldId: 'f_b', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_rec',
    primitive: 'record',
    fields: [
      { fieldId: 'f_inner', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    ],
  },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_cell', primitive: 'string', control: 'text' },
    ],
  },
];

/**
 * One record rule that names every scalar in its expression and its message arguments, and one
 * item rule whose argument is the row's key, so a withheld value has the report's two channels
 * to escape through.
 */
const SCHEMA: CompiledSchema = {
  schemaId: 'property_access_narrowing',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: [
    {
      ruleId: 'r_narrowing',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'narrowing.message',
      expr: {
        kind: 'and',
        args: [
          {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_a' },
              { kind: 'path', path: 'f_b' },
            ],
          },
          {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_rec.f_inner' },
              { kind: 'path', path: 'f_rec.f_secret' },
            ],
          },
        ],
      },
      params: {
        a: { kind: 'path', path: 'f_a' },
        b: { kind: 'path', path: 'f_b' },
        inner: { kind: 'path', path: 'f_rec.f_inner' },
        secret: { kind: 'path', path: 'f_rec.f_secret' },
      },
    },
    {
      ruleId: 'r_row_key',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_key',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'row.message',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: '$it.f_key' },
          { kind: 'literal', domain: 'string', value: 'absent' },
        ],
      },
      params: { key: { kind: 'path', path: '$it.f_key' } },
    },
  ],
  messages: {
    'narrowing.message': {
      en: { source: 'narrowing', nodes: [{ kind: 'content', value: 'narrowing' }], locale: 'en' },
    },
    'row.message': {
      en: { source: 'row', nodes: [{ kind: 'content', value: 'row' }], locale: 'en' },
    },
  },
};

const FULL_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

const TARGETS = [
  'f_a',
  'f_b',
  'f_rec',
  'f_inner',
  'f_secret',
  'f_rows',
  'f_key',
  'f_cell',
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
  .dictionary(fc.constantFrom(...TARGETS), fc.constantFrom(...ACCESS_STATES), { maxKeys: 5 })
  .map((entries) => ({
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: Object.entries(entries).map(([match, access]) => ({
      kind: 'exact' as const,
      match,
      access,
    })),
  }));

/** Whether every value in `narrowed` also appears at the same path in `full`. */
function isNarrowingOf(narrowed: unknown, full: unknown): boolean {
  if (Array.isArray(narrowed)) {
    if (!Array.isArray(full) || narrowed.length > full.length) return false;
    return narrowed.every((value, index) => isNarrowingOf(value, full[index]));
  }
  if (isRecord(narrowed)) {
    if (!isRecord(full)) return false;
    return Object.entries(narrowed).every(
      ([key, value]) => Object.hasOwn(full, key) && isNarrowingOf(value, full[key]),
    );
  }
  return narrowed === full;
}

function projectionOf(input: EvaluationInput): Readonly<Record<string, unknown>> {
  const snapshot = evaluateForm(SCHEMA, input, {});
  return projectSubmission(SCHEMA, input, {
    report: snapshot.report,
    access: snapshot.access.snapshotAccess(),
  });
}

const REDACTED = fc
  .uniqueArray(fc.constantFrom(...TARGETS), { maxLength: 4 })
  .map((fieldIds) => fieldIds.map((fieldId) => ({ fieldId })));

describe('an access projection is a narrowing', () => {
  it('never yields a value the full projection does not, and never spells a withheld value', () => {
    fc.assert(
      fc.property(overlayArbitrary, (overlay) => {
        const fullInput: EvaluationInput = { values: VALUES, overlay: FULL_OVERLAY };
        const narrowedInput: EvaluationInput = { values: VALUES, overlay };

        const full = projectionOf(fullInput);
        const narrowed = projectionOf(narrowedInput);
        expect(isNarrowingOf(narrowed, full)).toBe(true);

        const fullText = canonicalizeRestricted(full);
        const narrowedText = canonicalizeRestricted(narrowed);
        const withheld = Object.values(CANARIES).filter(
          (canary) => fullText.includes(canary) && !narrowedText.includes(canary),
        );

        const snapshot = evaluateForm(SCHEMA, narrowedInput, {});
        const surfaces = [
          canonicalizeRestricted(snapshot.report),
          canonicalizeRestricted(snapshot.report.diagnostics),
          canonicalizeRestricted(snapshot.report.lookups),
          canonicalizeRestricted(snapshot.report.rules),
          canonicalizeRestricted(describeFormState(SCHEMA, narrowedInput, {})),
        ];
        for (const canary of withheld) {
          for (const surface of surfaces) expect(surface).not.toContain(canary);
        }
      }),
      propertyOptions(),
    );
  });

  it('withholds a redacted value without spelling it anywhere', () => {
    fc.assert(
      fc.property(REDACTED, (redacted) => {
        const full = projectionOf({ values: VALUES, overlay: FULL_OVERLAY });
        const narrowed = projectionOf({ values: VALUES, redacted });
        expect(isNarrowingOf(narrowed, full)).toBe(true);

        const fullText = canonicalizeRestricted(full);
        const narrowedText = canonicalizeRestricted(narrowed);
        const withheld = Object.values(CANARIES).filter(
          (canary) => fullText.includes(canary) && !narrowedText.includes(canary),
        );
        const snapshot = evaluateForm(SCHEMA, { values: VALUES, redacted }, {});
        for (const canary of withheld) {
          expect(canonicalizeRestricted(snapshot.report)).not.toContain(canary);
        }
      }),
      propertyOptions(),
    );
  });

  it('never records a withheld value as a lookup key', () => {
    // The set membership value becomes `lookups[].key`, the report's one structured channel for a
    // query value. A withheld reading must leave the query undecided and record no key at all.
    const codeDocument = {
      tableId: 't_codes',
      tableVersion: 1,
      binding: 'behavior' as const,
      kind: 'set' as const,
      values: ['alpha', 'beta'],
    };
    const compiled = compileDataset({ format: 'json', text: JSON.stringify(codeDocument) });
    if (!compiled.ok) throw new Error('the set fixture did not compile');
    const declarations: ExpressionDeclarations = {
      fields: [
        { fieldId: 'f_secret', primitive: 'string' },
        { fieldId: 'f_known', primitive: 'boolean' },
      ],
      datasets: [compiled.dataset.declaration],
    };
    const parsed = compileExpr('in_set(t_codes, f_secret)', declarations);
    if (!parsed.ok) throw new Error('the set expression did not compile');

    const schema: CompiledSchema = {
      schemaId: 'property_lookup_withheld',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
        { fieldId: 'f_known', primitive: 'boolean', control: 'checkbox' },
      ],
      rules: [
        {
          ruleId: 'r_member',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_known',
          evaluateOn: 'client',
          messageKey: 'member.message',
          expr: parsed.expression.expr,
        },
      ],
      messages: {
        'member.message': {
          en: { source: 'member', nodes: [{ kind: 'content', value: 'member' }], locale: 'en' },
        },
      },
    };

    const canary = CANARIES.secret;
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
    };
    const report = evaluate(
      schema,
      { values: { f_secret: canary, f_known: true }, overlay },
      { lookup: new MemoryLookupStore([codeDocument]), recordDate: '2026-01-01' },
    );
    expect(report.lookups).toEqual([]);
    const text = canonicalizeRestricted(report);
    expect(text).not.toContain(canary);
    // The membership question is undecided rather than answered from the withheld value.
    expect(report.rules.find((result) => result.ruleId === 'r_member')?.status).toBe('UNKNOWN');
  });
});
