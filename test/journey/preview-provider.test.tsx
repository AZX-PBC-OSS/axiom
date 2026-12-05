// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CompiledSchema,
  LookupTableDocument,
  OptionPage,
  StoredSignature,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  AxiomError,
  canonicalHash,
  canonicalizeDecimalText,
  toCoordinateValue,
  toWireValue,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import { exportSubmission } from '@azx-pbc/axiom-runtime/evaluate';
import { MemoryLookupStore, parseLookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';
import {
  FormProvider,
  PreviewFormProvider,
  seededIdFactory,
  useAsyncOptions,
  useFormatMessage,
  useLayout,
  useForm,
  useFormState,
  useFormValueDisplay,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  AsyncOptionList,
  FormHandle,
  FormSummary,
  OptionRequest,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import { ErrorSummary, RenderedForm, WizardCheckpoints } from '@azx-pbc/axiom-web';
import { previewSource } from '../support/preview-source.js';

afterEach(cleanup);

/**
 * The assembled system, mounted the way a host mounts it.
 *
 * Every package import goes through a built `dist` door: the runtime's root, `./lookup` and
 * `./evaluate` entries, `@azx-pbc/axiom-react`, and the reference web renderer. The draft handle
 * the preview mounts over is the shared `PreviewFormSource` producer stand-in under `test/support/`,
 * the same one the package-internal preview suites mount: it is built from runtime primitives
 * alone, which is the contract an authoring tool satisfies, so no compiler, no artifact and no
 * deployment digest ever reaches the React layer.
 */

const MESSAGES: Readonly<Record<string, string>> = {
  'step.details': 'Where it is',
  'step.secret': 'Private details',
  'field.reference': 'Reference',
  'field.zone': 'Zone',
  'field.secret': 'Secret note',
  'field.signed': 'Signed value',
  'validate.reference_required': 'Enter a reference.',
};

function translate(key: string): string {
  return MESSAGES[key] ?? key;
}

const ZONE_TABLE: LookupTableDocument = {
  tableId: 't_zones',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'zone', primitive: 'string', role: 'output' },
  ],
  rows: [{ rowId: 'row_nsw', key: ['nsw'], output: { zone: 'Australia/Sydney' } }],
};

/** The stateless artifact: a dataset-backed compute and one assigned-row record array. */
const STATELESS_SCHEMA: CompiledSchema = {
  schemaId: 'journey_stateless',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_region', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_zone_row',
      primitive: 'record',
      fields: [{ fieldId: 'zone', primitive: 'string', control: 'text' }],
    },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_line_note', primitive: 'string', control: 'text' }],
    },
  ],
  rules: [
    {
      ruleId: 'r_zone',
      kind: 'compute',
      scope: 'record',
      fieldId: 'f_zone_row',
      evaluateOn: 'client',
      expr: {
        kind: 'call',
        op: 'lookup',
        args: [
          { kind: 'path', path: 't_zones' },
          { kind: 'list', items: [{ kind: 'path', path: 'f_region' }] },
        ],
      },
    },
  ],
  datasets: [{ tableId: 't_zones', tableVersion: 1, sha256: canonicalHash(ZONE_TABLE) }],
};

const JOURNEY_FIELDS = [
  { fieldId: 'f_reference', primitive: 'string', control: 'text', labelKey: 'field.reference' },
  {
    fieldId: 'f_zone',
    primitive: 'string',
    control: 'select',
    labelKey: 'field.zone',
    optionSource: { kind: 'host', sourceId: 's_zones' },
  },
  { fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'field.secret' },
  { fieldId: 'f_signed', primitive: 'string', control: 'text', labelKey: 'field.signed' },
  { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
  { fieldId: 'f_signature', primitive: 'signature_ref' },
] as const;

/** The session artifact: a required reference, a host option source, and a signed value. */
const JOURNEY_SCHEMA: CompiledSchema = {
  schemaId: 'journey_preview_provider',
  schemaVersion: 1,
  exprVersion: 1,
  onHide: 'exclude',
  fields: JOURNEY_FIELDS.map((field) => ({ ...field })),
  rules: [
    {
      ruleId: 'r_reference_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_reference',
      evaluateOn: 'client',
      messageKey: 'validate.reference_required',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      // A record-scoped warning no field carries, so only the report answers for it: this is
      // the decision a host reads through `getReport()` instead of staging an empty proposal.
      ruleId: 'r_summary_warn',
      kind: 'validate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.reference_required',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
  ],
  layout: [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 's_details',
          titleKey: 'step.details',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_reference', colSpan: 1 },
            { kind: 'field', fieldId: 'f_zone', colSpan: 1 },
          ],
        },
        {
          kind: 'step',
          stepId: 's_secret',
          titleKey: 'step.secret',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_secret', colSpan: 1 }],
        },
      ],
    },
  ],
  messages: Object.fromEntries(
    Object.entries(MESSAGES).map(([key, en]) => [
      key,
      { en: { source: en, nodes: [{ kind: 'content', value: en }], locale: 'en' } },
    ]),
  ),
};

