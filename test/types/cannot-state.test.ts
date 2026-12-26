import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ComponentProps } from 'react';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import {
  asDecimalString,
  asWireDecimalString,
  assertNever,
  checkWrite,
  evaluateSubmission,
  moneyMinor,
  roundDecimal,
  submissionVerdict,
  tryDecimalString,
  tryEvaluateSubmission,
} from '@azx-pbc/axiom-runtime';
import type { AuthoredMessage } from '@azx-pbc/axiom-builder';
import type {
  AccessOverlay,
  AccessSource,
  AddressValue,
  CompiledExpression,
  CompiledSchema,
  Control,
  CoordinateValue,
  DecimalString,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  FormState,
  LookupPort,
  MoneyValue,
  PreOverrideDefaultEvidence,
  SubmissionAuthority,
  SubmissionDecision,
  WriteRefusal,
  WriteRefusalCode,
} from '@azx-pbc/axiom-runtime';
import type {
  FieldProps,
  FormProviderProps,
  PreviewCandidateDelta,
  PreviewFieldExplanation,
  PreviewReportFacts,
} from '@azx-pbc/axiom-react';
import type { ControlComponent, ControlComponents } from '@azx-pbc/axiom-web';
import { FormProvider, useField } from '@azx-pbc/axiom-react';

/**
 * The compile-time type-gate lane: the `@ts-expect-error` directives below are the pins, and
 * their compilation is the assertion. Each pin names one combination the public API exists to
 * refuse — the "cannot state" set published in `docs/architecture/boundaries.md` — so a refactor
 * that widens a union or an optional-property pair makes the directive unused and `pnpm
 * typecheck` fails on the absence of the error the pin expects. The assertions beside the pins
 * are the other half: a legal value of each shape must still typecheck and run, so a type that
 * became too narrow fails here as well.
 *
 * The untrusted submission document is the one door whose pin is on the *value's type* rather
 * than on a member: it arrives `unknown`, and a document the host has not narrowed states no
 * members at all, so there is nothing for the compiler to widen. What the compiler refuses is a
 * typed value that already carries the body and a host-only member — a stored projection, a
 * request the host merged its authority into — at the door itself, while the runtime refusal at
 * `$.<member>` still judges the unknown document a client sent.
 *
 * The lane also proves the other half of a door: a discriminated result narrows to the arm that
 * carries its members, an exhaustive `assertNever` fails when an arm is added, and a branded
 * primitive cannot be fabricated at a call site. Those are compile-time statements too — the
 * `expectTypeOf` assertions and the exhaustive switches below fail `pnpm typecheck` when a union
 * grows or a brand leaks.
 */

/** The minimal artifact, compiled through the public entry a host uses. */
function compiledArtifact(): CompiledSchema {
  const result = compile(
    JSON.stringify({
      schemaId: 's_types',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' }],
      messages: { 'field.note': { en: 'Note' } },
    }),
  );
  if (!result.ok) {
    throw new Error(`the lane's document did not compile: ${JSON.stringify(result.diagnostics)}`);
  }
  return result.schema;
}

/** The minimal standalone expression, compiled through the public entry a host uses. */
function compiledExpression(): CompiledExpression {
  const result = compileExpr('true', {});
  if (!result.ok) {
    throw new Error(`the lane's expression did not compile: ${JSON.stringify(result.diagnostics)}`);
  }
  return result.expression;
}

const overlay: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_only', rules: [] };
const artifact = compiledArtifact();
const expression = compiledExpression();
const lookup: LookupPort = {
  contains: (tableId) => ({ outcome: 'STALE', reason: 'missing_table', tableId }),
  resolve: (tableId) => ({ outcome: 'STALE', reason: 'missing_table', tableId }),
  decide: (tableId) => ({ outcome: 'STALE', reason: 'missing_table', tableId }),
  decideKeys: (tableId) => ({ outcome: 'STALE', reason: 'missing_table', tableId }),
};

/**
 * One verdict summarised by an exhaustive switch.
 *
 * The `default` arm is the proof rather than a fallback: `assertNever` accepts only `never`, so
 * a new arm on `SubmissionDecision` is a compile error here until its case is written. This is
 * the shape a host writes over the verdict, made executable by the lane.
 */
