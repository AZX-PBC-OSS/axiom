// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { canonicalHashOwned } from '@azx-pbc/axiom-runtime';
import type { ArtifactShape } from '@azx-pbc/axiom-runtime';
import { FormProvider, PreviewFormProvider, useForm } from '@azx-pbc/axiom-react';
import type {
  FormHandle,
  PreviewCandidateDelta,
  PreviewFieldExplanation,
  PreviewReportFacts,
  SessionExplanation,
  SessionReport,
  TypedFormHandle,
} from '@azx-pbc/axiom-react';
import { previewSource } from '../../../../test/support/preview-source.js';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';
import {
  evidenceOf,
  PRE_OVERRIDE_ACCESS,
  PRE_OVERRIDE_SCHEMA,
  PRE_OVERRIDE_VALUES,
} from './pre-override-fixture.js';

afterEach(cleanup);

/**
 * What a compiled session states about its deployment, and what a draft withholds.
 *
 * The two are separate types rather than one optional-digest shape: a build's report, delta and
 * audit trail carry both digests as required strings, and a draft's carry neither, so a host that
 * needs a digest narrows once and a host that must not read one cannot. The runtime assertions
 * read the objects a host receives; the `expectTypeOf` assertions pin the declarations that make
 * the narrowing total.
 */

/** Records the session's handle, which is one stable object for the life of the provider. */
function HandleRecorder({
  onHandle,
}: {
  readonly onHandle: (handle: FormHandle) => void;
}): ReactElement {
  onHandle(useForm());
  return <span />;
}

function handleOf(handles: readonly FormHandle[]): FormHandle {
  const handle = handles.at(-1);
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

describe('a compiled session states its deployment digests', () => {
  it('carries both digests on the report, a delta and an audit trail', () => {
    const handles: FormHandle[] = [];
    render(
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS} idPrefix="c">
        <HandleRecorder onHandle={(handle) => handles.push(handle)} />
      </FormProvider>,
    );

    const report = handleOf(handles).getReport();
    // The narrowed arm is the one whose digests are `string`, not `string | undefined`: the
    // draft arm states them as `never`, so one member guard is the whole narrowing.
    if (report.reportHash === undefined) throw new Error('a compiled report states a digest');
    if (report.behaviorHash === undefined) throw new Error('a compiled report states behaviour');
    expectTypeOf(report.reportHash).toEqualTypeOf<string>();
    expectTypeOf(report.behaviorHash).toEqualTypeOf<string>();
    expect(report.reportHash.length).toBeGreaterThan(0);
    expect(report.behaviorHash.length).toBeGreaterThan(0);

    const explanation = handleOf(handles).explainField('f_a');
    if (explanation.reportHash === undefined) throw new Error('a compiled trail states a digest');
    if (explanation.behaviorHash === undefined)
      throw new Error('a compiled trail states behaviour');
    expectTypeOf(explanation.reportHash).toEqualTypeOf<string>();
    expectTypeOf(explanation.behaviorHash).toEqualTypeOf<string>();

    const proposal = handleOf(handles).propose([
      { kind: 'value', ref: { fieldId: 'f_a' }, value: '5', origin: 'user' },
    ]);
    if (proposal.outcome !== 'proposed') throw new Error(`refused: ${proposal.code}`);
    const delta = proposal.delta;
    if (delta.baseReportHash === undefined || delta.candidateReportHash === undefined) {
      throw new Error('a compiled delta states both report digests');
    }
    expectTypeOf(delta.baseReportHash).toEqualTypeOf<string>();
    expectTypeOf(delta.candidateReportHash).toEqualTypeOf<string>();
    expect(delta.candidateReportHash).not.toBe(delta.baseReportHash);

    expectTypeOf<SessionReport['reportHash']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<SessionExplanation['behaviorHash']>().toEqualTypeOf<string | undefined>();
  });
});

