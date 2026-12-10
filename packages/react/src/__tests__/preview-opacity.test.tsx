// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { canonicalHashOwned } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  ArtifactShape,
  CompiledMessage,
  CompiledSchema,
  ExprNode,
  TypedArtifact,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  PreviewFormProvider,
  useField,
  useForm,
  useFormState,
  useSchema,
} from '@azx-pbc/axiom-react';
import type { FieldProps, FormHandle, FormSummary, WriteProposal } from '@azx-pbc/axiom-react';
import { previewSource } from '../../../../test/support/preview-source.js';
import { describePreviewContract } from '../../../../test/support/preview-contract.js';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';
import {
  evidenceOf,
  PRE_OVERRIDE_ACCESS,
  PRE_OVERRIDE_SCHEMA,
  PRE_OVERRIDE_VALUES,
  ruleEntryOf,
} from './pre-override-fixture.js';

afterEach(cleanup);

/**
 * The opacity a preview owes its host: a draft is not a build.
 *
 * No `CompiledSchema` is reachable, and the four doors that answer with a sealed report (the
 * read-only report, a proposal's candidate and delta, a staged write's proposal and a binding's
 * explanation) state neither `reportHash` nor `behaviorHash`. Each assertion reads the runtime
 * object, because the guarantee is about what reaches the host, not about what a type says.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const atLeast = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [left, right],
});
const literal = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const plain = (source: string): CompiledMessage => ({
  source,
  locale: 'en',
  nodes: [{ kind: 'content', value: source }],
});

/** A draft whose selection can add a blocker offering an alternative, so a write stages. */
const STAGED_SCHEMA: CompiledSchema = {
  schemaId: 'react_preview_staged_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_cores', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_plan',
      primitive: 'string',
      control: 'select',
      options: [
        {
          code: 'gold',
          labelKey: 'm.gold',
          availableWhen: atLeast(path('f_cores'), integer(8)),
          unavailableMessageKey: 'm.reason',
          suggests: [
            {
              labelKey: 'm.alt.gold',
              operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: literal('bronze') }],
            },
          ],
        },
        { code: 'bronze', labelKey: 'm.bronze' },
      ],
    },
  ],
  messages: {
    'm.gold': { en: plain('Gold') },
    'm.bronze': { en: plain('Bronze') },
    'm.reason': { en: plain('Not enough cores') },
    'm.alt.gold': { en: plain('Use bronze') },
  },
};

const STAGED_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_cores', access: 'read_write' },
  { fieldId: 'f_plan', access: 'read_write' },
];

interface Recorder {
  readonly handles: Map<string, FormHandle>;
  readonly fields: Map<string, FieldProps>;
  readonly summaries: Map<string, FormSummary>;
  readonly staged: WriteProposal[];
}

function createRecorder(): Recorder {
  return {
    handles: new Map(),
    fields: new Map(),
    summaries: new Map(),
    staged: [],
  };
}

function FieldObserver({
  record,
  fieldId,
}: {
  readonly record: Recorder;
  readonly fieldId: string;
}): ReactElement {
  const form = useForm();
  record.handles.set('form', form);
  record.summaries.set('current', useFormState());
  record.fields.set(fieldId, useField(fieldId));
  return <span data-testid={fieldId} />;
}

function SchemaObserver(): ReactElement {
  useSchema();
  return <span />;
}

function TypedObserver(): ReactElement {
  const definition: TypedArtifact<ArtifactShape> = ADVANCED_SCHEMA;
  useField(definition, 'f_line');
  return <span />;
}

