import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  accessFor,
  AxiomError,
  createAccessWindow,
  evaluate,
  meetAccess,
  projectAccessEntries,
  resolveOverlay,
  ruleReadFor,
  toAccessOverlay,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledSchema,
  EvaluationInput,
  FieldAccess,
  FieldRef,
} from '@azx-pbc/axiom-runtime';

/**
 * The 4-level overlay algebra of `spec/semantics/access-v1.md` section 2: the 5×5 meet, the
 * specificity order, the fail-closed default and the rule-only `allowMaskedRead` lift.
 */

const STATES: readonly FieldAccess[] = [
  'read_write',
  'read_only',
  'write_only',
  'masked',
  'hidden',
];

/** `spec/semantics/access-v1.md` `[ACCESS-2.1.5]`, transcribed independently of the resolver. */
const SPEC_MEET: Readonly<Record<FieldAccess, readonly FieldAccess[]>> = {
  read_write: ['read_write', 'read_only', 'write_only', 'masked', 'hidden'],
  read_only: ['read_only', 'read_only', 'hidden', 'masked', 'hidden'],
  write_only: ['write_only', 'hidden', 'write_only', 'hidden', 'hidden'],
  masked: ['masked', 'masked', 'hidden', 'masked', 'hidden'],
  hidden: ['hidden', 'hidden', 'hidden', 'hidden', 'hidden'],
};

const NO_WRITES: ReadonlySet<string> = new Set();

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_plain', primitive: 'string' },
  { fieldId: 'f_sectioned', primitive: 'string', annotations: { sectionId: 's_intake' } },
  {
    fieldId: 'f_sectioned_record',
    primitive: 'record',
    annotations: { sectionId: 's_intake' },
    fields: [{ fieldId: 'f_section_member', primitive: 'string' }],
  },
  {
    fieldId: 'f_record',
    primitive: 'record',
    fields: [{ fieldId: 'f_child', primitive: 'string' }],
  },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string' },
      { fieldId: 'f_cell', primitive: 'string' },
    ],
  },
];

function overlay(
  rules: AccessOverlay['rules'],
  options: Partial<Pick<AccessOverlay, 'defaultAccess' | 'allowMaskedRead' | 'accessVersion'>> = {},
): AccessOverlay {
  return {
    accessVersion: options.accessVersion ?? 1,
    defaultAccess: options.defaultAccess ?? 'read_only',
    ...(options.allowMaskedRead === undefined ? {} : { allowMaskedRead: options.allowMaskedRead }),
    rules,
  };
}

function accessOf(
  overlayValue: AccessOverlay,
  ref: FieldRef,
  sessionWrites: ReadonlySet<string> = NO_WRITES,
): FieldAccess {
  return accessFor(resolveOverlay(FIELDS, overlayValue), ref, sessionWrites);
}

describe('the access meet table', () => {
  // Every pair is compared to the spec's own transcription, so a cell that widens access is
  // a red case rather than a resolver that quietly agrees with itself.
  it.each(
    STATES.flatMap((left, row) =>
      STATES.map((right, column) => ({
        left,
        right,
        expected: SPEC_MEET[left][column] as FieldAccess,
        row,
        column,
      })),
    ),
  )(
    'meets every pair of access states: $left ∧ $right = $expected',
    ({ left, right, expected }) => {
      expect(meetAccess(left, right)).toBe(expected);
    },
  );

  it('is commutative and idempotent', () => {
    fc.assert(
      fc.property(fc.constantFrom(...STATES), fc.constantFrom(...STATES), (left, right) => {
        expect(meetAccess(left, right)).toBe(meetAccess(right, left));
        expect(meetAccess(left, left)).toBe(left);
      }),
    );
  });
});

