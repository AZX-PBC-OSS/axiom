import { describe, expect, it } from 'vitest';
import { artifactBehaviour, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import {
  checkSchema,
  compile,
  declaredRuleOrigins,
  parseScenarioSuite,
  verifyPublishReadiness,
} from '@azx-pbc/axiom-compiler';

/**
 * Evidence on a field declaration: the members that compile to a rule carry their own cases.
 *
 * A declaration compiles to a rule with an id the author never wrote (`r_f_note_min_length`), and
 * the publish gate demands a case on each reachable branch of every rule. Before the sibling
 * `<member>TestCases` members existed the only way to evidence one was to guess that id and put a
 * scenario in a separate file. These cases prove the intuitive surface is complete: the cases sit
 * beside the bound, compile onto the synthesized rule verbatim, and a gap names the field and the
 * member rather than an id the author cannot see.
 */

type Json = Record<string, unknown>;

interface Doc extends Json {
  fields: Json[];
  messages?: Record<string, Record<string, string>>;
  rules?: Json[];
}

function source(document: Doc): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

function compileOk(document: Doc): CompiledSchema {
  const result = compile(source(document));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

const MESSAGES = {
  'm.required': { en: 'Enter a value.' },
  'm.short': { en: 'Too short.' },
  'm.low': { en: 'Too small.' },
};

/**
 * The declaration-only document: five declarations, their embedded cases, no raw rule.
 *
 * `minItems` is here because it is a declaration a form needs and states a decided fact rather
 * than a rule (`MODEL-2.1.17`): it carries no evidence member and still publishes, which is the
 * point of including it beside the members that do.
 */
function declarationsOnlyDocument(): Doc {
  return {
    schemaId: 'declaration_evidence',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      { fieldId: 'f_has', primitive: 'boolean', control: 'switch' },
      {
        fieldId: 'f_name',
        primitive: 'string',
        control: 'text',
        required: true,
        requiredMessageKey: 'm.required',
        requiredTestCases: [
          { caseId: 'c_name_missing', values: { f_name: null }, expected: 'PASS' },
        ],
      },
      {
        fieldId: 'f_note',
        primitive: 'string',
        control: 'textarea',
        minLength: 2,
        minLengthMessageKey: 'm.short',
        minLengthTestCases: [
          { caseId: 'c_note_short', values: { f_note: 'a' }, expected: 'FAIL' },
          { caseId: 'c_note_ok', values: { f_note: 'ab' }, expected: 'PASS' },
        ],
      },
      {
        fieldId: 'f_amount',
        primitive: 'decimal',
        control: 'decimal',
        minimum: '1000',
        minimumMessageKey: 'm.low',
        minimumTestCases: [
          { caseId: 'c_amount_low', values: { f_amount: '10' }, expected: 'FAIL' },
          { caseId: 'c_amount_ok', values: { f_amount: '1200' }, expected: 'PASS' },
        ],
      },
      {
        fieldId: 'f_extra',
        primitive: 'string',
        control: 'text',
        visibleWhen: 'f_has == true',
        visibleWhenTestCases: [
          { caseId: 'c_extra_shown', values: { f_has: true }, expected: 'PASS' },
          { caseId: 'c_extra_hidden', values: { f_has: false }, expected: 'FAIL' },
        ],
      },
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        minItems: 1,
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_desc', primitive: 'string', control: 'text' },
        ],
      },
    ],
  };
}

describe('a document that uses only declarations and their evidence', () => {
  it('publishes with no raw rule anywhere', () => {
    const document = declarationsOnlyDocument();
    const schema = compileOk(document);
    expect(schema.rules?.map((rule) => rule.ruleId)).toEqual([
      'r_f_name_required',
      'r_f_note_min_length',
      'r_f_amount_minimum',
      'r_f_extra_visible',
    ]);

    const verification = verifyPublishReadiness(schema, {
      declarations: originsOf(document),
    });
    expect(verification.ready).toBe(true);
    // Every case is the declaration's own: no suite was supplied and none is needed.
    expect(verification.vectors).toHaveLength(7);
    expect(verification.vectors.every((vector) => vector.verdict.ok)).toBe(true);
  });

  it('reports no declared gap for a compile that executes nothing', () => {
    const result = compile(source(declarationsOnlyDocument()));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.declaredEvidence).toEqual({ kind: 'declared', gaps: [] });
  });
});

/**
 * One declaration and the hand-written rule of the same id, with one evidence list.
 *
 * The cases are the identical JSON on both sides, which is what makes "one evidence place"
 * checkable as the same artifact bytes rather than a resemblance.
 */
