import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AxiomError,
  toEvaluationEnv,
  toEvaluationInput,
  toSubmissionInput,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  AccessOverlay,
  EvaluationInput,
  LookupPort,
  SubmissionAuthority,
} from '@azx-pbc/axiom-runtime';

/**
 * Reading a stored or replayed request document into the evaluator's contract. The
 * reader exists so a harness cannot accept a projection the evaluator would refuse;
 * every case below is a document a real caller can hold, and each bad one has to fail
 * closed with the path of the offending member.
 *
 * `toSubmissionInput` is the other door: the one an untrusted HTTP body crosses. It reads the
 * record and refuses by name every member only the host may state, so the cases for it below
 * are the authority boundary rather than the wire profile.
 */

function refusal(read: () => unknown): AxiomError {
  try {
    read();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the reader accepted a document it must refuse');
}

const OVERLAY: AccessOverlay = {
  accessVersion: 4,
  defaultAccess: 'read_only',
  rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
};

/**
 * A host's table port. The readers never call it, so every method answers the same miss; the
 * tests assert identity, which is what "carried untouched" means.
 */
const PORT: LookupPort = {
  contains: (tableId) => ({ outcome: 'STALE', reason: 'missing_table', tableId }),
  resolve: (tableId) => ({ outcome: 'STALE', reason: 'missing_table', tableId }),
  decide: (tableId) => ({ outcome: 'STALE', reason: 'missing_table', tableId }),
  decideKeys: (tableId) => ({ outcome: 'STALE', reason: 'missing_table', tableId }),
};

describe('toEvaluationInput', () => {
  it('reads every member the projection can carry', () => {
    const input = toEvaluationInput({
      values: { f_measure: '10.5' },
      context: { visit_sequence: 3 },
      access: [
        { fieldId: 'f_secret', access: 'write_only' },
        { fieldId: 'f_row', rowKey: 7, access: 'masked' },
      ],
      redacted: [{ fieldId: 'f_withheld' }],
      sessionWrites: [{ fieldId: 'f_secret', rowKey: 'r_1' }],
    });

    expect(input).toEqual({
      values: { f_measure: '10.5' },
      context: { visit_sequence: 3 },
      access: [
        { fieldId: 'f_secret', access: 'write_only' },
        { fieldId: 'f_row', rowKey: 7, access: 'masked' },
      ],
      redacted: [{ fieldId: 'f_withheld' }],
      sessionWrites: [{ fieldId: 'f_secret', rowKey: 'r_1' }],
    });
  });

  it('omits the optional members a document does not state', () => {
    expect(toEvaluationInput({ values: {} })).toEqual({ values: {} });
  });

  it('refuses an overlay and a flattened projection supplied together, at one path', () => {
    const error = refusal(() => toEvaluationInput({ values: {}, overlay: OVERLAY, access: [] }));
    expect(error.code).toBe('ENGINE_ERROR');
    // The access window states the same refusal at the same path, so a host sees one spelling.
    expect(error.path).toBe('$.access');
    expect(error.message).toContain(
      'either an access overlay or a flattened access projection, never both',
    );
  });

  it('refuses the pair in the type, not only at the reader', () => {
    // The runtime pin above is the JavaScript caller's refusal; this is the TypeScript one.
    const both = { values: {}, overlay: OVERLAY, access: [] };
    // @ts-expect-error an evaluation states one access source, never a pair
    const input: EvaluationInput = both;
    expect(input.values).toEqual({});
  });

  it.each([
    ['a missing values member', { redacted: [] }, 'missing required member "values"'],
    ['a non-object document', [], 'an evaluation input must be an object'],
    ['an undeclared member', { values: {}, extra: 1 }, 'undeclared member "extra"'],
    ['non-object values', { values: [] }, 'values must be an object'],
    ['a non-object context', { values: {}, context: 'x' }, 'context must be an object'],
    ['a non-array access', { values: {}, access: {} }, 'access must be an array'],
    [
      'an unknown access state',
      { values: {}, access: [{ fieldId: 'f_a', access: 'sometimes' }] },
      'access must be one of read_write, read_only, write_only, masked, hidden',
    ],
    [
      'an undeclared member in an access entry',
      { values: {}, access: [{ fieldId: 'f_a', access: 'masked', why: 'x' }] },
      'undeclared member "why"',
    ],
    [
      'a field id outside the identifier grammar',
      { values: {}, redacted: [{ fieldId: 'f a' }] },
      'fieldId must be a lower-case identifier',
    ],
    [
      'a non-canonical row key',
      { values: {}, sessionWrites: [{ fieldId: 'f_a', rowKey: 1.5 }] },
      '$.sessionWrites[0].rowKey',
    ],
  ])('refuses %s', (_case, document, detail) => {
    const error = refusal(() => toEvaluationInput(document));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(`${error.path ?? ''} ${error.message}`).toContain(detail);
  });
});

describe('toSubmissionInput', () => {
  it('reads the record from the body and the host’s answers from the authority', () => {
    const input = toSubmissionInput(
      { values: { f_measure: '10.5' } },
      {
        context: { visit_sequence: 3 },
        overlay: OVERLAY,
        redacted: [{ fieldId: 'f_withheld' }],
        sessionWrites: [{ fieldId: 'f_secret', rowKey: 'r_1' }],
      },
    );

    expect(input).toEqual({
      values: { f_measure: '10.5' },
      context: { visit_sequence: 3 },
      overlay: OVERLAY,
      redacted: [{ fieldId: 'f_withheld' }],
      sessionWrites: [{ fieldId: 'f_secret', rowKey: 'r_1' }],
    });
  });

  it('reads a body with no host authority as the record alone', () => {
    expect(toSubmissionInput({ values: { f_measure: '10.5' } })).toEqual({
      values: { f_measure: '10.5' },
    });
  });

  it.each(['context', 'overlay', 'access', 'redacted', 'sessionWrites'] as const)(
    'refuses the %s member a body states, so a client cannot state the host’s answer',
    (member) => {
      const error = refusal(() => toSubmissionInput({ values: {}, [member]: {} }));
      expect(error.code).toBe('ENGINE_ERROR');
      expect(error.path).toBe(`$.${member}`);
      expect(error.message).toContain(
        `\`${member}\` is the host's answer about this submission, never a member of its body`,
      );
    },
  );

  it.each([
    ['a non-object body', [], 'a submission body must be an object'],
    ['a missing values member', {}, 'missing required member "values"'],
    ['non-object values', { values: [] }, 'values must be an object'],
    ['an undeclared member', { values: {}, extra: 1 }, 'undeclared member "extra"'],
  ])('refuses %s', (_case, body, detail) => {
    const error = refusal(() => toSubmissionInput(body));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(`${error.path} ${error.message}`).toContain(detail);
  });

  it('refuses an overlay and a projection from a JavaScript caller, at one path', () => {
    // A TypeScript host cannot build this pair: `SubmissionAuthority` is an `AccessSource` union
    // (pinned below). The directive is the type-level pin; the object is still built at run time,
    // so the reader's JavaScript refusal is exercised rather than resolving one answer by
    // precedence.
    const both = { overlay: OVERLAY, access: [] };
    // @ts-expect-error an evaluation states one access source, never a pair
    const authority: SubmissionAuthority = both;
    const error = refusal(() => toSubmissionInput({ values: {} }, authority));
    expect(error.path).toBe('authority.access');
    expect(error.message).toContain(
      'either an access overlay or a flattened access projection, never both',
    );
  });

  it('refuses a values member in the authority instead of evaluating the body while the caller believes otherwise', () => {
    // The type states `values?: never`, but a JavaScript caller can build the member. Ignoring
    // it was a silent wrong answer: the door read the body's record and returned it as if it
    // were the record the authority supplied.
    const authority = { values: { f_measure: '999' } } as unknown as SubmissionAuthority;
    const error = refusal(() => toSubmissionInput({ values: { f_measure: '10.5' } }, authority));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe('authority.values');
    expect(error.message).toContain('`values` is the submission record');
  });

  it('refuses an own values member even when it is undefined, matching the declaration', () => {
    // `values?: never` under `exactOptionalPropertyTypes` refuses presence, not only a record.
    // The member has no legitimate absent-arm spelling: a host that writes it is carrying the
    // shape a merged input has, and the door treats presence as the claim it is.
    const authority = { values: undefined } as unknown as SubmissionAuthority;
    const error = refusal(() => toSubmissionInput({ values: {} }, authority));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe('authority.values');
  });

  it('refuses a non-object authority by name instead of throwing on its first member read', () => {
    const error = refusal(() =>
      toSubmissionInput({ values: {} }, null as unknown as SubmissionAuthority),
    );
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe('authority');
    expect(error.message).toContain('a submission authority must be an object');
  });

  it('takes its own copy of the host’s lists', () => {
    const redacted = [{ fieldId: 'f_withheld' }];
    const input = toSubmissionInput({ values: {} }, { redacted });
    redacted.push({ fieldId: 'f_other' });
    expect(input.redacted).toEqual([{ fieldId: 'f_withheld' }]);
  });

  it('resolves the one access source from a literal that spells the absent member undefined', () => {
    // `AccessSource` spells the absent arm `?: undefined`, so a rebuilt literal or a spread of
    // an optional prop is a value the type admits. Every reader treats it as the same absence:
    // it cannot hide a second source, because a source is a value.
    expect(toSubmissionInput({ values: {} }, { overlay: OVERLAY, access: undefined })).toEqual({
      values: {},
      overlay: OVERLAY,
    });
    expect(toEvaluationInput({ values: {}, overlay: undefined, access: [] })).toEqual({
      values: {},
      access: [],
    });
  });
});

describe('SubmissionAuthority', () => {
  it('admits either access source alone, and refuses both at the type level', () => {
    expectTypeOf<{ overlay: AccessOverlay }>().toExtend<SubmissionAuthority>();
    expectTypeOf<{
      access: readonly AccessEntry[];
      lookup: LookupPort;
    }>().toExtend<SubmissionAuthority>();
    // The same rule `FormProviderProps` states: two answers cannot be reconciled, so the pair is
    // not a value a TypeScript host can build. The reader refuses the same call from JavaScript.
    expectTypeOf<{
      overlay: AccessOverlay;
      access: readonly AccessEntry[];
    }>().not.toExtend<SubmissionAuthority>();
    // `EvaluationInput` is the same `AccessSource` union, so the record door's input refuses the
    // pair in the type as well.
    expectTypeOf<{
      values: Readonly<Record<string, unknown>>;
      overlay: AccessOverlay;
      access: readonly AccessEntry[];
    }>().not.toExtend<EvaluationInput>();
    // An explicitly-undefined absent member is the same absence to every reader, so the
    // declaration admits the spelling a JavaScript caller writes and the readers accept.
    expectTypeOf<{
      overlay: AccessOverlay;
      access: undefined;
    }>().toExtend<SubmissionAuthority>();
    expectTypeOf<{
      access: readonly AccessEntry[];
      overlay: undefined;
    }>().toExtend<SubmissionAuthority>();
    // `values` is not an absence: the record travels in the body, so neither a record nor an
    // explicit undefined is an authority member.
    expectTypeOf<{ values: undefined }>().not.toExtend<SubmissionAuthority>();
    expectTypeOf<{
      values: Readonly<Record<string, unknown>>;
    }>().not.toExtend<SubmissionAuthority>();
  });
});

describe('toEvaluationEnv', () => {
  it.each([
    [{}, {}],
    [{ tier: 'server' }, { tier: 'server' }],
    [
      { tier: 'client', accessVersion: 0 },
      { tier: 'client', accessVersion: 0 },
    ],
    [{ accessVersion: 12 }, { accessVersion: 12 }],
    [{ capabilities: ['export', 'sign'] }, { capabilities: ['export', 'sign'] }],
    // `EvaluationEnv` declares `recordDate`, and a data-bound `in_set` resolves against it;
    // the reader must accept the member it declares, validated as a civil date.
    [{ recordDate: '2026-06-01' }, { recordDate: '2026-06-01' }],
    // Every member at once: the omissions above must not depend on the others being absent.
    [
      { tier: 'server', accessVersion: 3, capabilities: ['export'], recordDate: '2026-06-01' },
      { tier: 'server', accessVersion: 3, capabilities: ['export'], recordDate: '2026-06-01' },
    ],
  ])('reads %j', (document, expected) => {
    expect(toEvaluationEnv(document)).toEqual(expected);
  });

  it('carries the host’s table port into the environment untouched', () => {
    const env = toEvaluationEnv({ tier: 'server' }, PORT);
    expect(env.tier).toBe('server');
    // Identity, not shape: the evaluator reads the exact store the host holds, and the
    // outcome returns that same port rather than a copy it could not make.
    expect(env.lookup).toBe(PORT);
  });

  it.each(['contains', 'resolve', 'decide', 'decideKeys'] as const)(
    'refuses a port that does not implement %s, naming the member at the door',
    (member) => {
      // A JavaScript caller's port is a plain object until something calls it. A missing
      // member used to reach the first rule that resolved a table and fail there as
      // `port.resolve is not a function`, after this reader had called the environment ready.
      const partial: Record<string, unknown> = { ...PORT };
      delete partial[member];
      const error = refusal(() => toEvaluationEnv({}, partial as unknown as LookupPort));
      expect(error.code).toBe('ENGINE_ERROR');
      expect(error.path).toBe(`$.lookup.${member}`);
      expect(error.message).toContain(`must implement ${member}()`);
    },
  );

  it('refuses a columns capability that is not callable', () => {
    const error = refusal(() =>
      toEvaluationEnv({}, { ...PORT, columns: 'nope' } as unknown as LookupPort),
    );
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe('$.lookup.columns');
    expect(error.message).toContain('columns() as a function');
  });

  it('refuses a port that is not an object', () => {
    const error = refusal(() => toEvaluationEnv({}, 'nope' as unknown as LookupPort));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe('$.lookup');
    expect(error.message).toContain('a lookup port must be an object');
  });

  it('refuses a lookup member in the document, because a port is not a value', () => {
    const error = refusal(() => toEvaluationEnv({ lookup: PORT }));
    expect(error.path).toBe('$');
    expect(error.message).toContain('undeclared member "lookup"');
  });

  it.each<readonly [string, unknown, string, RegExp]>([
    ['a non-object environment', [], '$', /an evaluation environment must be an object/],
    ['an undeclared member', { tier: 'client', overlay: 1 }, '$', /undeclared member "overlay"/],
    ['an unknown tier', { tier: 'device' }, '$.tier', /tier must be "server" or "client"/],
    [
      'a fractional version',
      { accessVersion: 1.5 },
      '$.accessVersion',
      /accessVersion must be a safe integer/,
    ],
    [
      'a text version',
      { accessVersion: '1' },
      '$.accessVersion',
      /accessVersion must be a safe integer/,
    ],
    [
      'a version past the safe-integer ceiling',
      { accessVersion: 2 ** 53 },
      '$.accessVersion',
      /accessVersion must be a safe integer/,
    ],
    [
      'a negative version',
      { accessVersion: -1 },
      '$.accessVersion',
      /accessVersion must not be negative/,
    ],
    [
      'a non-text capability',
      { capabilities: [1] },
      '$.capabilities[0]',
      /a capability name must be text/,
    ],
    [
      'a non-list capability set',
      { capabilities: 'export' },
      '$.capabilities',
      /capabilities must be an array/,
    ],
    [
      'a non-text record date',
      { recordDate: 20_260_601 },
      '$.recordDate',
      /recordDate must be a string/,
    ],
    [
      'a non-canonical record date',
      { recordDate: '2026-6-1' },
      '$.recordDate',
      /not a plain date: 2026-6-1/,
    ],
    [
      'a record date with a time',
      { recordDate: '2026-06-01T00:00:00Z' },
      '$.recordDate',
      /not a plain date: 2026-06-01T00:00:00Z/,
    ],
    [
      'an impossible record date',
      { recordDate: '2026-02-30' },
      '$.recordDate',
      /not a civil date: 2026-02-30/,
    ],
  ])('refuses %s at its own path', (_case, document, path, detail) => {
    const error = refusal(() => toEvaluationEnv(document));
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe(path);
    expect(error.message).toMatch(detail);
  });
});