describe('the specificity order', () => {
  it('prefers exact over template over container over section over defaultAccess', () => {
    const base = overlay(
      [
        { kind: 'section', match: 's_intake', access: 'read_write' },
        { kind: 'container', match: 'f_record', access: 'read_write' },
        { kind: 'template', match: 'f_rows@*', access: 'read_write' },
      ],
      { defaultAccess: 'hidden' },
    );
    // The section rule is the most specific rule that reaches the sectioned scalar.
    expect(accessOf(base, { fieldId: 'f_sectioned' })).toBe('read_write');
    // A record's section is inherited by the members it holds, even when only the record
    // carries the annotation.
    expect(accessOf(base, { fieldId: 'f_sectioned_record' })).toBe('read_write');
    expect(accessOf(base, { fieldId: 'f_section_member' })).toBe('read_write');
    // A container rule outranks the section rule for the record and every member it holds.
    expect(accessOf(base, { fieldId: 'f_record' })).toBe('read_write');
    expect(accessOf(base, { fieldId: 'f_child' })).toBe('read_write');
    // A template rule states the row, and outranks the container and section levels.
    expect(accessOf(base, { fieldId: 'f_rows', rowKey: 'row_1' })).toBe('read_write');

    const exact = overlay(
      [
        { kind: 'exact', match: 'f_plain', access: 'write_only' },
        { kind: 'section', match: 's_intake', access: 'read_write' },
        { kind: 'container', match: 'f_record', access: 'read_write' },
        { kind: 'template', match: 'f_rows@*', access: 'read_write' },
        { kind: 'exact', match: 'f_child', access: 'masked' },
        { kind: 'exact', match: 'f_rows@string:row_1', access: 'masked' },
      ],
      { defaultAccess: 'hidden' },
    );
    expect(accessOf(exact, { fieldId: 'f_plain' })).toBe('write_only');
    expect(accessOf(exact, { fieldId: 'f_child' })).toBe('masked');
    expect(accessOf(exact, { fieldId: 'f_rows', rowKey: 'row_1' })).toBe('masked');
  });

  it('meets two rules of one level without widening either', () => {
    const value = overlay([
      { kind: 'exact', match: 'f_plain', access: 'read_write' },
      { kind: 'exact', match: 'f_plain', access: 'read_only' },
    ]);
    expect(accessOf(value, { fieldId: 'f_plain' })).toBe('read_only');
  });

  it('lets an exact row rule narrow but never re-open the field-wide answer', () => {
    const value = overlay([
      { kind: 'exact', match: 'f_rows', access: 'read_only' },
      { kind: 'exact', match: 'f_rows@string:row_1', access: 'read_write' },
    ]);
    expect(accessOf(value, { fieldId: 'f_rows', rowKey: 'row_1' })).toBe('read_only');
    expect(accessOf(value, { fieldId: 'f_rows', rowKey: 'row_2' })).toBe('read_only');
  });

  it('fail-closes to read_only for an absent overlay', () => {
    const window = createAccessWindow(FIELDS, { values: {} }, {});
    expect(window.accessFor({ fieldId: 'f_plain' })).toBe('read_only');
    expect(window.version).toBe(0);
  });

  it('fail-closes an overlay that states no default to read_only', () => {
    // The boundary parser is the only constructor: a host that omits `defaultAccess` gets
    // the fail-closed default rather than an inferred grant.
    expect(toAccessOverlay({ accessVersion: 1, rules: [] }).defaultAccess).toBe('read_only');
    expect(() => toAccessOverlay({ accessVersion: 1, rules: [{ kind: 'exact' }] })).toThrow(
      AxiomError,
    );
  });

  it('refuses an input that supplies both overlay and flat access', () => {
    // The reader's JavaScript refusal is exercised below; the directive is the type-level pin,
    // because `EvaluationInput` states the two access sources as alternatives.
    // @ts-expect-error an evaluation states one access source, never a pair
    const input: EvaluationInput = {
      values: {},
      overlay: overlay([]),
      access: [{ fieldId: 'f_plain', access: 'read_write' }],
    };
    expect(() => createAccessWindow(FIELDS, input, {})).toThrow(AxiomError);
    try {
      createAccessWindow(FIELDS, input, {});
    } catch (error) {
      if (!(error instanceof AxiomError)) throw error;
      expect(error.code).toBe('ENGINE_ERROR');
    }
  });

  it('refuses an env.accessVersion that disagrees with the overlay', () => {
    const input = { values: {}, overlay: overlay([], { accessVersion: 12 }) };
    expect(() => createAccessWindow(FIELDS, input, { accessVersion: 11 })).toThrow(AxiomError);
    try {
      createAccessWindow(FIELDS, input, { accessVersion: 11 });
    } catch (error) {
      if (!(error instanceof AxiomError)) throw error;
      expect(error.code).toBe('ENGINE_ERROR');
    }
    // Agreement is the overlay's own answer, and it reaches the report.
    expect(createAccessWindow(FIELDS, input, { accessVersion: 12 }).version).toBe(12);
    expect(
      evaluate(
        { schemaId: 's', schemaVersion: 1, exprVersion: 1, fields: FIELDS, rules: [] },
        input,
        { accessVersion: 12 },
      ).accessVersion,
    ).toBe(12);
  });

  it('refuses an overlay that is not the closed shape', () => {
    // A typed caller can still hand over a value assembled at runtime; the window reads it
    // through the same boundary parser so a malformed overlay is a structured refusal, not a
    // TypeError from walking a non-list.
    const malformed = { accessVersion: 1, rules: 'nope' } as unknown as AccessOverlay;
    expect(() => createAccessWindow(FIELDS, { values: {}, overlay: malformed }, {})).toThrow(
      AxiomError,
    );
  });

  it.each([
    [
      'a fractional overlay version',
      { values: {}, overlay: { accessVersion: 1.5, rules: [] } },
      '$.overlay.accessVersion',
    ],
    [
      'a row match on a scalar declaration',
      {
        values: {},
        overlay: {
          accessVersion: 1,
          rules: [{ kind: 'template', match: 'f_plain@*', access: 'hidden' }],
        },
      },
      '$.overlay.rules[0].match',
    ],
    [
      'an access entry field id outside the grammar',
      { values: {}, access: [{ fieldId: 'Not A Field', access: 'hidden' }] },
      '$.access[0].fieldId',
    ],
  ] as const)(
    'refuses %s from a JavaScript caller with the member and path, not a bare throw',
    (_name, input, path) => {
      // The type refuses each of these on the typed value; the runtime re-reads them because a
      // JavaScript caller's object never crossed the type. Each refusal is a named AxiomError
      // whose path names the member, so a host can report the fault instead of catching a
      // TypeError from inside the resolver.
      const schema: CompiledSchema = {
        schemaId: 's',
        schemaVersion: 1,
        exprVersion: 1,
        fields: FIELDS,
        rules: [],
      };
      let error: unknown;
      try {
        evaluate(schema, input as unknown as EvaluationInput, {});
      } catch (thrown) {
        error = thrown;
      }
      expect(error).toBeInstanceOf(AxiomError);
      if (!(error instanceof AxiomError)) throw new Error('expected an AxiomError refusal');
      expect(error.code).toBe('ENGINE_ERROR');
      expect(error.path).toBe(path);
    },
  );

  it('refuses an overlay that names a malformed row match', () => {
    expect(() =>
      accessOf(overlay([{ kind: 'exact', match: 'f_rows@row_1', access: 'hidden' }]), {
        fieldId: 'f_rows',
        rowKey: 'row_1',
      }),
    ).toThrow(AxiomError);
  });

  it.each([
    { kind: 'template' as const, match: 'f_plain@*' },
    { kind: 'exact' as const, match: 'f_plain@string:row_1' },
    // An array member has one value per row of its container, never a row of its own: both
    // row levels address a declaration that is not an array.
    { kind: 'template' as const, match: 'f_cell@*' },
    { kind: 'exact' as const, match: 'f_cell@number:1' },
  ])('refuses a $kind row match on a non-array declaration ($match)', ({ kind, match }) => {
    // `[ACCESS-2.1.4]`: a `template` states every row of one array and an exact row comes from
    // one item of one array. Ignoring the rule left the two documented inputs disagreeing, so
    // the overlay is refused at the same boundary a malformed match is.
    const value = overlay([{ kind, match, access: 'hidden' }]);
    expect(() => resolveOverlay(FIELDS, value)).toThrow(AxiomError);
    try {
      resolveOverlay(FIELDS, value);
    } catch (error) {
      if (!(error instanceof AxiomError)) throw error;
      expect(error.code).toBe('ENGINE_ERROR');
      expect(error.path).toBe('$.overlay.rules[0].match');
    }
  });

  it.each(['f_rows@*@*', '@*'])('refuses a malformed template match %s', (match) => {
    expect(() =>
      toAccessOverlay({
        accessVersion: 1,
        rules: [{ kind: 'template', match, access: 'hidden' }],
      }),
    ).toThrow(AxiomError);
  });

  it.each(['write_only', 'masked'] as const)(
    'keeps an array container and its rows at the same %s state',
    (access) => {
      for (const value of [
        overlay([
          { kind: 'exact', match: 'f_rows', access },
          // A redundant row rule at the same state must not narrow the container again.
          { kind: 'exact', match: 'f_rows@string:row_1', access },
        ]),
        overlay([], { defaultAccess: access }),
      ]) {
        expect(accessOf(value, { fieldId: 'f_rows' })).toBe(access);
        expect(accessOf(value, { fieldId: 'f_rows', rowKey: 'row_1' })).toBe(access);
      }
    },
  );
});