interface EvidencePair {
  readonly name: string;
  readonly declared: Doc;
  readonly written: Doc;
}

function doc(fields: Json[], rules?: Json[]): Doc {
  return {
    schemaId: 'declaration_evidence_parity',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields,
    ...(rules === undefined ? {} : { rules }),
  };
}

const TEXT = { fieldId: 'f_name', primitive: 'string', control: 'text' } as const;
const AGE = { fieldId: 'f_age', primitive: 'integer', control: 'integer' } as const;
const NOTE = { fieldId: 'f_note', primitive: 'string', control: 'textarea' } as const;

const PAIRS: readonly EvidencePair[] = [
  {
    name: 'required',
    declared: doc([
      {
        ...TEXT,
        required: true,
        requiredMessageKey: 'm.required',
        requiredTestCases: [
          { caseId: 'c_fired', values: { f_name: null }, expected: 'PASS' },
          { caseId: 'c_not_fired', values: { f_name: 'Ada' }, expected: 'FAIL' },
        ],
      },
    ]),
    written: doc(
      [TEXT],
      [
        {
          ruleId: 'r_f_name_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_name',
          evaluateOn: 'client',
          messageKey: 'm.required',
          expr: 'true',
          testCases: [
            { caseId: 'c_fired', values: { f_name: null }, expected: 'PASS' },
            { caseId: 'c_not_fired', values: { f_name: 'Ada' }, expected: 'FAIL' },
          ],
        },
      ],
    ),
  },
  {
    name: 'visibleWhen',
    declared: doc([
      { fieldId: 'f_has', primitive: 'boolean', control: 'switch' },
      {
        ...TEXT,
        visibleWhen: 'f_has == true',
        visibleWhenTestCases: [
          { caseId: 'c_shown', values: { f_has: true }, expected: 'PASS' },
          { caseId: 'c_hidden', values: { f_has: false }, expected: 'FAIL' },
        ],
      },
    ]),
    written: doc(
      [{ fieldId: 'f_has', primitive: 'boolean', control: 'switch' }, TEXT],
      [
        {
          ruleId: 'r_f_name_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_name',
          evaluateOn: 'client',
          expr: 'f_has == true',
          testCases: [
            { caseId: 'c_shown', values: { f_has: true }, expected: 'PASS' },
            { caseId: 'c_hidden', values: { f_has: false }, expected: 'FAIL' },
          ],
        },
      ],
    ),
  },
  {
    name: 'minimum',
    declared: doc([
      {
        ...AGE,
        minimum: 2,
        minimumMessageKey: 'm.low',
        minimumTestCases: [
          { caseId: 'c_low', values: { f_age: 1 }, expected: 'FAIL' },
          { caseId: 'c_ok', values: { f_age: 2 }, expected: 'PASS' },
        ],
      },
    ]),
    written: doc(
      [AGE],
      [
        {
          ruleId: 'r_f_age_minimum',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_age',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.low',
          expr: 'empty(f_age) or f_age >= 2',
          testCases: [
            { caseId: 'c_low', values: { f_age: 1 }, expected: 'FAIL' },
            { caseId: 'c_ok', values: { f_age: 2 }, expected: 'PASS' },
          ],
        },
      ],
    ),
  },
  {
    name: 'minLength',
    declared: doc([
      {
        ...NOTE,
        minLength: 2,
        minLengthMessageKey: 'm.short',
        minLengthTestCases: [
          { caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' },
          { caseId: 'c_long', values: { f_note: 'ab' }, expected: 'PASS' },
        ],
      },
    ]),
    written: doc(
      [NOTE],
      [
        {
          ruleId: 'r_f_note_min_length',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.short',
          expr: 'absent(f_note) or f_note == null or len(f_note ?? "") >= 2',
          testCases: [
            { caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' },
            { caseId: 'c_long', values: { f_note: 'ab' }, expected: 'PASS' },
          ],
        },
      ],
    ),
  },
  {
    name: 'maxLength',
    declared: doc([
      {
        ...NOTE,
        maxLength: 2,
        maxLengthMessageKey: 'm.short',
        maxLengthTestCases: [
          { caseId: 'c_long', values: { f_note: 'abc' }, expected: 'FAIL' },
          { caseId: 'c_short', values: { f_note: 'ab' }, expected: 'PASS' },
        ],
      },
    ]),
    written: doc(
      [NOTE],
      [
        {
          ruleId: 'r_f_note_max_length',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.short',
          expr: 'absent(f_note) or f_note == null or len(f_note ?? "") <= 2',
          testCases: [
            { caseId: 'c_long', values: { f_note: 'abc' }, expected: 'FAIL' },
            { caseId: 'c_short', values: { f_note: 'ab' }, expected: 'PASS' },
          ],
        },
      ],
    ),
  },
];

const EVIDENCE_MEMBERS = [
  'requiredTestCases',
  'visibleWhenTestCases',
  'minimumTestCases',
  'maximumTestCases',
  'minLengthTestCases',
  'maxLengthTestCases',
] as const;

/** The same document with every declaration evidence member removed. */
function stripEvidence(document: Doc): Doc {
  return {
    ...document,
    fields: document.fields.map((field) => {
      const copy: Json = { ...field };
      for (const member of EVIDENCE_MEMBERS) delete copy[member];
      return copy;
    }),
  };
}

describe('a declaration’s evidence is the hand-written rule’s evidence', () => {
  /** The artifact with the presentation hints a compiled field carries removed. */
  function withoutPresentationHints(schema: CompiledSchema): CompiledSchema {
    const strip = (fields: CompiledSchema['fields']): CompiledSchema['fields'] =>
      fields.map(({ minimum: _minimum, maximum: _maximum, step: _step, ...rest }) => ({
        ...rest,
        ...(rest.fields === undefined ? {} : { fields: strip(rest.fields) }),
      }));
    return { ...schema, fields: strip(schema.fields) };
  }

  it.each(PAIRS)('$name: the two artifacts are one artifact', ({ declared, written }) => {
    const declaredSchema = compileOk(declared);
    const writtenSchema = compileOk(written);

    expect(declaredSchema.rules).toEqual(writtenSchema.rules);
    // The evidence rides on the rule and is excluded from the hashes, exactly as it is for a
    // hand-written rule: adding a case changes the artifact's bytes but not its behaviour.
    expect(artifactBehaviour(declaredSchema).rules).toEqual(artifactBehaviour(writtenSchema).rules);
    expect(artifactBehaviour(declaredSchema).behaviorHash).toBe(
      artifactBehaviour(writtenSchema).behaviorHash,
    );
    // A declared bound also carries its presentation hints onto the field; the evidence proves
    // nothing about those, so the comparison is over the artefact without them.
    expect(canonicalizeRestricted(withoutPresentationHints(declaredSchema))).toBe(
      canonicalizeRestricted(withoutPresentationHints(writtenSchema)),
    );
    // Member order is part of the artifact's bytes: the writer preserves it, so the two spellings
    // have to agree on it too, not only on the canonical hash.
    expect(JSON.stringify(withoutPresentationHints(declaredSchema))).toBe(
      JSON.stringify(withoutPresentationHints(writtenSchema)),
    );
  });

  it.each(PAIRS)('$name: the evidence is excluded from behaviorHash', ({ declared }) => {
    const schema = compileOk(declared);
    const withoutEvidence = compileOk(stripEvidence(declared));
    // A changed or removed case is different evidence about the same decision: the artifact's
    // bytes move and the rule's identity does not, exactly as for a hand-written rule.
    expect(artifactBehaviour(withoutEvidence).behaviorHash).toBe(
      artifactBehaviour(schema).behaviorHash,
    );
    expect(canonicalizeRestricted(withoutEvidence)).not.toBe(canonicalizeRestricted(schema));
  });
});

describe('a gap names the declaration the author wrote', () => {
  it('names the field and member when a reachable branch has no case', () => {
    const document = doc([
      {
        ...NOTE,
        minLength: 2,
        minLengthMessageKey: 'm.short',
        // Only the firing branch: a `validate` fires on FAIL, so PASS is still owed.
        minLengthTestCases: [{ caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' }],
      },
    ]);
    const verification = verifyPublishReadiness(compileOk(document), {
      declarations: originsOf(document),
    });
    expect(verification.ready).toBe(false);
    if (verification.ready) throw new Error('an incomplete declaration published');
    expect(verification.gaps).toHaveLength(1);
    expect(verification.gaps[0]).toMatchObject({
      kind: 'no_non_firing',
      ruleId: 'r_f_note_min_length',
      path: '$.fields[0].minLengthTestCases',
    });
    const detail = verification.gaps[0]?.detail ?? '';
    expect(detail).toContain('field `f_note`');
    expect(detail).toContain('`minLength`');
    expect(detail).toContain('minLengthTestCases');
  });

  it('names the field and member when the declaration carries no evidence at all', () => {
    const document = doc([{ ...NOTE, minLength: 2, minLengthMessageKey: 'm.short' }]);
    const result = compile(source(document));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.declaredEvidence.gaps).toHaveLength(1);
    expect(result.declaredEvidence.gaps[0]).toMatchObject({
      kind: 'no_evidence',
      ruleId: 'r_f_note_min_length',
      path: '$.fields[0].minLengthTestCases',
    });
    expect(result.declaredEvidence.gaps[0]?.detail).toContain('field `f_note`');

    const verification = verifyPublishReadiness(result.schema, {
      declarations: result.declarationOrigins,
    });
    expect(verification.ready).toBe(false);
    if (verification.ready) throw new Error('a declaration with no evidence published');
    expect(verification.gaps[0]).toMatchObject({
      kind: 'no_evidence',
      path: '$.fields[0].minLengthTestCases',
    });
  });

  it('names the declaration for an expectation that states nothing about its rule', () => {
    const document = doc([
      {
        ...AGE,
        minimum: 2,
        minimumMessageKey: 'm.low',
        // `SCREEN_PASS` is not an outcome a `validate` can produce.
        minimumTestCases: [{ caseId: 'c_wrong', values: { f_age: 1 }, expected: 'SCREEN_PASS' }],
      },
    ]);
    const verification = verifyPublishReadiness(compileOk(document), {
      declarations: originsOf(document),
    });
    expect(verification.ready).toBe(false);
    if (verification.ready) throw new Error('an unreadable case published');
    expect(verification.gaps[0]).toMatchObject({
      kind: 'unreadable_expectation',
      path: '$.fields[0].minimumTestCases',
    });
  });

  it('falls back to the rule id when no origin is supplied', () => {
    const schema = compileOk(doc([{ ...NOTE, minLength: 2, minLengthMessageKey: 'm.short' }]));
    const verification = verifyPublishReadiness(schema);
    expect(verification.ready).toBe(false);
    if (verification.ready) throw new Error('a declaration with no evidence published');
    expect(verification.gaps[0]).toMatchObject({
      kind: 'no_evidence',
      path: '$.rules[0].testCases',
    });
  });

  it('names the declaration for an embedded case that did not hold', () => {
    const document = doc([
      {
        ...NOTE,
        minLength: 2,
        minLengthMessageKey: 'm.short',
        // A `validate` fires on FAIL, so expecting PASS on a one-character value is a failing case.
        minLengthTestCases: [{ caseId: 'c_short', values: { f_note: 'a' }, expected: 'PASS' }],
      },
    ]);
    const verification = verifyPublishReadiness(compileOk(document), {
      declarations: originsOf(document),
    });
    expect(verification.ready).toBe(false);
    if (verification.ready) throw new Error('a failing case published');
    expect(verification.gaps[0]).toMatchObject({
      kind: 'failed_vector',
      ruleId: 'r_f_note_min_length',
      path: '$.fields[0].minLengthTestCases',
    });
  });
});

/** The origins one authored document states, which is what `compile()` reports beside its artifact. */
function originsOf(document: Doc) {
  return declaredRuleOrigins(document);
}

describe('a declaration and a suite are one evidence set', () => {
  it('unions the embedded case and the suite assertion, demanding neither twice', () => {
    const document = doc([
      {
        ...NOTE,
        minLength: 2,
        minLengthMessageKey: 'm.short',
        minLengthTestCases: [{ caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' }],
      },
    ]);
    const schema = compileOk(document);
    const parsed = parseScenarioSuite(
      JSON.stringify({
        suiteVersion: 1,
        scenarios: [
          {
            scenarioId: 's_long',
            given: { values: { f_note: 'ab' } },
            expect: { rules: [{ ruleId: 'r_f_note_min_length', outcome: 'PASS' }] },
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));

    const verification = verifyPublishReadiness(schema, {
      declarations: originsOf(document),
      suites: [parsed.suite],
    });
    expect(verification.ready).toBe(true);
    // The firing branch is the embedded case, the non-firing branch the suite's assertion: both
    // are read, and the rule is not asked for either again.
    expect(verification.coverage).toEqual([
      {
        ruleId: 'r_f_note_min_length',
        kind: 'validate',
        attempts: 2,
        firing: true,
        nonFiring: true,
      },
    ]);
  });
});

describe('the same bound cannot be evidenced twice under one id', () => {
  it('refuses a hand-written rule that takes the synthesized id, and drops no evidence', () => {
    const document = doc(
      [
        {
          ...NOTE,
          minLength: 2,
          minLengthMessageKey: 'm.short',
          minLengthTestCases: [{ caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' }],
        },
      ],
      [
        {
          ruleId: 'r_f_note_min_length',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.short',
          expr: 'absent(f_note) or f_note == null or len(f_note ?? "") >= 2',
          testCases: [{ caseId: 'c_short_rule', values: { f_note: 'a' }, expected: 'FAIL' }],
        },
      ],
    );
    const result = compile(source(document));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('one rule id named two rules');
    const diagnostic = result.diagnostics.find((entry) => entry.path === '$.fields[0].minLength');
    expect(diagnostic?.code).toBe('SCHEMA_INVALID');
    expect(diagnostic?.detail).toContain('r_f_note_min_length');
    expect(diagnostic?.detail).toContain('one id must name one rule');
  });

  it('keeps a differently-named rule as a second decision with its own evidence', () => {
    // The model states no precedence, so the bound and a second rule are two rules; a case list
    // on one is not evidence for the other, and neither is dropped.
    const document = doc(
      [
        {
          ...NOTE,
          minLength: 2,
          minLengthMessageKey: 'm.short',
          minLengthTestCases: [
            { caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' },
            { caseId: 'c_long', values: { f_note: 'ab' }, expected: 'PASS' },
          ],
        },
      ],
      [
        {
          ruleId: 'r_note_floor',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.short',
          expr: 'absent(f_note) or f_note == null or len(f_note ?? "") >= 2',
        },
      ],
    );
    const schema = compileOk(document);
    expect(schema.rules?.map((rule) => rule.ruleId)).toEqual([
      'r_note_floor',
      'r_f_note_min_length',
    ]);
    const verification = verifyPublishReadiness(schema, {
      declarations: originsOf(document),
    });
    expect(verification.ready).toBe(false);
    if (verification.ready) throw new Error('an unevidenced rule published');
    // The declaration's cases covered its own rule; the hand-written rule is still owed both.
    expect(verification.gaps.map((gap) => gap.ruleId)).toEqual(['r_note_floor']);
  });
});

describe('the metaschema holds the evidence member to its declaration', () => {
  it('refuses evidence whose declaration is absent', () => {
    const result = checkSchema(
      source(
        doc([
          {
            ...NOTE,
            minLengthTestCases: [{ caseId: 'c_short', values: { f_note: 'a' }, expected: 'FAIL' }],
          },
        ]),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.diagnostics.map((entry) => entry.path)).toContain(
      '$.fields[0].minLengthTestCases',
    );
  });

  it('refuses an empty case list, as a rule’s testCases is refused', () => {
    const result = checkSchema(source(doc([{ ...NOTE, required: true, requiredTestCases: [] }])));
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.diagnostics.map((entry) => entry.path)).toContain(
      '$.fields[0].requiredTestCases',
    );
  });

  it('admits requiredTestCases with requiredWhen, which shares the rule it evidences', () => {
    const result = checkSchema(
      source(
        doc([
          { fieldId: 'f_has', primitive: 'boolean', control: 'switch' },
          {
            ...NOTE,
            requiredWhen: 'f_has == true',
            requiredMessageKey: 'm.required',
            requiredTestCases: [
              { caseId: 'c_fired', values: { f_has: true, f_note: null }, expected: 'PASS' },
              { caseId: 'c_not_fired', values: { f_has: false, f_note: null }, expected: 'FAIL' },
            ],
          },
        ]),
      ),
    );
    expect(result.ok).toBe(true);
  });
});

describe('the origin table and the emitted rules cannot drift', () => {
  it('names every rule a document’s declarations compile to', () => {
    const document = {
      schemaId: 'origin_drift',
      schemaVersion: 1,
      exprVersion: 1,
      messages: MESSAGES,
      fields: [
        { fieldId: 'f_has', primitive: 'boolean', control: 'switch' },
        {
          fieldId: 'f_text',
          primitive: 'string',
          control: 'text',
          required: true,
          requiredMessageKey: 'm.required',
          visibleWhen: 'f_has == true',
          minLength: 1,
          minLengthMessageKey: 'm.short',
          maxLength: 8,
          maxLengthMessageKey: 'm.short',
        },
        {
          fieldId: 'f_count',
          primitive: 'integer',
          control: 'integer',
          minimum: 0,
          minimumMessageKey: 'm.low',
          maximum: 10,
          maximumMessageKey: 'm.low',
        },
      ],
    } satisfies Doc;
    const schema = compileOk(document);
    const compiledIds = (schema.rules ?? []).map((rule) => rule.ruleId).sort();
    const originIds = declaredRuleOrigins(document)
      .map((origin) => origin.ruleId)
      .sort();
    expect(originIds).toEqual(compiledIds);
  });
});
