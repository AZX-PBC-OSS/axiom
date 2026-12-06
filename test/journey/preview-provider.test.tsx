// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessOverlay, OptionPage, WireValue } from '@azx-pbc/axiom-runtime';
import { compilePreview, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  PreviewFormProvider,
  seededIdFactory,
  useFieldArray,
  useForm,
  useFormState,
  useFormatMessage,
  useLayout,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  FormHandle,
  FormSummary,
  OptionRequest,
  PreviewFormSource,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import { ErrorSummary, RenderedForm, WizardCheckpoints } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * The builder's live preview in the assembled stack.
 *
 * A draft is only useful while it is incomplete, so this journey authors a partially translated
 * English/Spanish form that the strict build refuses and the preview shows anyway. Every package
 * import goes through a built `dist` door and the draft handle is the real
 * `compilePreview(document, { locale })` output, mounted directly into `<PreviewFormProvider>`:
 * no stand-in producer, no adapter, and no `@azx-pbc/axiom-react` import inside the builder. The
 * structural assignment below is the cross-package contract, checked by the compiler rather than
 * by a cast.
 */

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'step.details': { en: 'Where it is', es: 'Dónde está' },
  'step.secret': { en: 'Private details' },
  'field.reference': { en: 'Reference', es: 'Referencia' },
  'field.zone': { en: 'Zone', es: 'Zona' },
  'field.secret': { en: 'Secret note' },
  'field.hidden': { en: 'Hidden note' },
  'field.lines': { en: 'Lines', es: 'Líneas' },
  'field.line_note': { en: 'Line note', es: 'Nota de línea' },
  'option.zone': { en: 'New South Wales', es: 'Nueva Gales del Sur' },
  'validate.reference_required': { en: 'Enter a reference.', es: 'Introduce una referencia.' },
};

/** A draft with a Spanish gap on every message only English states. */
const DOCUMENT: AuthoringDocument = {
  schemaId: 'journey_preview_provider',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'es'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_reference', primitive: 'string', control: 'text', labelKey: 'field.reference' },
    {
      fieldId: 'f_zone',
      primitive: 'string',
      control: 'select',
      labelKey: 'field.zone',
      optionSource: { kind: 'host', sourceId: 's_zones' },
    },
    { fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'field.secret' },
    { fieldId: 'f_hidden', primitive: 'string', control: 'text', labelKey: 'field.hidden' },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      labelKey: 'field.lines',
      fields: [
        {
          fieldId: 'f_line_note',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.line_note',
        },
      ],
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
          children: [
            { kind: 'field', fieldId: 'f_secret', colSpan: 1 },
            { kind: 'field', fieldId: 'f_hidden', colSpan: 1 },
            { kind: 'field', fieldId: 'f_lines', colSpan: 1 },
          ],
        },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_reference_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_reference',
      evaluateOn: 'client',
      messageKey: 'validate.reference_required',
      expr: 'true',
    },
  ],
  messages: MESSAGES,
  onHide: 'exclude',
};

/** The reviewer-shaped access source: one write-only note and one withheld control. */
const SESSION_ACCESS = [
  { fieldId: 'f_reference', access: 'read_write' as const },
  { fieldId: 'f_zone', access: 'read_write' as const },
  { fieldId: 'f_secret', access: 'write_only' as const },
  { fieldId: 'f_hidden', access: 'hidden' as const },
  { fieldId: 'f_lines', access: 'read_write' as const },
  { fieldId: 'f_line_note', access: 'read_write' as const },
];

/** The server-held value the record starts from, which no control may read. */
const INITIAL_VALUES: Readonly<Record<string, WireValue>> = {
  f_hidden: 'server-held',
  f_secret: 'server-held',
};

/** The host's zone endpoint: one page whose response carries its own metadata. */
function zoneSources(): Record<string, (request: OptionRequest) => Promise<OptionPage>> {
  return {
    s_zones: () =>
      Promise.resolve({
        items: [{ value: 'nsw', labelKey: 'option.zone' }],
        nextCursor: null,
        meta: { eventZone: 'Australia/Sydney' },
      }),
  };
}

/** The preview's own formatter, so every label is the text the draft would show in Spanish. */
const preview = (() => {
  const result = compilePreview(DOCUMENT, { locale: 'es' });
  if (!result.ok) throw new Error(result.diagnostics[0]?.detail ?? 'the preview was refused');
  return result;
})();

const TRANSLATE: RenderTranslate = (key) => preview.formatMessage(key, 'es');

interface Log {
  readonly summaries: FormSummary[];
  readonly handles: FormHandle[];
  readonly submitted: unknown[];
  /** The row keys the array's binding addresses, one entry per render of the rows observer. */
  readonly rowKeys: Map<string, readonly (string | number)[]>;
}

function newLog(): Log {
  return { summaries: [], handles: [], submitted: [], rowKeys: new Map() };
}

/** The session observers a host would mount beside the form. */
function SessionObservers({ log }: { readonly log: Log }): ReactElement {
  log.summaries.push(useFormState());
  log.handles.push(useForm());
  return <span data-testid="state" />;
}