describe('allowMaskedRead', () => {
  it('lifts masked and hidden for rule reads and never write_only', () => {
    const masked = overlay(
      [
        { kind: 'exact', match: 'f_plain', access: 'masked' },
        { kind: 'exact', match: 'f_child', access: 'hidden' },
        { kind: 'exact', match: 'f_sectioned', access: 'write_only' },
      ],
      { allowMaskedRead: ['f_plain', 'f_child', 'f_sectioned'] },
    );
    const resolved = resolveOverlay(FIELDS, masked);
    expect(ruleReadFor(resolved, { fieldId: 'f_plain' }, NO_WRITES)).toBe(true);
    expect(accessFor(resolved, { fieldId: 'f_plain' }, NO_WRITES)).toBe('masked');
    expect(ruleReadFor(resolved, { fieldId: 'f_child' }, NO_WRITES)).toBe(true);
    expect(accessFor(resolved, { fieldId: 'f_child' }, NO_WRITES)).toBe('hidden');
    // The list is about masks, not secrets: a stored `write_only` value stays withheld.
    expect(ruleReadFor(resolved, { fieldId: 'f_sectioned' }, NO_WRITES)).toBe(false);
    expect(accessFor(resolved, { fieldId: 'f_sectioned' }, NO_WRITES)).toBe('write_only');
    expect(ruleReadFor(resolved, { fieldId: 'f_sectioned' }, new Set(['f_sectioned']))).toBe(true);
  });

  it("parses a row match with the row key's wire type", () => {
    const value = overlay([
      { kind: 'exact', match: 'f_rows@number:1', access: 'hidden' },
      { kind: 'exact', match: 'f_rows@string:1', access: 'read_write' },
    ]);
    const resolver = createAccessWindow(FIELDS, { values: {}, overlay: value }, {});
    expect(resolver.accessFor({ fieldId: 'f_rows', rowKey: 1 })).toBe('hidden');
    expect(resolver.accessFor({ fieldId: 'f_rows', rowKey: '1' })).toBe('read_write');
    // A field-wide answer is withheld when one row it carries is withheld.
    expect(resolver.accessFor({ fieldId: 'f_rows' })).toBe('hidden');
  });
});

describe('the report projection', () => {
  it('answers per declaration, deduplicated and sorted, from the overlay', () => {
    const value = overlay([
      { kind: 'exact', match: 'f_plain', access: 'read_write' },
      { kind: 'exact', match: 'f_sectioned', access: 'masked' },
    ]);
    const resolved = resolveOverlay(FIELDS, value);
    expect(
      projectAccessEntries(
        resolved,
        [
          { fieldId: 'f_sectioned' },
          { fieldId: 'f_plain' },
          { fieldId: 'f_plain', rowKey: 'row_1' },
        ],
        NO_WRITES,
      ),
    ).toEqual([
      { fieldId: 'f_plain', access: 'read_write' },
      { fieldId: 'f_sectioned', access: 'masked' },
    ]);
  });
});