const SESSION_ACCESS = [
  { fieldId: 'f_reference', access: 'read_write' as const },
  { fieldId: 'f_zone', access: 'read_write' as const },
  { fieldId: 'f_secret', access: 'write_only' as const },
  { fieldId: 'f_signed', access: 'read_write' as const },
  { fieldId: 'f_hidden', access: 'hidden' as const },
];

/** The facts a signature's digest binds: the covered values and the schema version they live at. */
const SIGNATURE_FACTS = {
  coveredTargets: [{ fieldId: 'f_hidden' }],
  schemaVersion: 1,
  dataHash: 'a'.repeat(64),
} satisfies StoredSignature;

/** The stored blob a session starts from: the bound facts plus the capture's own metadata. */
const CAPTURED_SIGNATURE: WireValue = {
  id: 'sig_journey',
  mediaRefId: 'media_journey',
  signerRole: 'RESPONDENT',
  signedAt: '2026-01-01T00:00:00.000Z',
  status: 'CAPTURED',
  ...SIGNATURE_FACTS,
};

const SESSION_VALUES: Readonly<Record<string, WireValue>> = {
  f_hidden: 'server-held',
  f_signature: CAPTURED_SIGNATURE,
};

/** The host's zone endpoint: one page whose response carries its own metadata. */
function zoneSources(): Record<string, (request: OptionRequest) => Promise<OptionPage>> {
  return {
    s_zones: () =>
      Promise.resolve({
        items: [{ value: 'nsw', labelKey: 'field.zone' }],
        nextCursor: null,
        meta: { eventZone: 'Australia/Sydney' },
      }),
  };
}

/** The host's value-display answer: a boolean is never left bare. */
const DISPLAY: ValueDisplay = (value) => (typeof value === 'boolean' ? 'yes-indeed' : undefined);

// ---------------------------------------------------------------------------
// Session probes.
// ---------------------------------------------------------------------------

interface ListLog {
  readonly lists: Map<string, AsyncOptionList>;
}

function ZoneProbe({ log }: { readonly log: ListLog }): ReactElement {
  const list = useAsyncOptions('f_zone');
  log.lists.set('f_zone', list);
  return <span data-testid="zone-meta" />;
}

function DisplayProbe(): ReactElement {
  const display = useFormValueDisplay();
  return (
    <span data-testid="display">
      {display === undefined ? 'none' : (display(true, 'boolean') ?? 'unset')}
    </span>
  );
}

interface SummaryLog {
  readonly summaries: FormSummary[];
}

function SummaryProbe({ log }: { readonly log: SummaryLog }): ReactElement {
  log.summaries.push(useFormState());
  return <span data-testid="summary" />;
}