/** The row keys the draft's array binding addresses, which a resumed draft supplies. */
function RowsObserver({ log }: { readonly log: Log }): null {
  const list = useFieldArray('f_lines');
  log.rowKeys.set(
    'f_lines',
    list.rows.map((row) => row.rowKey),
  );
  return null;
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

function SubmitBar({ log }: { readonly log: Log }): ReactElement {
  const form = useForm();
  return (
    <button
      type="button"
      onClick={() => {
        void form.handleSubmit((values) => {
          log.submitted.push(values);
        });
      }}
    >
      Submit
    </button>
  );
}

interface MountProps {
  readonly log: Log;
  /** The draft handle to mount, when a case recompiles the same draft for another request. */
  readonly source?: PreviewFormSource;
  /** The formatter the host paints labels with, matching the handle it mounts. */
  readonly translate?: RenderTranslate;
  /** A host-side access switch: an overlay replaces the static entries a session started with. */
  readonly overlay?: AccessOverlay;
  /** Whether the renderer is handed the declarations rather than reading them from the session. */
  readonly suppliedFields?: boolean;
  /** The record the session starts from, when the case states one. */
  readonly values?: Readonly<Record<string, WireValue>>;
  /** The row keys a resumed draft already carries, which the preview must replay. */
  readonly rowManifest?: Readonly<Record<string, readonly string[]>>;
}

function Mount({
  log,
  source = preview,
  translate = TRANSLATE,
  overlay,
  suppliedFields = false,
  values = INITIAL_VALUES,
  rowManifest,
}: MountProps): ReactElement {
  const declarations = suppliedFields ? { fields: source.fields } : {};
  const resume = rowManifest === undefined ? {} : { rowManifest };
  const body = (
    <>
      <WizardBar />
      <ErrorSummary translate={translate} {...declarations} />
      <RenderedForm translate={translate} {...declarations} />
      <WizardNav />
      <SubmitBar log={log} />
      <SessionObservers log={log} />
      <RowsObserver log={log} />
    </>
  );
  return overlay === undefined ? (
    <PreviewFormProvider
      preview={source}
      initialValues={values}
      access={SESSION_ACCESS}
      optionSources={zoneSources()}
      idPrefix="journey"
      idFactory={seededIdFactory('journey')}
      {...resume}
    >
      {body}
    </PreviewFormProvider>
  ) : (
    <PreviewFormProvider
      preview={source}
      initialValues={values}
      overlay={overlay}
      optionSources={zoneSources()}
      idPrefix="journey"
      idFactory={seededIdFactory('journey')}
      {...resume}
    >
      {body}
    </PreviewFormProvider>
  );
}

function latestHandle(log: Log): FormHandle {
  const handle = log.handles.at(-1);
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

describe('a live preview of a half-translated draft', () => {
  it('is a real compilePreview handle and shows the gaps a strict build refuses', () => {
    // The contract the two packages share, proved by the compiler: a successful preview is a
    // `PreviewFormSource` with no cast, adapter or builder-side React import.
    const source: PreviewFormSource = preview;

    expect(source.sourceHash).toBe(preview.sourceHash);
    expect(preview.translationGaps.map((gap) => [gap.messageKey, gap.locale])).toEqual([
      ['step.secret', 'es'],
      ['field.secret', 'es'],
      ['field.hidden', 'es'],
    ]);
    expect(compile(serializeDocument(DOCUMENT)).ok).toBe(false);
    // The preview renders the one language it was asked for, and falls back to the authored text
    // rather than the placeholder that satisfied its compile.
    expect(preview.formatMessage('field.reference', 'es')).toBe('Referencia');
    expect(preview.formatMessage('field.secret', 'es')).toBe('Secret note');
  });

  it('replays the row keys a resumed draft carries into the preview session', () => {
    const log = newLog();
    render(
      <Mount
        log={log}
        values={{ f_lines: [{ f_line_note: 'kept' }] }}
        rowManifest={{ f_lines: ['row_saved'] }}
      />,
    );

    // The provider hands its manifest to the real handle's `createPreviewEngine`, which forwards
    // it to the engine: the resumed row keeps the id the draft was written with.
    expect(log.rowKeys.get('f_lines')).toEqual(['row_saved']);
  });

  it('drives typing, rows, the wizard and the access source through the real renderer', async () => {
    const log = newLog();
    const mounted = render(<Mount log={log} />);

    // The wizard's chrome renders through the real checkpoint bar (the renderer mounts its own
    // beside the host's), each naming both pages and announcing the cursor.
    const bars = document.querySelectorAll('nav[data-checkpoints]');
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      expect(bar.querySelectorAll('ol li')).toHaveLength(2);
      expect(bar.querySelector('[aria-current="step"]')).not.toBeNull();
    }
    // Step one is painted in Spanish, and the untranslated page title falls back to English.
    expect(screen.getByLabelText('Referencia', { exact: false })).toBeTruthy();
    expect(screen.getAllByText('Dónde está').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Private details').length).toBeGreaterThanOrEqual(1);

    // A refused submit announces the draft's own required message, resolved through its catalogue.
    await act(async () => {
      screen.getByRole('button', { name: 'Submit' }).click();
      await Promise.resolve();
    });
    expect(screen.getByRole('alert').textContent ?? '').toContain('Introduce una referencia.');

    // A live edit commits through the preview engine and retires the announcement.
    fireEvent.change(screen.getByLabelText('Referencia', { exact: false }), {
      target: { value: 'REF-1' },
    });
    expect(latestHandle(log).getValues()['f_reference']).toBe('REF-1');

    // The wizard cursor moves to the page the draft declares second.
    await act(async () => {
      screen.getByRole('button', { name: 'next' }).click();
    });
    expect(screen.getByRole('group', { name: 'Líneas' })).toBeTruthy();
    expect(screen.queryByLabelText('Referencia', { exact: false })).toBeNull();
    // An untranslated label renders the authored English text as the preview's fallback.
    expect(screen.getByLabelText('Secret note', { exact: false })).toBeTruthy();

    // A repeating array appends a row the engine addresses, and the row's control writes into it.
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    const rowInput = screen.getByLabelText('Nota de línea', { exact: false });
    fireEvent.change(rowInput, { target: { value: 'first line' } });
    expect(latestHandle(log).getValues()['f_lines']).toEqual([{ f_line_note: 'first line' }]);

    // The host switches its access source: a control the record withheld becomes paintable
    // without remounting the session, and the values entered so far survive.
    mounted.rerender(
      <Mount log={log} overlay={{ accessVersion: 1, defaultAccess: 'read_write', rules: [] }} />,
    );
    expect(screen.getByLabelText('Hidden note', { exact: false })).toBeTruthy();
    expect(latestHandle(log).getValues()['f_reference']).toBe('REF-1');

    // The completed record submits through the preview session, rows included.
    await act(async () => {
      screen.getByRole('button', { name: 'Submit' }).click();
      await Promise.resolve();
    });
    expect(log.submitted).toHaveLength(1);
    expect(log.submitted[0]).toMatchObject({
      f_reference: 'REF-1',
      f_lines: [{ f_line_note: 'first line' }],
    });

    // Strict preview opacity: no session door states the artifact or either deployment digest.
    const report = JSON.stringify(latestHandle(log).getReport());
    expect(report).not.toContain('reportHash');
    expect(report).not.toContain('behaviorHash');
    expect(report).toContain('r_reference_required');
    for (const name of ['schema', 'artifact', 'compiled', 'toJSON', 'reportHash', 'behaviorHash']) {
      expect(Object.keys(preview)).not.toContain(name);
    }
    expect(Object.keys(preview.state.report)).not.toContain('behaviorHash');
  });

  it('paints the same tree whether the declarations are read from the session or supplied', () => {
    const omitted = render(<Mount log={newLog()} />);
    const omittedHtml = omitted.container.innerHTML;
    omitted.unmount();

    const supplied = render(<Mount log={newLog()} suppliedFields />);

    expect(supplied.container.innerHTML).toBe(omittedHtml);
  });
});

describe('a preview recompiled for another language', () => {
  /** The same draft compiled for the author's other language, as a host recompiles it. */
  const english = (() => {
    const result = compilePreview(DOCUMENT, { locale: 'en' });
    if (!result.ok) throw new Error(result.diagnostics[0]?.detail ?? 'the preview was refused');
    return result;
  })();

  it('repaints in the new language and keeps the values, the step and the rows', async () => {
    const log = newLog();
    const mounted = render(<Mount log={log} />);
    expect(screen.getAllByText('Dónde está').length).toBeGreaterThanOrEqual(1);

    fireEvent.change(screen.getByLabelText('Referencia', { exact: false }), {
      target: { value: 'REF-1' },
    });
    await act(async () => {
      screen.getByRole('button', { name: 'next' }).click();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    const rowKeys = log.rowKeys.get('f_lines');

    // A recompile for the same draft and datasets is the same session: the form repaints in the
    // language the new handle was built for, and nothing the author entered is lost.
    mounted.rerender(
      <Mount log={log} source={english} translate={(key) => english.formatMessage(key)} />,
    );

    expect(screen.queryByText('Dónde está')).toBeNull();
    expect(screen.getAllByText('Where it is').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByLabelText('Secret note', { exact: false })).toBeTruthy();
    expect(latestHandle(log).getValues()['f_reference']).toBe('REF-1');
    expect(log.rowKeys.get('f_lines')).toEqual(rowKeys);
    expect(screen.getByRole('group', { name: 'Lines' })).toBeTruthy();
  });

  it('refuses a recompile against different datasets rather than keeping stale rules', () => {
    const mounted = render(<Mount log={newLog()} />);

    expect(() => {
      mounted.rerender(
        <Mount
          log={newLog()}
          source={{ ...preview, datasetHash: `${preview.datasetHash}:rebuilt` }}
        />,
      );
    }).toThrow(/compiled against different datasets; mount a new provider \(a new key\)/);
  });
});