function handleOf(record: Recorder): FormHandle {
  const handle = record.handles.get('form');
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

/** A draft whose one default is displaced by an active companion override. */
function EvidenceMount({ record }: { readonly record: Recorder }): ReactElement {
  return (
    <PreviewFormProvider
      preview={previewSource(PRE_OVERRIDE_SCHEMA)}
      initialValues={PRE_OVERRIDE_VALUES}
      access={PRE_OVERRIDE_ACCESS}
      idPrefix="draft-evidence"
    >
      <FieldObserver record={record} fieldId="f_total" />
    </PreviewFormProvider>
  );
}

function summaryOf(record: Recorder): FormSummary {
  const summary = record.summaries.get('current');
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

/** Reads a member the runtime object must not expose, without naming it in a type it lacks. */
function carries(value: object, member: string): boolean {
  return member in value;
}

interface MountProps {
  readonly record: Recorder;
  readonly sourceHash?: string;
  readonly onWriteProposed?: (proposal: WriteProposal) => void;
  readonly staged?: boolean;
}

function Mount({ record, sourceHash, onWriteProposed, staged = false }: MountProps): ReactElement {
  const schema = staged ? STAGED_SCHEMA : ADVANCED_SCHEMA;
  const values: Readonly<Record<string, WireValue>> = staged
    ? { f_cores: 2, f_plan: 'bronze' }
    : ADVANCED_VALUES;
  return (
    <PreviewFormProvider
      preview={previewSource(schema, sourceHash === undefined ? {} : { sourceHash })}
      initialValues={values}
      access={staged ? STAGED_ACCESS : ADVANCED_ACCESS}
      idPrefix="draft"
      {...(onWriteProposed === undefined ? {} : { onWriteProposed })}
    >
      <FieldObserver record={record} fieldId={staged ? 'f_plan' : 'f_line'} />
    </PreviewFormProvider>
  );
}

describe('a preview session withholds the deployment', () => {
  it('refuses useSchema rather than handing back the draft’s artifact', () => {
    expect(() =>
      render(
        <PreviewFormProvider
          preview={previewSource(ADVANCED_SCHEMA)}
          initialValues={ADVANCED_VALUES}
          access={ADVANCED_ACCESS}
          idPrefix="draft"
        >
          <SchemaObserver />
        </PreviewFormProvider>,
      ),
    ).toThrow(/useSchema needs a compiled artifact, which a preview session withholds/);
  });

  it('refuses a typed binding rather than comparing against a missing artifact', () => {
    expect(() =>
      render(
        <PreviewFormProvider
          preview={previewSource(ADVANCED_SCHEMA)}
          initialValues={ADVANCED_VALUES}
          access={ADVANCED_ACCESS}
          idPrefix="draft"
        >
          <TypedObserver />
        </PreviewFormProvider>,
      ),
    ).toThrow(/useField needs a compiled artifact, which a preview session withholds/);
  });

  it('states a report, a summary and an explanation without either digest', () => {
    const record = createRecorder();
    render(<Mount record={record} />);

    const report = handleOf(record).getReport();
    expect(carries(report, 'reportHash')).toBe(false);
    expect(carries(report, 'behaviorHash')).toBe(false);
    expect(report.rules.map((rule) => rule.ruleId)).toContain('r_line_minimum');

    const summary = summaryOf(record);
    expect(carries(summary, 'reportHash')).toBe(false);
    expect(carries(summary, 'behaviorHash')).toBe(false);

    const explanation = handleOf(record).explainField('f_line');
    expect(carries(explanation, 'reportHash')).toBe(false);
    expect(carries(explanation, 'behaviorHash')).toBe(false);
    expect(explanation.fieldId).toBe('f_line');
  });

  it('forwards the pre-override option while still withholding both digests', () => {
    const record = createRecorder();
    render(<EvidenceMount record={record} />);

    const explanation = handleOf(record).explainField('f_total', undefined, {
      includePreOverrideDefaults: true,
    });
    expect(carries(explanation, 'reportHash')).toBe(false);
    expect(carries(explanation, 'behaviorHash')).toBe(false);
    expect(evidenceOf(explanation, 'r_total')).toEqual({
      ruleId: 'r_total',
      targetFieldId: 'f_total',
      overrideFieldId: 'f_override',
      overridden: true,
      outcome: 'value',
      value: 20,
      canonicalDigest: canonicalHashOwned(20),
    });
    // The option is what asks for evidence; the commit runs neither overridden expression.
    const plainRule = ruleEntryOf(handleOf(record).explainField('f_total'), 'r_total');
    expect(Object.hasOwn(plainRule, 'preOverrideDefault')).toBe(false);
  });

  it('states a proposal without either report digest and commits the derived change set', () => {
    const record = createRecorder();
    render(<Mount record={record} />);

    const proposed = handleOf(record).propose([
      { kind: 'value', ref: { fieldId: 'f_line' }, value: '12', origin: 'user' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error(`refused: ${proposed.code}`);
    expect(carries(proposed.candidate.report, 'reportHash')).toBe(false);
    expect(carries(proposed.candidate.report, 'behaviorHash')).toBe(false);
    expect(carries(proposed.candidate.form.report, 'reportHash')).toBe(false);
    expect(carries(proposed.candidate.form.report, 'behaviorHash')).toBe(false);
    expect(carries(proposed.delta, 'baseReportHash')).toBe(false);
    expect(carries(proposed.delta, 'candidateReportHash')).toBe(false);

    act(() => {
      handleOf(record).applyProposal(proposed);
    });
    expect(handleOf(record).getValues()['f_line']).toBe('12');

    const declined = handleOf(record).propose([
      { kind: 'value', ref: { fieldId: 'f_line' }, value: '13', origin: 'user' },
    ]);
    if (declined.outcome !== 'proposed') throw new Error(`refused: ${declined.code}`);
    act(() => {
      handleOf(record).discardProposal(declined);
    });
    expect(handleOf(record).getValues()['f_line']).toBe('12');
  });

  it('stages a suggestion-bearing write as a proposal that states no digest', () => {
    const record = createRecorder();
    render(
      <Mount
        record={record}
        staged
        onWriteProposed={(proposal) => {
          record.staged.push(proposal);
        }}
      />,
    );

    act(() => {
      record.fields.get('f_plan')?.setValue('gold');
    });

    expect(record.staged).toHaveLength(1);
    const [staged] = record.staged;
    if (staged === undefined) throw new Error('the write never staged');
    expect(staged.binding.fieldId).toBe('f_plan');
    expect(carries(staged.candidate.report, 'reportHash')).toBe(false);
    expect(carries(staged.candidate.report, 'behaviorHash')).toBe(false);
    expect(carries(staged.candidate.form.report, 'reportHash')).toBe(false);
    expect(carries(staged.candidate.form.report, 'behaviorHash')).toBe(false);
    expect(carries(staged.delta, 'baseReportHash')).toBe(false);
    expect(carries(staged.delta, 'candidateReportHash')).toBe(false);
    // The staged write is answerable: applying it installs exactly the state it showed.
    expect(handleOf(record).getValues()['f_plan']).toBe('bronze');
    act(() => {
      handleOf(record).applyProposal(staged);
    });
    expect(handleOf(record).getValues()['f_plan']).toBe('gold');
  });

  it('refuses a swap to a different draft and accepts a rebuild of the same one', () => {
    const record = createRecorder();
    const { rerender } = render(<Mount record={record} sourceHash="draft:a" />);

    // A new handle over the same draft and datasets is the same session.
    rerender(<Mount record={record} sourceHash="draft:a" />);
    expect(handleOf(record).getValues()['f_line']).toBe('4');

    expect(() => {
      rerender(<Mount record={record} sourceHash="draft:b" />);
    }).toThrow(/different preview draft; mount a new provider \(a new key\)/);
  });

  it('offers no door that returns the draft’s artifact', () => {
    const record = createRecorder();
    render(<Mount record={record} />);
    const handle = handleOf(record);
    for (const member of ['schema', 'compiled', 'artifact', 'getSchema', 'getCompiled']) {
      expect(carries(handle, member)).toBe(false);
    }
    const explanation = handle.inspectFieldDeps('f_line');
    expect(explanation.fieldId).toBe('f_line');
  });
});

// The one executable contract every preview producer states, run here against the runtime
// stand-in this package's own suites mount. The builder runs the same suite over the handle its
// `compilePreview` opens, so the two narrowing implementations cannot drift apart silently.
describePreviewContract('the runtime stand-in', () => {
  const source = previewSource(STAGED_SCHEMA);
  return {
    openEngine: () =>
      source.createPreviewEngine({
        input: {
          values: { f_cores: 2, f_plan: 'bronze' },
          access: STAGED_ACCESS,
        },
      }),
    fieldId: 'f_plan',
    operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'user' }],
  };
});