/** The summary the latest render stated. */
function latestSummary(log: SummaryLog): FormSummary {
  const summary = log.summaries.at(-1);
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

function HandleProbe({ handles }: { readonly handles: FormHandle[] }): ReactElement {
  handles.push(useForm());
  return <span data-testid="handle" />;
}

/** The checkpoint bar a host mounts beside the form, titled from the layout's own chrome. */
function WizardBar(): ReactElement {
  const wizard = useWizard();
  const translate = useFormatMessage();
  const wizardNode = useLayout().find(
    (node): node is Extract<typeof node, { kind: 'wizard' }> => node.kind === 'wizard',
  );
  const titles = new Map(
    (wizardNode?.children ?? []).map((step) => [step.stepId, translate(step.titleKey)] as const),
  );
  return <WizardCheckpoints wizard={wizard} titles={titles} />;
}

describe('the stateless runtime doors', () => {
  it('reads a dataset from text, resolves it through the store, and exports with row keys', () => {
    const reading = parseLookupTableDocument(JSON.stringify(ZONE_TABLE));
    expect(reading.ok).toBe(true);
    if (!reading.ok) return;
    const store = new MemoryLookupStore([reading.document]);

    const values: Record<string, WireValue> = {
      f_region: 'nsw',
      f_lines: [{ f_line_note: 'first' }, { f_line_note: 'second' }],
    };
    const submission = exportSubmission(
      STATELESS_SCHEMA,
      { values },
      { lookup: store },
      { assignedRowKeys: (fieldId) => (fieldId === 'f_lines' ? ['row_1', 'row_2'] : undefined) },
    );
    // The compute rule resolved the dataset the store holds and owns its target on export.
    expect(submission['f_zone_row']).toEqual({ zone: 'Australia/Sydney' });
    // Every assigned row is addressed by the manifest, so both rows export their members.
    expect(submission['f_lines']).toEqual([{ f_line_note: 'first' }, { f_line_note: 'second' }]);
  });

  it('canonises device decimal text and refuses what no coordinate can be', () => {
    expect(canonicalizeDecimalText('51.454500000')).toBe('51.4545');
    expect(canonicalizeDecimalText('-0.00')).toBe('0');
    expect(
      toCoordinateValue({ latitude: '-0.00', longitude: '51.454500000', accuracy: '10.5000' }),
    ).toEqual({ latitude: '0', longitude: '51.4545', accuracy: '10.5' });
    expect(() => toCoordinateValue({ latitude: '95', longitude: '0.0' })).toThrow(AxiomError);
  });

  it('admits a postal-code-less address and refuses an empty postal code', () => {
    const withoutPostalCode = { line1: '2 George Street', city: 'Sydney', country: 'AU' };
    expect(toWireValue(withoutPostalCode, '$.address', { primitive: 'address' })).toEqual(
      withoutPostalCode,
    );
    expect(() =>
      toWireValue({ ...withoutPostalCode, postalCode: '' }, '$.address', { primitive: 'address' }),
    ).toThrow(AxiomError);
  });

  it('reports a signature whose schema version the catalogue dropped as unverifiable', () => {
    const verification = verifySignature(
      new Map([[2, STATELESS_SCHEMA]]),
      { values: {} },
      'f_signature',
      { ...SIGNATURE_FACTS, schemaVersion: 1 },
    );
    expect(verification).toMatchObject({
      kind: 'unverifiable',
      diagnostic: { code: 'UNKNOWN_SCHEMA_VERSION', params: { schemaVersion: 1 } },
    });
  });
});

describe('the React session doors', () => {
  it('carries option meta, exposes the value display, and reads the report without proposing', async () => {
    const log: ListLog = { lists: new Map() };
    const handles: FormHandle[] = [];
    render(
      <FormProvider
        compiled={JOURNEY_SCHEMA}
        initialValues={SESSION_VALUES}
        access={SESSION_ACCESS}
        optionSources={zoneSources()}
        valueDisplay={DISPLAY}
        idPrefix="journey"
      >
        <ZoneProbe log={log} />
        <DisplayProbe />
        <HandleProbe handles={handles} />
      </FormProvider>,
    );

    await waitFor(() => {
      if (log.lists.get('f_zone')?.resolved !== true) {
        throw new Error('the zone page never resolved');
      }
    });
    expect(log.lists.get('f_zone')?.meta).toEqual({ eventZone: 'Australia/Sydney' });
    expect(screen.getByTestId('display').textContent).toBe('yes-indeed');

    // The compiled session states the runtime's whole report, deployment digest included.
    const report = handles[0]?.getReport();
    const reportJson = JSON.stringify(report);
    expect(reportJson).toContain('r_summary_warn');
    expect(reportJson).toContain('reportHash');
  });

  it('routes an export refusal to onExportRefused and retires the verdict on the next write', async () => {
    const log: SummaryLog = { summaries: [] };
    const handles: FormHandle[] = [];
    const onValid = vi.fn();
    const onExportRefused = vi.fn<(error: AxiomError) => void>();
    render(
      <FormProvider
        compiled={JOURNEY_SCHEMA}
        initialValues={SESSION_VALUES}
        access={SESSION_ACCESS}
        idPrefix="journey"
      >
        <SummaryProbe log={log} />
        <HandleProbe handles={handles} />
      </FormProvider>,
    );
    const handle = handles[0];
    if (handle === undefined) throw new Error('the handle never rendered');

    // The record is valid: the submit reaches the export, and the export is what refuses.
    act(() => {
      handle.setValue('f_reference', 'REF-1');
    });

    await act(async () => {
      await handle.handleSubmit(onValid, undefined, { onExportRefused });
    });
    expect(onValid).not.toHaveBeenCalled();
    expect(onExportRefused).toHaveBeenCalledTimes(1);
    expect(onExportRefused.mock.calls[0]?.[0]).toBeInstanceOf(AxiomError);
    expect(onExportRefused.mock.calls[0]?.[0].code).toBe('SIGNATURE_COVER_EXCLUDED');
    expect(latestSummary(log)).toMatchObject({
      isSubmitting: false,
      verdictStated: true,
      verdictSequence: 1,
    });

    // The next committed user value retires the announcement; the sequence only ever grows.
    act(() => {
      handle.setValue('f_reference', 'REF-2');
    });
    expect(latestSummary(log)).toMatchObject({ verdictStated: false, verdictSequence: 1 });
  });
});

describe('the web renderer over a preview', () => {
  it('renders the real renderer over a draft, refuses twice, and never states a digest', async () => {
    const log: SummaryLog = { summaries: [] };
    const handles: FormHandle[] = [];
    const validBodies: unknown[] = [];
    const refusals: string[] = [];
    function SubmitBar(): ReactElement {
      const form = useForm();
      const state = useFormState();
      log.summaries.push(state);
      return (
        <>
          <span data-testid="verdict">
            {state.verdictStated ? `stated:${String(state.verdictSequence)}` : 'quiet'}
          </span>
          <button
            type="button"
            onClick={() => {
              void form
                .handleSubmit(
                  (values) => {
                    validBodies.push(values);
                  },
                  () => {
                    refusals.push('validation');
                  },
                  { onExportRefused: (error) => refusals.push(error.code) },
                )
                .catch((error: unknown) => {
                  refusals.push(`unexpected:${String(error)}`);
                });
            }}
          >
            Submit
          </button>
        </>
      );
    }
    function WizardNav(): ReactElement {
      const wizard = useWizard();
      return (
        <button
          type="button"
          onClick={() => {
            wizard.next();
          }}
        >
          next
        </button>
      );
    }
    render(
      <PreviewFormProvider
        preview={previewSource(JOURNEY_SCHEMA)}
        initialValues={SESSION_VALUES}
        access={SESSION_ACCESS}
        valueDisplay={DISPLAY}
        idPrefix="journey"
        idFactory={seededIdFactory('journey')}
      >
        <WizardBar />
        <ErrorSummary fields={JOURNEY_SCHEMA.fields} translate={translate} />
        <RenderedForm fields={JOURNEY_SCHEMA.fields} translate={translate} />
        <WizardNav />
        <SubmitBar />
        <DisplayProbe />
        <HandleProbe handles={handles} />
      </PreviewFormProvider>,
    );
    const handle = handles[0];
    if (handle === undefined) throw new Error('the handle never rendered');

    // The wizard's chrome renders through the real checkpoint bar (the renderer mounts its
    // own beside the host's), each naming both pages and announcing the cursor.
    const bars = document.querySelectorAll('nav[data-checkpoints]');
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      expect(bar.querySelectorAll('ol li')).toHaveLength(2);
      expect(bar.querySelector('[aria-current="step"]')).not.toBeNull();
    }
    expect(screen.getAllByText('Where it is').length).toBeGreaterThanOrEqual(1);

    // A refused submit announces its verdict through the summary the renderer paints.
    await act(async () => {
      screen.getByRole('button', { name: 'Submit' }).click();
      await Promise.resolve();
    });
    expect(refusals).toEqual(['validation']);
    // The summary's required copy names the field, not the rule's message key: the web
    // renderer owns the sentence a required blocker reads as.
    expect(document.querySelector('[role="alert"]')?.textContent ?? '').toContain(
      'Reference is required',
    );
    expect(screen.getByTestId('verdict').textContent).toBe('stated:1');

    // A live edit retires the announcement and completes the page.
    fireEvent.change(screen.getByLabelText('Reference', { exact: false }), {
      target: { value: 'REF-1' },
    });
    expect(screen.getByTestId('verdict').textContent).toBe('quiet');

    // Across the step boundary the renderer paints the second page from the same cursor.
    await act(async () => {
      screen.getByRole('button', { name: 'next' }).click();
    });
    expect(screen.getByLabelText('Secret note', { exact: false })).toBeTruthy();
    expect(screen.queryByLabelText('Reference', { exact: false })).toBeNull();

    // The record is valid now, but the captured signature covers a value the projection
    // withholds, so the export refuses and the bar announces the second verdict.
    await act(async () => {
      screen.getByRole('button', { name: 'Submit' }).click();
      await Promise.resolve();
    });
    expect(refusals).toEqual(['validation', 'SIGNATURE_COVER_EXCLUDED']);
    expect(validBodies).toEqual([]);
    expect(screen.getByTestId('verdict').textContent).toBe('stated:2');

    // No door of the preview session ever states a deployment digest.
    const reportJson = JSON.stringify(handle.getReport());
    expect(reportJson).not.toContain('reportHash');
    expect(reportJson).not.toContain('behaviorHash');
    expect(reportJson).toContain('r_summary_warn');
    expect(screen.getByTestId('display').textContent).toBe('yes-indeed');
  });
});