describe('a preview session withholds both digests', () => {
  it('states a report, a delta and an audit trail with neither member', () => {
    const handles: FormHandle[] = [];
    render(
      <PreviewFormProvider
        preview={previewSource(SCHEMA)}
        initialValues={INITIAL_VALUES}
        access={ACCESS}
        idPrefix="p"
      >
        <HandleRecorder onHandle={(handle) => handles.push(handle)} />
      </PreviewFormProvider>,
    );

    const report = handleOf(handles).getReport();
    expect(Object.hasOwn(report, 'reportHash')).toBe(false);
    expect(Object.hasOwn(report, 'behaviorHash')).toBe(false);

    const explanation = handleOf(handles).explainField('f_a');
    expect(Object.hasOwn(explanation, 'reportHash')).toBe(false);
    expect(Object.hasOwn(explanation, 'behaviorHash')).toBe(false);

    const proposal = handleOf(handles).propose([
      { kind: 'value', ref: { fieldId: 'f_a' }, value: '5', origin: 'user' },
    ]);
    if (proposal.outcome !== 'proposed') throw new Error(`refused: ${proposal.code}`);
    expect(Object.hasOwn(proposal.delta, 'baseReportHash')).toBe(false);
    expect(Object.hasOwn(proposal.delta, 'candidateReportHash')).toBe(false);

    act(() => {
      handleOf(handles).applyProposal(proposal);
    });
    expect(handleOf(handles).getValues()['f_a']).toBe('5');

    // A draft's report type states neither digest as a readable value, so no consumer can read
    // one as a `string` from a session that does not state it.
    expectTypeOf<PreviewReportFacts['reportHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<PreviewReportFacts['behaviorHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<PreviewCandidateDelta['baseReportHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<PreviewCandidateDelta['candidateReportHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<PreviewFieldExplanation['reportHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<PreviewFieldExplanation['behaviorHash']>().toEqualTypeOf<undefined>();
  });
});

/** Records the typed handle a compiled provider exposes. */
function TypedHandleRecorder({
  onHandle,
}: {
  readonly onHandle: (handle: TypedFormHandle<ArtifactShape>) => void;
}): ReactElement {
  onHandle(useForm(PRE_OVERRIDE_SCHEMA));
  return <span />;
}

describe('a compiled provider forwards the pre-override explanation option', () => {
  it('states the evidence the typed handle asks for and still states both digests', () => {
    const handles: TypedFormHandle<ArtifactShape>[] = [];
    render(
      <FormProvider
        compiled={PRE_OVERRIDE_SCHEMA}
        initialValues={PRE_OVERRIDE_VALUES}
        access={PRE_OVERRIDE_ACCESS}
        idPrefix="evidence"
      >
        <TypedHandleRecorder onHandle={(handle) => handles.push(handle)} />
      </FormProvider>,
    );
    const handle = handles.at(-1);
    if (handle === undefined) throw new Error('the handle never rendered');

    const explanation = handle.explainField('f_total', undefined, {
      includePreOverrideDefaults: true,
    });
    expect(evidenceOf(explanation, 'r_total')).toEqual({
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: 20,
      canonicalDigest: canonicalHashOwned(20),
    });
    // A compiled session's explanation still carries the exact deployment digests the option does
    // not touch.
    const report = handle.getReport();
    if (report.reportHash === undefined) throw new Error('a compiled report states a digest');
    if (report.behaviorHash === undefined) throw new Error('a compiled report states behaviour');
    if (explanation.reportHash === undefined) throw new Error('a compiled trail states a digest');
    if (explanation.behaviorHash === undefined)
      throw new Error('a compiled trail states behaviour');
    expect(explanation.reportHash).toBe(report.reportHash);
    expect(explanation.behaviorHash).toBe(report.behaviorHash);
    expectTypeOf<TypedFormHandle<ArtifactShape>['explainField']>().toEqualTypeOf<
      FormHandle['explainField']
    >();
  });
});