function verdictSummary(decision: SubmissionDecision): string {
  switch (decision.outcome) {
    case 'SUBMIT':
      return `SUBMIT:${String(decision.deferred)}:${String(Object.keys(decision.values).length)}`;
    case 'BLOCKED':
      return `BLOCKED:${String(decision.form.blockers.length)}`;
    case 'UNDETERMINED':
      return `UNDETERMINED:${String(decision.form.undeterminedChecks.length)}`;
    case 'REFUSED':
      return `REFUSED:${decision.refusal.code}`;
    default:
      return assertNever(decision);
  }
}

/** The same exhaustion over the four write-refusal codes. */
function writeRefusalSummary(refusal: WriteRefusal): string {
  switch (refusal.code) {
    case 'ACCESS_DENIED':
      return 'ACCESS_DENIED';
    case 'DISABLED':
      return 'DISABLED';
    case 'ROW_UNADDRESSABLE':
      return 'ROW_UNADDRESSABLE';
    case 'INVALID_VALUE':
      return 'INVALID_VALUE';
    default:
      return assertNever(refusal.code);
  }
}

describe('the public types refuse the combinations the API exists to refuse', () => {
  it('keeps one access source per evaluation input', () => {
    // @ts-expect-error an `EvaluationInput` states one access source: the overlay and the flattened projection answer the same question, so stating both is not a value
    const both: EvaluationInput = { values: {}, overlay, access: [] };
    // The legal arm still typechecks, so the pin pins the pair rather than the member.
    const oneSource: EvaluationInput = { values: {}, overlay };
    expect([both.overlay, oneSource.overlay]).toEqual([overlay, overlay]);
  });

  it('keeps one access source per submission authority', () => {
    // @ts-expect-error a `SubmissionAuthority` states one access source: the overlay and the flattened projection answer the same question, so stating both is not a value
    const both: SubmissionAuthority = { overlay, access: [] };
    const oneSource: SubmissionAuthority = { overlay };
    expect([both.overlay, oneSource.overlay]).toEqual([overlay, overlay]);
  });

  it('refuses a host-only member in the body at the type of `evaluateSubmission`', () => {
    // @ts-expect-error a submission body is the record alone: the overlay is host authority, never a member the client can state
    const refused = evaluateSubmission(artifact, { values: {}, overlay });
    expect(refused.outcome).toBe('refused');
    if (refused.outcome === 'evaluated')
      throw new Error('the body carrying host authority was accepted');
    expect(refused.refusal).toMatchObject({ code: 'ENGINE_ERROR', path: '$.overlay' });

    // A typed body that states only the record is still a body: the pin pins the pair.
    const typed: { readonly values: Readonly<Record<string, unknown>> } = { values: {} };
    expect(evaluateSubmission(artifact, typed).outcome).toBe('evaluated');
    // `never` cannot be present, so this closed body still states only the record.
    const closedTyped: {
      readonly values: Readonly<Record<string, unknown>>;
      readonly overlay?: never;
    } = { values: {} };
    expect(evaluateSubmission(artifact, closedTyped).outcome).toBe('evaluated');

    // Any one of the five host-only members is refused, not only the overlay: the guard reads
    // the tuple the runtime refusal reads.
    const withContext: { values: Record<string, unknown>; context: Record<string, unknown> } = {
      values: {},
      context: {},
    };
    // @ts-expect-error `context` is the host's answer about this submission, never a member of its body
    const alsoRefused = evaluateSubmission(artifact, withContext);
    expect(alsoRefused.outcome).toBe('refused');
    if (alsoRefused.outcome === 'evaluated')
      throw new Error('the body carrying host context was accepted');
    expect(alsoRefused.refusal.path).toBe('$.context');

    const withAccess: { values: Record<string, unknown>; access: readonly unknown[] } = {
      values: {},
      access: [],
    };
    // @ts-expect-error `access` is the host's resolved access projection, never a member of its body
    const accessRefused = evaluateSubmission(artifact, withAccess);
    expect(accessRefused.outcome).toBe('refused');
    if (accessRefused.outcome === 'evaluated')
      throw new Error('the body carrying host access was accepted');
    expect(accessRefused.refusal.path).toBe('$.access');

    const withRedacted: { values: Record<string, unknown>; redacted: readonly unknown[] } = {
      values: {},
      redacted: [],
    };
    // @ts-expect-error `redacted` is what the host withheld, never a member of its body
    const redactedRefused = evaluateSubmission(artifact, withRedacted);
    expect(redactedRefused.outcome).toBe('refused');
    if (redactedRefused.outcome === 'evaluated')
      throw new Error('the body carrying host redactions was accepted');
    expect(redactedRefused.refusal.path).toBe('$.redacted');

    const withSessionWrites: {
      values: Record<string, unknown>;
      sessionWrites: readonly unknown[];
    } = { values: {}, sessionWrites: [] };
    // @ts-expect-error `sessionWrites` is what the host's session wrote, never a member of its body
    const sessionWritesRefused = evaluateSubmission(artifact, withSessionWrites);
    expect(sessionWritesRefused.outcome).toBe('refused');
    if (sessionWritesRefused.outcome === 'evaluated')
      throw new Error('the body carrying host session writes was accepted');
    expect(sessionWritesRefused.refusal.path).toBe('$.sessionWrites');

    // An optional member may be present, so its type is not a closed body even when a particular
    // value omits it.
    const withOptionalOverlay: {
      values: Record<string, unknown>;
      overlay?: AccessOverlay;
    } = { values: {}, overlay };
    // @ts-expect-error an optional overlay may still be stated by the body, so the type is not the record alone
    const optionallyRefused = evaluateSubmission(artifact, withOptionalOverlay);
    expect(optionallyRefused.outcome).toBe('refused');
    if (optionallyRefused.outcome === 'evaluated')
      throw new Error('the optional host overlay was accepted');
    expect(optionallyRefused.refusal.path).toBe('$.overlay');

    const withUndefinedOverlay: { values: Record<string, unknown>; overlay?: undefined } = {
      values: {},
      overlay: undefined,
    };
    // @ts-expect-error an own `overlay: undefined` is still a host-only member the runtime refuses
    const undefinedRefused = evaluateSubmission(artifact, withUndefinedOverlay);
    expect(undefinedRefused.outcome).toBe('refused');
    if (undefinedRefused.outcome === 'evaluated')
      throw new Error('the own undefined host overlay was accepted');
    expect(undefinedRefused.refusal.path).toBe('$.overlay');

    // The distributive guard refuses a union when any arm states host authority.
    const withUnionedContext:
      | { values: Record<string, unknown> }
      | { values: Record<string, unknown>; context: Record<string, unknown> } = {
      values: {},
      context: {},
    };
    // @ts-expect-error one union arm states host context, so the union is not a submission body
    const unionRefused = evaluateSubmission(artifact, withUnionedContext);
    expect(unionRefused.outcome).toBe('refused');
    if (unionRefused.outcome === 'evaluated')
      throw new Error('the union carrying host context was accepted');
    expect(unionRefused.refusal.path).toBe('$.context');

    // The documented wire flow still passes an unknown body straight through.
    const body: unknown = { values: {} };
    const accepted = evaluateSubmission(artifact, body);
    expect(accepted.outcome).toBe('evaluated');

    // The limit of that pin, stated so it is executable rather than prose: a shape with a string
    // index signature collapses `keyof` to `string | number`, so the guard cannot see the
    // host-only member the same shape also declares by name and the call compiles. The runtime
    // refusal is what judges it, which is why this asserts the refusal rather than the type.
    const openWithNamedMember: {
      readonly values: Readonly<Record<string, unknown>>;
      readonly overlay: AccessOverlay;
      readonly [key: string]: unknown;
    } = { values: {}, overlay };
    const invisiblyRefused = evaluateSubmission(artifact, openWithNamedMember);
    expect(invisiblyRefused.outcome).toBe('refused');
    if (invisiblyRefused.outcome === 'evaluated')
      throw new Error('the open body carrying host authority was accepted');
    expect(invisiblyRefused.refusal.path).toBe('$.overlay');
  });

  it('gives tryEvaluateSubmission the same compile-time body and environment guards as evaluateSubmission', () => {
    // @ts-expect-error a submission body is the record alone: the overlay is host authority, never a member the client can state
    const refusedBody = tryEvaluateSubmission(artifact, { values: {}, overlay });
    expect(refusedBody.outcome).toBe('refused');
    if (refusedBody.outcome === 'evaluated') {
      throw new Error('the body carrying host authority was accepted');
    }
    expect(refusedBody.refusal).toMatchObject({ code: 'ENGINE_ERROR', path: '$.overlay' });

    // @ts-expect-error `lookup` is a host port, never a member of the submission environment
    const refusedEnv = tryEvaluateSubmission(artifact, { values: {} }, { lookup });
    expect(refusedEnv.outcome).toBe('refused');

    const typed: { readonly values: Readonly<Record<string, unknown>> } = { values: {} };
    expect(tryEvaluateSubmission(artifact, typed).outcome).toBe('evaluated');
    const body: unknown = { values: {} };
    expect(tryEvaluateSubmission(artifact, body).outcome).toBe('evaluated');

    expectTypeOf<Parameters<typeof tryEvaluateSubmission>[3]>().toEqualTypeOf<
      SubmissionAuthority | undefined
    >();
    expectTypeOf<Parameters<typeof tryEvaluateSubmission>[4]>().toEqualTypeOf<
      Parameters<typeof evaluateSubmission>[4]
    >();
    expectTypeOf<Parameters<typeof tryEvaluateSubmission>[5]>().toEqualTypeOf<
      Parameters<typeof evaluateSubmission>[5]
    >();
  });

  it('never admits a submission body at the authority of `evaluateSubmission`', () => {
    // The typed value a host holds after reading a stored projection or a merged request
    // carries the record and the host-only facts together. The authority is what only the
    // host states, so the same value is refused there — otherwise the untrusted document
    // would answer the question it is judged by.
    const inputFromTheWire: EvaluationInput = { values: {}, context: { customer: {} } };
    // @ts-expect-error the authority is never a submission body: a value carrying the record's `values` is not what only the host states
    const merged: SubmissionAuthority = inputFromTheWire;
    expect(merged).toBe(inputFromTheWire);

    // The pin lives at the door's own type, not at a local spelling.
    expectTypeOf<Parameters<typeof evaluateSubmission>[3]>().toEqualTypeOf<
      SubmissionAuthority | undefined
    >();
  });

  it('keeps the tier to the `client` | `server` pair', () => {
    // @ts-expect-error a tier is exactly `client` or `server`; no other string is one
    const outside: EvaluationEnv = { tier: 'admin' };
    // The legal arm still typechecks.
    const named: EvaluationEnv = { tier: 'server' };
    expect([outside.tier, named.tier]).toEqual(['admin', 'server']);
  });

  it('keeps an artifact to expression version 1', () => {
    // @ts-expect-error a schema artifact is compiled against expression version 1; no other version states one
    const widened: CompiledSchema = { ...artifact, exprVersion: 2 };
    // @ts-expect-error a standalone expression artifact is compiled against expression version 1; no other version states one
    const widenedExpression: CompiledExpression = { ...expression, exprVersion: 2 };
    // Both legal artifacts still typecheck as one.
    const asCompiled: CompiledSchema = artifact;
    const asCompiledExpression: CompiledExpression = expression;
    expect([
      widened.exprVersion,
      widenedExpression.exprVersion,
      asCompiled.exprVersion,
      asCompiledExpression.exprVersion,
    ]).toEqual([2, 2, 1, 1]);
  });

  it('keeps both engine doors to the declared lookup port', () => {
    // @ts-expect-error the evaluation environment's port is the declared `LookupPort`; a value missing its resolution members is not one
    const partial: EvaluationEnv = { lookup: {} };
    // @ts-expect-error the submission authority's port is the declared `LookupPort`; a value missing its resolution members is not one
    const partialAuthority: SubmissionAuthority = { lookup: {} };
    expect([partial.lookup, partialAuthority.lookup]).toEqual([{}, {}]);

    // A complete host port remains legal at both doors.
    const environment: EvaluationEnv = { lookup };
    const authority: SubmissionAuthority = { lookup };
    expect([environment.lookup, authority.lookup]).toEqual([lookup, lookup]);
  });

  it('keeps the provider to one access source', () => {
    // @ts-expect-error a `FormProvider` states one access source: the overlay and the flattened projection answer the same question, so stating both is not a value
    const both: FormProviderProps = {
      compiled: artifact,
      initialValues: {},
      overlay,
      access: [],
    };
    // The legal arm still typechecks.
    const oneSource: FormProviderProps = { compiled: artifact, initialValues: {}, overlay };
    expect([both.overlay, oneSource.overlay]).toEqual([overlay, overlay]);

    // The pin lives on the component's own props, not at a local spelling.
    expectTypeOf<ComponentProps<typeof FormProvider>>().toEqualTypeOf<FormProviderProps>();
  });

  it('compiles authored text, and refuses a parsed document at the call', () => {
    const text = JSON.stringify({
      schemaId: 's_types',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' }],
      messages: { 'field.note': { en: 'Note' } },
    });

    const compiled = compile(text);
    if (compiled.ok) {
      expectTypeOf(compiled.schema).toEqualTypeOf<CompiledSchema>();
      // The artifact arm states no diagnostics, and the refusal arm states no artifact: each
      // member exists only on the arm that can answer for it.
      expectTypeOf(compiled).not.toHaveProperty('diagnostics');
    } else {
      expectTypeOf(compiled).not.toHaveProperty('schema');
      expectTypeOf(compiled).toHaveProperty('diagnostics');
    }
    expect(compiled.ok).toBe(true);

    // @ts-expect-error `compile` reads authored text; a parsed document is not text it can ingest
    const fromObject = compile({ schemaId: 's_types' });
    expect(fromObject.ok).toBe(false);
    if (fromObject.ok) throw new Error('a parsed object was compiled as text');
    expect(fromObject.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');

    const parsed: unknown = JSON.parse(text);
    // @ts-expect-error an untrusted document is `unknown` until it is text; `compile` takes text
    const fromUnknown = compile(parsed);
    expect(fromUnknown.ok).toBe(false);
    if (fromUnknown.ok) throw new Error('an unknown document was compiled as text');
  });

  it('narrows the submission answer and refuses a parsed input at the body', () => {
    const accepted = evaluateSubmission(artifact, { values: {} });
    if (accepted.outcome === 'evaluated') {
      expectTypeOf(accepted.report).toEqualTypeOf<EvaluationReport>();
      expectTypeOf(accepted.readiness.verdict).toEqualTypeOf<
        'SUBMIT' | 'BLOCKED' | 'UNDETERMINED'
      >();
      expectTypeOf(accepted).not.toHaveProperty('refusal');
    } else {
      expectTypeOf(accepted).not.toHaveProperty('report');
      expectTypeOf(accepted).toHaveProperty('refusal');
    }
    expect(accepted.outcome).toBe('evaluated');

    // A stored projection is a value the host holds, not the untrusted body this door judges:
    // its type can state host authority, so the door refuses it even when the particular value
    // happens to state only `values` and `context`.
    const parsedInput: EvaluationInput = { values: {}, context: {} };
    // @ts-expect-error an `EvaluationInput` can state host authority, so it is not a submission body
    const refused = evaluateSubmission(artifact, parsedInput);
    expect(refused.outcome).toBe('refused');
    if (refused.outcome === 'evaluated')
      throw new Error('a parsed evaluation input crossed the body door');
    expect(refused.refusal.path).toBe('$.context');
  });

  it('states one access source or none, at every door that declares one', () => {
    expectTypeOf<EvaluationInput>().toExtend<AccessSource>();
    expectTypeOf<SubmissionAuthority>().toExtend<AccessSource>();
    expectTypeOf<FormProviderProps>().toExtend<AccessSource>();

    // Stating neither is legal and means the fail-closed `read_only` default.
    const noInputSource: EvaluationInput = { values: {} };
    const noAuthoritySource: SubmissionAuthority = {};
    const noProviderSource: FormProviderProps = { compiled: artifact, initialValues: {} };
    expect([noInputSource, noAuthoritySource, noProviderSource]).toHaveLength(3);
  });

  it('narrows the submission verdict and fails an unhandled arm', () => {
    expectTypeOf<SubmissionDecision['outcome']>().toEqualTypeOf<
      'SUBMIT' | 'BLOCKED' | 'UNDETERMINED' | 'REFUSED'
    >();

    const decision = submissionVerdict(artifact, { values: {} });
    if (decision.outcome === 'SUBMIT') {
      expectTypeOf(decision).toHaveProperty('values');
      expectTypeOf(decision).toHaveProperty('deferred');
      expectTypeOf(decision).not.toHaveProperty('refusal');
    } else if (decision.outcome === 'BLOCKED') {
      // `BLOCKED` carries the form that names every decided cause, and no projection: a blocked
      // record has nothing to submit.
      expectTypeOf(decision.form).toEqualTypeOf<FormState>();
      expectTypeOf(decision).not.toHaveProperty('values');
    } else if (decision.outcome === 'UNDETERMINED') {
      expectTypeOf(decision.form).toEqualTypeOf<FormState>();
      expectTypeOf(decision).not.toHaveProperty('values');
    } else {
      expectTypeOf(decision).toHaveProperty('refusal');
      expectTypeOf(decision).not.toHaveProperty('form');
    }

    // The exhaustive switch in `verdictSummary` is the compile-time proof; this proves the
    // reviewed document still reaches the arm its value states.
    expect(verdictSummary(decision).startsWith('SUBMIT:')).toBe(true);
  });

  it('keys the control slot map to the closed control vocabulary', () => {
    // A host's adapter is one component per control, keyed by the union the artifact may
    // declare. The key equality refuses a missing or widened slot; the assignment separately
    // proves that a complete host adapter remains valid. The renderer's indexed access also
    // refuses a `Control` with no slot.
    expectTypeOf<keyof ControlComponents>().toEqualTypeOf<Control | 'signature' | 'media'>();
    expectTypeOf<Readonly<Record<Control, ControlComponent>>>().toExtend<ControlComponents>();

    // The two capture hints are slots too, and nothing else is: a key outside that set must be
    // an excess-property error, or the renderer would accept a slot it never reads.
    const widened: ControlComponents = {
      text: () => null,
      signature: () => null,
      // @ts-expect-error `ControlComponents` states one key per control plus the two capture hints; an undeclared key is not a slot
      not_a_control: () => null,
    };
    // The object exists so the directive has a home; its compile-time rejection is the assertion.
    expect(widened.text).toBeTypeOf('function');
  });

  it('keeps the decimal brand and the money value apart', () => {
    // @ts-expect-error a `DecimalString` has an invariant; arbitrary text is not one
    const fabricated: DecimalString = '1.5';
    // @ts-expect-error a computed `string` is not a `DecimalString` either; only the constructor is
    const computed: DecimalString = String('1.5');
    const built = asDecimalString('1.5');
    const wire = asWireDecimalString('1.5', '$.values.f_amount');
    const parsed = tryDecimalString('1.5');
    expect([fabricated, computed, built, wire, parsed]).toEqual([
      '1.5',
      '1.5',
      '1.5',
      '1.5',
      '1.5',
    ]);

    const money: MoneyValue = { minor: '150', currency: 'USD', scale: 2 };
    // @ts-expect-error a money value is an object; it is not canonical decimal text
    const asDecimal: DecimalString = money;
    // @ts-expect-error canonical decimal text is not a money value
    const asMoney: MoneyValue = built;
    expect([asDecimal, asMoney]).toEqual([money, built]);

    expectTypeOf<DecimalString>().not.toExtend<MoneyValue>();
    expectTypeOf<MoneyValue>().not.toExtend<DecimalString>();
    expectTypeOf<Parameters<typeof moneyMinor>[0]>().toEqualTypeOf<MoneyValue>();
    expectTypeOf<Parameters<typeof roundDecimal>[0]>().toEqualTypeOf<DecimalString>();

    // Both swaps are refused at the type and by the runtime: neither function coerces one
    // value into the other.
    // @ts-expect-error a money value cannot be rounded as decimal text
    expect(() => roundDecimal(money, 0, 'half_up')).toThrow();
    // @ts-expect-error decimal text cannot be read as a money value
    expect(() => moneyMinor(built)).toThrow();
  });

  it('tags a refused write and narrows every code', () => {
    expectTypeOf(checkWrite).returns.toEqualTypeOf<WriteRefusal | undefined>();
    expectTypeOf<WriteRefusalCode>().toEqualTypeOf<
      'ACCESS_DENIED' | 'DISABLED' | 'ROW_UNADDRESSABLE' | 'INVALID_VALUE'
    >();

    const permitted = checkWrite({
      ref: { fieldId: 'f_note' },
      origin: 'user',
      access: 'read_write',
      enabled: true,
      primitive: 'string',
      item: false,
      changed: true,
    });
    expect(permitted).toBeUndefined();

    const refused = checkWrite({
      ref: { fieldId: 'f_note' },
      origin: 'user',
      access: 'read_only',
      enabled: true,
      primitive: 'string',
      item: false,
      changed: true,
    });
    expect(refused?.outcome).toBe('refused');
    if (refused === undefined) throw new Error('a read_only user write was permitted');
    expectTypeOf(refused.outcome).toEqualTypeOf<'refused'>();
    expectTypeOf(refused.code).toEqualTypeOf<WriteRefusalCode>();
    expect(writeRefusalSummary(refused)).toBe('ACCESS_DENIED');
  });

  it('keeps the provider to access sources, with no review or submit mode', () => {
    // The provider has no `mode` and no `onSubmit`: submission is `useForm().handleSubmit`, and
    // the only discriminated choice on the props is the access source. These pins state the
    // union that exists rather than a review arm the package never shipped.
    expectTypeOf<FormProviderProps>().not.toHaveProperty('onSubmit');
    expectTypeOf<FormProviderProps>().not.toHaveProperty('mode');

    const withSubmit: FormProviderProps = {
      compiled: artifact,
      initialValues: {},
      // @ts-expect-error a submit handler is not a provider prop; it belongs to `useForm()`
      onSubmit: () => undefined,
    };
    const withMode: FormProviderProps = {
      compiled: artifact,
      initialValues: {},
      // @ts-expect-error a review mode is not a provider prop; the access source is the only mode
      mode: 'review',
    };
    expect([withSubmit, withMode]).toHaveLength(2);
  });

  it('still accepts a row key for any field at the type level, as the recorded limit says', () => {
    // `docs/integration/adoption-limits.md` records this: the runtime refuses a row key on a
    // field that holds no rows, but the untyped declaration cannot know which field an id names —
    // the artifact is runtime data. The honest pin is the accepted type; an `@ts-expect-error`
    // here would assert a refusal the compiler does not make. The typed door added beside it
    // (`useField(def, id)`) is the one that does refuse the pairing, and it is pinned in
    // `typed-bindings.test.tsx`; this assignment states that the untyped door is still present
    // with its original shape.
    const untyped: (fieldId: string, rowKey?: string | number) => FieldProps = useField;
    expect(untyped).toBe(useField);
  });

  it('still rejects explicit undefined on never guards and canonical wire/artifact shapes', () => {
    // @ts-expect-error `SubmissionAuthority.values` is `never`: even explicit `undefined` is rejected
    const authorityWithUndefinedValues: SubmissionAuthority = { values: undefined };

    // @ts-expect-error `AuthoredMessage` forbids `key` on the `{ text }` arm even when `undefined`
    const textMessageWithUndefinedKey: AuthoredMessage = { text: 'a', key: undefined };
    // @ts-expect-error `AuthoredMessage` forbids `text` on the `{ key }` arm even when `undefined`
    const keyMessageWithUndefinedText: AuthoredMessage = { key: 'k', text: undefined };

    // @ts-expect-error `evaluateSubmission` refuses `{ lookup }` on `env`; lookup belongs on `authority`
    const evalWithEnvLookup = evaluateSubmission(artifact, { values: {} }, { lookup });
    // @ts-expect-error `submissionVerdict` refuses `{ lookup }` on `env`; lookup belongs on `authority`
    const verdictWithEnvLookup = submissionVerdict(artifact, { values: {} }, { lookup });

    // @ts-expect-error canonical `AddressValue` optional members reject explicit `undefined`
    const badAddress: AddressValue = {
      line1: '12 Main St',
      line2: undefined,
      city: 'Austin',
      country: 'US',
    };
    // @ts-expect-error canonical `CoordinateValue` optional members reject explicit `undefined`
    const badCoordinate: CoordinateValue = {
      latitude: '51.5',
      longitude: '-0.12',
      accuracy: undefined,
    };
    // @ts-expect-error canonical `CompiledSchema` optional members reject explicit `undefined`
    const badSchema: CompiledSchema = {
      ...artifact,
      producerVersion: undefined,
    };

    // @ts-expect-error `DraftSessionReport` `never` guards reject explicit `undefined`
    const badDraftReport: Partial<PreviewReportFacts> = {
      behaviorHash: undefined,
      reportHash: undefined,
    };
    // @ts-expect-error `DraftSessionCandidateDelta` `never` guards reject explicit `undefined`
    const badDraftDelta: Partial<PreviewCandidateDelta> = {
      baseReportHash: undefined,
      candidateReportHash: undefined,
    };
    // @ts-expect-error `DraftSessionExplanation` `never` guards reject explicit `undefined`
    const badDraftExplanation: Partial<PreviewFieldExplanation> = {
      reportHash: undefined,
      behaviorHash: undefined,
    };

    expect(evalWithEnvLookup.outcome).toBe('refused');
    expect(verdictWithEnvLookup.outcome).toBe('REFUSED');
    expect([
      authorityWithUndefinedValues,
      textMessageWithUndefinedKey,
      keyMessageWithUndefinedText,
      badAddress,
      badCoordinate,
      badSchema,
      badDraftReport,
      badDraftDelta,
      badDraftExplanation,
    ]).toHaveLength(9);
  });

  it('refuses a DEFERRED status on an absent pre-override default evidence entry', () => {
    const base = {
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
    } as const;

    const impossible: PreOverrideDefaultEvidence = {
      ...base,
      outcome: 'undetermined',
      status: 'DEFERRED',
      // @ts-expect-error an absent pre-override default is always UNKNOWN, never DEFERRED
      reason: 'absent',
    };

    const absentUnknown: PreOverrideDefaultEvidence = {
      ...base,
      outcome: 'undetermined',
      status: 'UNKNOWN',
      reason: 'absent',
    };
    const sentinelUnknown: PreOverrideDefaultEvidence = {
      ...base,
      outcome: 'undetermined',
      status: 'UNKNOWN',
      reason: 'sentinel',
    };
    const sentinelDeferred: PreOverrideDefaultEvidence = {
      ...base,
      outcome: 'undetermined',
      status: 'DEFERRED',
      reason: 'sentinel',
    };
    const errorUnknown: PreOverrideDefaultEvidence = {
      ...base,
      outcome: 'undetermined',
      status: 'UNKNOWN',
      reason: 'error',
      code: 'ENGINE_ERROR',
    };

    expectTypeOf<
      Extract<PreOverrideDefaultEvidence, { readonly reason: 'absent' }>['status']
    >().toEqualTypeOf<'UNKNOWN'>();
    expectTypeOf<
      Extract<PreOverrideDefaultEvidence, { readonly reason: 'sentinel' }>['status']
    >().toEqualTypeOf<'UNKNOWN' | 'DEFERRED'>();
    expect([
      impossible,
      absentUnknown,
      sentinelUnknown,
      sentinelDeferred,
      errorUnknown,
    ]).toHaveLength(5);
  });
});
