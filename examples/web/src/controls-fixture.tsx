import {
  FormProvider,
  seededIdFactory,
  useFormatMessage,
  useWatch,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  AccessOverlay,
  CompiledSchema,
  EvaluationEnv,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  ErrorSummary,
  FormCopyContext,
  HostActionsContext,
  RenderedForm,
  formCopy,
} from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';
import { readArtifact } from '@azx-pbc/example-shared/fixtures';
import { useMemo } from 'react';
import type { ReactElement } from 'react';
import addressCaptureArtifact from '../../../spec/corpus/business-process/address-capture/artifact.json';
import coordinateCaptureArtifact from '../../../spec/corpus/business-process/coordinate-capture/artifact.json';
import preferenceProfileArtifact from '../../../spec/corpus/business-process/preference-profile/artifact.json';
import quantityMeasuresArtifact from '../../../spec/corpus/business-process/quantity-measures/artifact.json';
import recordLookupsArtifact from '../../../spec/corpus/business-process/record-lookups/artifact.json';
import sliderRangeArtifact from '../../../spec/corpus/business-process/slider-range/artifact.json';
import timeWindowArtifact from '../../../spec/corpus/business-process/time-window/artifact.json';
import { captureBrowserPosition } from './browser-position';
import { withPreviewLayout } from './form-support';
import { LocaleShell } from './locale-shell';

/**
 * Standalone corpus controls harness reached via `/?fixture=controls&doc=<name>&locale=<tag>`.
 *
 * Mounts real compiled corpus artifacts covering time, bounded date-time, percentage (integer and
 * decimal), quantity (scaled and integer-stepped), address, and coordinate controls so real-browser
 * E2E journeys exercise every affordance without duplicating schemas or cluttering the product gallery.
 */

interface ControlsDoc {
  readonly artifact: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
}

function preparedArtifact(raw: unknown, label: string): CompiledSchema {
  return withPreviewLayout(readArtifact(raw, label));
}

const DOCS: Readonly<Record<string, ControlsDoc>> = {
  'time-window': {
    artifact: preparedArtifact(timeWindowArtifact, 'time-window/artifact.json'),
    initialValues: { f_open: '09:00', f_close: '17:30' },
  },
  'slider-range': {
    artifact: preparedArtifact(sliderRangeArtifact, 'slider-range/artifact.json'),
    initialValues: {
      f_score: 5,
      f_weight: '25',
      f_visit_on: '2026-06-15',
      f_arrive_at: '2026-06-15T10:30:00.000Z',
    },
  },
  'preference-profile': {
    artifact: preparedArtifact(preferenceProfileArtifact, 'preference-profile/artifact.json'),
    initialValues: {
      f_display_name: 'plain',
      f_acknowledge: 'yes',
      f_notify: true,
      f_priority: 2,
      f_completion: null,
      f_weight: null,
      f_fee: { minor: '12550', currency: 'AUD', scale: 2 },
    },
  },
  'quantity-measures': {
    artifact: preparedArtifact(quantityMeasuresArtifact, 'quantity-measures/artifact.json'),
    initialValues: {
      f_measure_ref: 'M-1',
      f_measures: [{ f_measure_code: 'sqm', f_amount: { value: '12.5', unit: 'sqm' } }],
    },
  },
  'record-lookups': {
    artifact: preparedArtifact(recordLookupsArtifact, 'record-lookups/artifact.json'),
    initialValues: {
      f_request_ref: 'REQ-1',
      f_region: 'metro',
      f_band: 'standard',
      f_code: 'CODE-1',
      f_hours: null,
    },
  },
  'address-capture': {
    artifact: preparedArtifact(addressCaptureArtifact, 'address-capture/artifact.json'),
    initialValues: {},
  },
  'coordinate-capture': {
    artifact: preparedArtifact(coordinateCaptureArtifact, 'coordinate-capture/artifact.json'),
    initialValues: {},
  },
};

const ACCESS: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

const ENV: EvaluationEnv = { recordDate: '2026-06-15' };
const CONTEXT: Readonly<Record<string, unknown>> = {};

export function ControlsFixture(): ReactElement {
  const params = new URLSearchParams(window.location.search);
  const docName = params.get('doc') ?? 'time-window';
  const locale = params.get('locale') ?? 'en';
  const selected = DOCS[docName];
  if (selected === undefined) throw new Error(`unknown controls fixture doc: ${docName}`);
  const copy = useMemo(() => formCopy(locale), [locale]);
  const actions = useMemo<HostActions>(
    () => ({ capturePosition: (_fieldId, request) => captureBrowserPosition(request) }),
    [],
  );
  return (
    <main id="main-content" tabIndex={-1} style={{ padding: '1rem' }}>
      <HostActionsContext.Provider value={actions}>
        <FormCopyContext.Provider value={copy}>
          <FormProvider
            compiled={selected.artifact}
            initialValues={selected.initialValues}
            idFactory={seededIdFactory(selected.artifact.schemaId)}
            overlay={ACCESS}
            valueDisplay={copy.display}
            showErrors="touched"
            context={CONTEXT}
            env={ENV}
          >
            <LocaleShell locale={locale}>
              <ControlsFixtureBody artifact={selected.artifact} locale={locale} />
            </LocaleShell>
          </FormProvider>
        </FormCopyContext.Provider>
      </HostActionsContext.Provider>
    </main>
  );
}

function CommittedField({ fieldId }: { readonly fieldId: string }): ReactElement {
  const state = useWatch(fieldId);
  const value = state.kind === 'value' ? state.value : null;
  return (
    <output data-committed-field={fieldId} hidden>
      {JSON.stringify(value)}
    </output>
  );
}

function ControlsFixtureBody({
  artifact,
  locale,
}: {
  readonly artifact: CompiledSchema;
  readonly locale: string;
}): ReactElement {
  const translate = useFormatMessage(locale);
  const wizard = useWizard();
  const hasWizard = wizard.visibleStepIds.length > 1;
  const stepIndex = wizard.stepId === undefined ? -1 : wizard.visibleStepIds.indexOf(wizard.stepId);
  const isLast = !hasWizard || stepIndex === wizard.visibleStepIds.length - 1;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <h1>{artifact.titleKey === undefined ? artifact.schemaId : translate(artifact.titleKey)}</h1>
      <ErrorSummary fields={artifact.fields} translate={translate} />
      <RenderedForm fields={artifact.fields} translate={translate} locale={locale} />
      {hasWizard ? (
        <div className="ax-actions">
          {stepIndex > 0 ? (
            <button type="button" data-wizard-back="" onClick={() => wizard.previous()}>
              Back
            </button>
          ) : null}
          {!isLast ? (
            <button type="button" data-wizard-next="" onClick={() => wizard.next()}>
              Next
            </button>
          ) : null}
        </div>
      ) : null}
      {artifact.fields.map((field) => (
        <CommittedField key={field.fieldId} fieldId={field.fieldId} />
      ))}
    </form>
  );
}
