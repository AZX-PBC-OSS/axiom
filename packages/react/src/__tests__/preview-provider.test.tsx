// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CompiledMessage,
  CompiledSchema,
  OptionItem,
  OptionPage,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  PreviewFormProvider,
  useAsyncOptions,
  useBufferedInput,
  useDirection,
  useField,
  useFieldArray,
  useFieldValue,
  useFields,
  useForm,
  useFormFields,
  useFormatMessage,
  useHasHostRenderError,
  useIdPrefix,
  useLayout,
  useLayoutNode,
  useLocaleAttributes,
  useMessage,
  useSection,
  useStep,
  useUnaddressedRowKeys,
  useWatch,
  useWizard,
  useFormValueDisplay,
} from '@azx-pbc/axiom-react';
import type {
  AsyncOptionList,
  FieldProps,
  FormHandle,
  LayoutSlice,
  OptionRequest,
  PreviewFormSource,
  ValueDisplay,
  Wizard,
} from '@azx-pbc/axiom-react';
import type { ValueState } from '@azx-pbc/axiom-runtime';
import { previewSource } from '../../../../test/support/preview-source.js';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';
import {
  ACCESS as RECORD_ACCESS,
  INITIAL_VALUES,
  SCHEMA as RECORD_SCHEMA,
} from './form-fixture.js';

afterEach(cleanup);

/**
 * Every standard hook over an opaque preview draft.
 *
 * The draft handle is built from runtime primitives by `previewSource`, so nothing here imports
 * a compiler or the builder: these cases prove the bindings read the handle exactly as they read
 * a compiled artifact. Each case mounts the same observers a renderer would and asserts what a
 * control paints.
 */

const MESSAGE = (source: string, locale = 'en'): CompiledMessage => ({
  source,
  locale,
  nodes: [{ kind: 'content', value: source }],
});

/** The same draft with a second locale, so a locale switch has something to switch to. */
const LOCALE_SCHEMA: CompiledSchema = {
  ...ADVANCED_SCHEMA,
  schemaId: 'react_preview_locale_fixture',
  locales: ['en', 'fr', 'ar'],
  defaultLocale: 'en',
  messages: {
    ...ADVANCED_SCHEMA.messages,
    'title.main': {
      en: MESSAGE('Main'),
      fr: MESSAGE('Principal', 'fr'),
      ar: MESSAGE('الرئيسية', 'ar'),
    },
    'step.one': { en: MESSAGE('One'), fr: MESSAGE('Un', 'fr') },
  },
};

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly watches: Map<string, ValueState>;
  readonly values: Map<string, ReturnType<typeof useFieldValue>>;
  readonly buffers: Map<string, ReturnType<typeof useBufferedInput>>;
  readonly arrays: Map<string, ReturnType<typeof useFieldArray>>;
  readonly handles: Map<string, FormHandle>;
  readonly layouts: Map<string, LayoutSlice>;
  readonly wizards: Map<string, Wizard>;
  readonly lists: Map<string, AsyncOptionList>;
  readonly rows: Map<string, readonly string[]>;
  /** One entry per render of the declarations observer: the display port it read. */
  readonly displays: unknown[];
}

function createLog(): Log {
  return {
    fields: new Map(),
    watches: new Map(),
    values: new Map(),
    buffers: new Map(),
    arrays: new Map(),
    handles: new Map(),
    layouts: new Map(),
    wizards: new Map(),
    lists: new Map(),
    rows: new Map(),
    displays: [],
  };
}

function FieldObserver({
  fieldId,
  rowKey,
  log,
}: {
  readonly fieldId: string;
  readonly rowKey?: string;
  readonly log: Log;
}): ReactElement {
  const field = useField(fieldId, rowKey);
  const state = useWatch(fieldId, rowKey);
  const value = useFieldValue(fieldId, rowKey);
  const key = rowKey === undefined ? fieldId : `${fieldId}@${rowKey}`;
  log.fields.set(key, field);
  log.watches.set(key, state);
  log.values.set(key, value);
  return <span />;
}

function BufferedObserver({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: Log;
}): ReactElement {
  const buffer = useBufferedInput(fieldId, { kind: 'decimal' });
  log.buffers.set(fieldId, buffer);
  return <span />;
}

/** The list and one of its row controls, the way a renderer binds them. */
function ListObserver({ log }: { readonly log: Log }): ReactElement {
  const list = useFieldArray('f_rows');
  log.arrays.set('f_rows', list);
  const first = list.rows[0];
  return first === undefined ? (
    <span />
  ) : (
    <FieldObserver fieldId="f_row_value" rowKey={String(first.rowKey)} log={log} />
  );
}

function UnaddressedObserver({ log }: { readonly log: Log }): ReactElement {
  const keys = useUnaddressedRowKeys(['same', 'same']);
  log.rows.set('unaddressed', keys.keys);
  return <span />;
}

function ChromeObserver({ log }: { readonly log: Log }): ReactElement {
  const layout = useLayout();
  const main = useLayoutNode('layout[0]');
  const collapsed = useSection('sec_collapsed');
  log.layouts.set('node', main);
  log.layouts.set('section', collapsed);
  log.layouts.set('kinds', {
    ...main,
    nodeId: layout.map((node) => node.kind).join(','),
  });
  return <span data-testid="chrome-text">{main.text}</span>;
}

function WizardObserver({ log }: { readonly log: Log }): ReactElement {
  const wizard = useWizard();
  const step = useStep('w_one');
  log.wizards.set('wizard', wizard);
  log.wizards.set('step', {
    ...wizard,
    stepId: step.visible ? wizard.stepId : `hidden:${String(wizard.stepId)}`,
  });
  return <span data-testid="wizard-step">{String(wizard.stepId)}</span>;
}

function DeclarationsObserver({ log }: { readonly log: Log }): ReactElement {
  const fields = useFields();
  const formFields = useFormFields();
  const prefix = useIdPrefix();
  const display = useFormValueDisplay();
  const hostFallback = useHasHostRenderError();
  const form = useForm();
  log.handles.set('form', form);
  log.rows.set(
    'fields',
    fields.map((field) => field.fieldId),
  );
  // The renderer's door is the same declarations, from the same context read.
  log.rows.set(
    'form-fields',
    formFields.map((field) => field.fieldId),
  );
  log.rows.set('same-fields', [String(formFields === fields)]);
  log.rows.set('prefix', [prefix]);
  log.rows.set('display', [typeof display]);
  log.rows.set('host-fallback', [String(hostFallback)]);
  log.displays.push(display);
  return <span />;
}

function LocaleObserver({ log }: { readonly log: Log }): ReactElement {
  const french = useFormatMessage('fr');
  const section = useSection('sec_main', french);
  log.rows.set('formatted', [french('title.main'), useMessage('title.main'), section.text]);
  log.rows.set('direction', [useDirection('ar'), useDirection('fr-CA')]);
  const attributes = useLocaleAttributes('fr-CA');
  const arabic = useLocaleAttributes('ar-EG');
  log.rows.set('attributes', [attributes.lang, attributes.dir, arabic.lang, arabic.dir]);
  return <span />;
}

/**
 * What the form paints when a host requests no locale: the catalogue's default.
 *
 * This is the half a draft recompiled for another language changes while the session keeps
 * its record, so an observer that names a locale explicitly could not see the switch.
 */
function DefaultLocaleObserver({ log }: { readonly log: Log }): ReactElement {
  const format = useFormatMessage();
  const attributes = useLocaleAttributes();
  log.rows.set('default-locale', [format('title.main'), attributes.lang, attributes.dir]);
  return <span />;
}

function InferredLocaleObserver({ log }: { readonly log: Log }): ReactElement {
  const requested = useLocaleAttributes('fr');
  const fallback = useLocaleAttributes();
  log.rows.set('inferred-locale', [
    useDirection('fr'),
    requested.lang,
    requested.dir,
    fallback.lang,
    fallback.dir,
  ]);
  return <span />;
}

const CHOICE_ITEMS: readonly OptionItem[] = [
  { value: 'a-first', labelKey: 'option.a' },
  { value: 'a-second', labelKey: 'option.b' },
];

function page(items: readonly OptionItem[]): OptionPage {
  return { items, nextCursor: null, meta: { eventZone: 'Europe/Paris' } };
}

function OptionsObserver({ log }: { readonly log: Log }): ReactElement {
  const list = useAsyncOptions('f_choice');
  log.lists.set('f_choice', list);
  return (
    <span data-testid="option-items">{list.items.map((item) => String(item.value)).join(',')}</span>
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

interface MountProps {
  readonly log: Log;
  /** The handle to mount, when a case states its own; otherwise the fixture's own draft. */
  readonly source?: PreviewFormSource;
  readonly schema?: CompiledSchema;
  readonly values?: Readonly<Record<string, WireValue>>;
  readonly initialStepId?: string;
  readonly requests?: OptionRequest[];
  readonly locale?: boolean;
  readonly valueDisplay?: ValueDisplay;
}

function Mount({
  log,
  source,
  schema = ADVANCED_SCHEMA,
  values = ADVANCED_VALUES,
  initialStepId,
  requests,
  locale = false,
  valueDisplay = (value) => JSON.stringify(value),
}: MountProps): ReactElement {
  return (
    <PreviewFormProvider
      preview={source ?? previewSource(schema)}
      initialValues={values}
      access={ADVANCED_ACCESS}
      idPrefix="draft"
      valueDisplay={valueDisplay}
      {...(initialStepId === undefined ? {} : { initialStepId })}
      {...(requests === undefined
        ? {}
        : {
            optionSources: {
              s_choice: (request: OptionRequest): Promise<OptionPage> => {
                requests.push(request);
                return Promise.resolve(page(CHOICE_ITEMS));
              },
            },
          })}
    >
      <DeclarationsObserver log={log} />
      <FieldObserver fieldId="f_line" log={log} />
      <FieldObserver fieldId="f_price" log={log} />
      <BufferedObserver fieldId="f_amount" log={log} />
      <ListObserver log={log} />
      <UnaddressedObserver log={log} />
      <ChromeObserver log={log} />
      <WizardObserver log={log} />
      {locale ? <LocaleObserver log={log} /> : null}
      {locale ? <DefaultLocaleObserver log={log} /> : null}
      {requests === undefined ? null : <OptionsObserver log={log} />}
    </PreviewFormProvider>
  );
}

function fieldOf(log: Log, key: string): FieldProps {
  const field = log.fields.get(key);
  if (field === undefined) throw new Error(`${key} never rendered`);
  return field;
}

function handleOf(log: Log): FormHandle {
  const handle = log.handles.get('form');
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

function bufferOf(log: Log, fieldId: string): ReturnType<typeof useBufferedInput> {
  const buffer = log.buffers.get(fieldId);
  if (buffer === undefined) throw new Error(`${fieldId} never rendered`);
  return buffer;
}

describe('a preview session binds the draft', () => {
  it('hands the draft’s declarations, the session prefix and the host display port', () => {
    const log = createLog();
    render(<Mount log={log} />);

    expect(log.rows.get('fields')).toEqual(ADVANCED_SCHEMA.fields.map((field) => field.fieldId));
    expect(log.rows.get('form-fields')).toEqual(
      ADVANCED_SCHEMA.fields.map((field) => field.fieldId),
    );
    expect(log.rows.get('same-fields')).toEqual(['true']);
    expect(log.rows.get('prefix')).toEqual(['draft']);
    expect(log.rows.get('display')).toEqual(['function']);
    expect(fieldOf(log, 'f_line').a11y.controlId).toBe('draft-f_line');
    // The host's error boundary is stated above the provider's children in preview mode too.
    expect(log.rows.get('host-fallback')).toEqual(['false']);
  });

  it('paints the host fallback it was given', () => {
    const log = createLog();
    render(
      <PreviewFormProvider
        preview={previewSource(ADVANCED_SCHEMA)}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        idPrefix="draft"
        renderError={() => 'the host could not paint this'}
      >
        <DeclarationsObserver log={log} />
      </PreviewFormProvider>,
    );
    expect(log.rows.get('host-fallback')).toEqual(['true']);
  });

  it('follows the display port a later render states', () => {
    const log = createLog();
    const first = (value: WireValue): string => `first:${JSON.stringify(value)}`;
    const second = (value: WireValue): string => `second:${JSON.stringify(value)}`;
    const { rerender } = render(<Mount log={log} valueDisplay={first} />);
    expect(log.displays.at(-1)).toBe(first);

    rerender(<Mount log={log} valueDisplay={second} />);
    expect(log.displays.at(-1)).toBe(second);
  });

  it('edits a scalar and a money field and republishes the value to every reader', () => {
    const log = createLog();
    render(<Mount log={log} />);

    act(() => {
      fieldOf(log, 'f_line').setValue('11');
    });

    expect(fieldOf(log, 'f_line').value).toBe('11');
    expect(log.watches.get('f_line')).toEqual({ kind: 'value', value: '11' });
    expect(log.values.get('f_line')).toEqual({ kind: 'text', text: '11' });
    expect(handleOf(log).getValues()['f_line']).toBe('11');

    act(() => {
      fieldOf(log, 'f_price').setValue({ minor: '5000', currency: 'USD', scale: 2 });
    });
    expect(fieldOf(log, 'f_price').value).toEqual({ minor: '5000', currency: 'USD', scale: 2 });
  });

  it('prints and commits a decimal through the buffered control', () => {
    const log = createLog();
    render(<Mount log={log} />);
    expect(bufferOf(log, 'f_amount').text).toBe('12.5');

    act(() => {
      bufferOf(log, 'f_amount').setText('42');
    });
    expect(bufferOf(log, 'f_amount').parseKind).toBe('value');
    expect(handleOf(log).getValues()['f_amount']).toBe('42');

    act(() => {
      bufferOf(log, 'f_amount').setText('7.');
    });
    expect(bufferOf(log, 'f_amount').parseKind).toBe('partial');
    expect(handleOf(log).getValues()['f_amount']).toBe('42');
  });

  it('edits a record member through its own binding', () => {
    const log = createLog();
    render(
      <PreviewFormProvider
        preview={previewSource(RECORD_SCHEMA)}
        initialValues={INITIAL_VALUES}
        access={[...RECORD_ACCESS, { fieldId: 'f_member', access: 'read_write' }]}
        idPrefix="draft"
      >
        <DeclarationsObserver log={log} />
        <FieldObserver fieldId="f_member" log={log} />
      </PreviewFormProvider>,
    );
    expect(fieldOf(log, 'f_member').value).toBe('member-one');

    act(() => {
      fieldOf(log, 'f_member').setValue('member-two');
    });

    expect(fieldOf(log, 'f_member').value).toBe('member-two');
    expect(handleOf(log).getValues()['f_record']).toEqual({
      f_member: 'member-two',
      f_extra: 'extra-one',
    });
  });

  it('binds a draft that publishes no rule reads', () => {
    const log = createLog();
    render(
      <PreviewFormProvider
        preview={previewSource(ADVANCED_SCHEMA, { ruleReads: undefined })}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        idPrefix="draft"
      >
        <DeclarationsObserver log={log} />
        <FieldObserver fieldId="f_line" log={log} />
      </PreviewFormProvider>,
    );

    act(() => {
      fieldOf(log, 'f_line').setValue('0');
      fieldOf(log, 'f_line').onBlur();
    });

    // A source that states no reads makes every rule's operands "complete", which can only
    // paint a failure the engine already decided.
    expect(fieldOf(log, 'f_line').invalid).toBe(true);
    expect(fieldOf(log, 'f_line').showError).toBe(true);
  });

  it('appends, moves and removes addressed rows and keys an unaddressed list', () => {
    const log = createLog();
    render(<Mount log={log} />);
    const list = log.arrays.get('f_rows');
    if (list === undefined) throw new Error('the list never rendered');
    expect(list.rows).toHaveLength(20);

    act(() => {
      list.append({
        f_row_id: 'r-new',
        f_row_kind: 'a',
        f_row_choice: 'a',
        f_row_value: 'fresh',
      });
    });
    const appended = log.arrays.get('f_rows');
    expect(appended?.rows).toHaveLength(21);
    expect(appended?.rows.at(-1)?.rowKey).toBe('r-new');

    act(() => {
      appended?.moveRow('r-new', 0);
    });
    expect(log.arrays.get('f_rows')?.rows[0]?.rowKey).toBe('r-new');

    act(() => {
      log.arrays.get('f_rows')?.remove('r-new');
    });
    expect(log.arrays.get('f_rows')?.rows).toHaveLength(20);
    expect(log.arrays.get('f_rows')?.rows[0]?.rowKey).toBe('r0');

    // A row control binds its own row: the edit lands in the row the list is addressing.
    act(() => {
      fieldOf(log, 'f_row_value@r0').setValue('edited');
    });
    const rows = handleOf(log).getValues()['f_rows'];
    expect(Array.isArray(rows) ? rows[0] : undefined).toMatchObject({ f_row_value: 'edited' });

    // A list the engine addresses no rows for is keyed from its values, two identical values
    // included: the hook needs no session fact, so it works inside a preview unchanged.
    const keys = log.rows.get('unaddressed') ?? [];
    expect(new Set(keys).size).toBe(2);
  });

  it('renders a layout node and a section from the draft’s chrome', () => {
    const log = createLog();
    render(<Mount log={log} />);

    expect(document.querySelector('[data-testid="chrome-text"]')?.textContent).toBe('Main');
    expect(log.layouts.get('node')).toMatchObject({ nodeId: 'layout[0]', visible: true });
    expect(log.layouts.get('section')).toMatchObject({
      nodeId: 'layout[1]',
      kind: 'section',
      visible: true,
    });
    // The collapsed section is closed by default but still declared, and the wizard node's kind
    // survives the pass: the chrome is the draft's own presentation evaluation.
    expect(log.layouts.get('kinds')?.errorCount).toBe(0);
  });

  it('navigates the draft’s wizard and honours a starting step the draft declares', () => {
    const first = createLog();
    render(<Mount log={first} />);
    const wizard = first.wizards.get('wizard');
    if (wizard === undefined) throw new Error('the wizard never rendered');
    expect(wizard.stepIds).toEqual(['w_one', 'w_two', 'w_three']);
    expect(wizard.visibleStepIds).toEqual(['w_one', 'w_three']);
    expect(wizard.stepId).toBe('w_one');
    expect(first.wizards.get('step')?.stepId).toBe('w_one');
    expect(wizard.canAdvance).toBe(true);

    act(() => {
      wizard.next();
    });
    expect(first.wizards.get('wizard')?.stepId).toBe('w_three');

    cleanup();
    const seeded = createLog();
    render(<Mount log={seeded} initialStepId="w_three" />);
    expect(document.querySelector('[data-testid="wizard-step"]')?.textContent).toBe('w_three');

    cleanup();
    const stale = createLog();
    render(<Mount log={stale} initialStepId="w_missing" />);
    expect(document.querySelector('[data-testid="wizard-step"]')?.textContent).toBe('w_one');
  });

  it('attributes step blockers to each draft’s layout when declarations are shared', () => {
    const first = createLog();
    render(<Mount log={first} />);
    expect(first.wizards.get('wizard')?.canAdvance).toBe(true);
    cleanup();

    // Two drafts may share their declaration array while moving a required control onto a step.
    // Placement belongs to the layout, not to the declarations or the step id they happen to share.
    const layout = ADVANCED_SCHEMA.layout;
    if (layout === undefined) throw new Error('the preview fixture declares no layout');
    const requiredOnFirstStep: CompiledSchema = {
      ...ADVANCED_SCHEMA,
      schemaId: 'react_preview_shared_declarations_fixture',
      layout: layout.map((node) =>
        node.kind === 'wizard'
          ? {
              ...node,
              children: node.children.map((step) =>
                step.stepId === 'w_one'
                  ? {
                      ...step,
                      children: [{ kind: 'field', fieldId: 'f_phone', colSpan: 1 }],
                    }
                  : step,
              ),
            }
          : node,
      ),
    };
    const second = createLog();
    render(<Mount log={second} schema={requiredOnFirstStep} />);

    expect(
      handleOf(second)
        .getState()
        .blockers.some((blocker) => 'fieldId' in blocker && blocker.fieldId === 'f_phone'),
    ).toBe(true);
    const wizard = second.wizards.get('wizard');
    expect(wizard?.canAdvance).toBe(false);
    expect(wizard?.blockedBy).toHaveLength(1);
    const [problem] = wizard?.blockedBy ?? [];
    expect(problem?.kind === 'field' ? problem.blocker.fieldId : undefined).toBe('f_phone');
  });

  it('formats the draft’s messages in the requested locale and states its direction', () => {
    const log = createLog();
    render(<Mount log={log} schema={LOCALE_SCHEMA} locale />);

    // The formatter is the draft's, the default-locale door still renders the default, and a
    // section title restated through the host formatter keeps its identity when it is unchanged.
    expect(log.rows.get('formatted')).toEqual(['Principal', 'Main', 'Principal']);
    expect(log.rows.get('direction')).toEqual(['rtl', 'ltr']);
    // A regional request voices the catalogue key it matched, so the language a screen reader
    // announces and the direction the text runs in describe the same entry.
    expect(log.rows.get('attributes')).toEqual(['fr', 'ltr', 'ar', 'rtl']);
  });

  it('shares one chrome pass across the layout and wizard readers', () => {
    const source = previewSource(ADVANCED_SCHEMA);
    let passes = 0;
    const counting: typeof source = {
      ...source,
      evaluateLayout: (input, env) => {
        passes += 1;
        return source.evaluateLayout(input, env);
      },
    };
    const log = createLog();
    render(
      <PreviewFormProvider
        preview={counting}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
      >
        <ChromeObserver log={log} />
        <WizardObserver log={log} />
      </PreviewFormProvider>,
    );

    expect(passes).toBe(1);
  });

  it('infers a single-locale catalogue exactly as the compiled provider does', () => {
    const schema: CompiledSchema = {
      schemaId: 'react_preview_inferred_locale_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [],
      messages: { 'title.main': { ar: MESSAGE('الرئيسية', 'ar') } },
    };
    const preview = createLog();
    render(
      <PreviewFormProvider preview={previewSource(schema)} initialValues={{}}>
        <InferredLocaleObserver log={preview} />
      </PreviewFormProvider>,
    );
    expect(preview.rows.get('inferred-locale')).toEqual(['rtl', 'ar', 'rtl', 'ar', 'rtl']);

    cleanup();
    const compiled = createLog();
    render(
      <FormProvider compiled={schema} initialValues={{}}>
        <InferredLocaleObserver log={compiled} />
      </FormProvider>,
    );
    expect(compiled.rows.get('inferred-locale')).toEqual(preview.rows.get('inferred-locale'));
  });

  it('loads host options through the draft and surfaces the page metadata', async () => {
    const requests: OptionRequest[] = [];
    const log = createLog();
    render(<Mount log={log} requests={requests} />);
    await settle();

    expect(requests).toHaveLength(1);
    expect(requests[0]?.sourceId).toBe('s_choice');
    expect(document.querySelector('[data-testid="option-items"]')?.textContent).toBe(
      'a-first,a-second',
    );
    expect(log.lists.get('f_choice')?.meta).toEqual({ eventZone: 'Europe/Paris' });
  });
});

describe('a preview session follows a recompiled draft', () => {
  /**
   * The fixture with every catalogue entry filed in French too.
   *
   * A draft recompiled for another language paints that language in every slot, so a French
   * default must resolve for the layout's own chrome and not only for the titles a reader sees.
   */
  function messagesPaintedIn(locale: string): NonNullable<CompiledSchema['messages']> {
    return Object.fromEntries(
      Object.entries(LOCALE_SCHEMA.messages ?? {}).flatMap(([key, entry]) => {
        const painted = entry[locale] ?? entry['en'];
        if (painted === undefined || typeof painted === 'string') return [];
        return [[key, { ...entry, [locale]: { ...painted, locale } }] as const];
      }),
    );
  }

  const FRENCH_MESSAGES = messagesPaintedIn('fr');

  /** The fixture recompiled as a French draft, as a producer does for another locale. */
  const FRENCH: CompiledSchema = {
    ...LOCALE_SCHEMA,
    defaultLocale: 'fr',
    messages: FRENCH_MESSAGES,
  };

  /** The same draft painted in its right-to-left catalogue locale. */
  const ARABIC: CompiledSchema = {
    ...LOCALE_SCHEMA,
    defaultLocale: 'ar',
    messages: messagesPaintedIn('ar'),
  };

  it('repaints new words and direction immediately and keeps the record, the step and the rows', () => {
    const log = createLog();
    const english = previewSource(LOCALE_SCHEMA, {
      sourceHash: 'draft:locale',
      datasetHash: 'datasets:locale',
    });
    const french = previewSource(FRENCH, {
      sourceHash: 'draft:locale',
      datasetHash: 'datasets:locale',
    });
    const arabic = previewSource(ARABIC, {
      sourceHash: 'draft:locale',
      datasetHash: 'datasets:locale',
    });

    const mounted = render(<Mount log={log} source={english} locale />);
    expect(log.rows.get('default-locale')).toEqual(['Main', 'en', 'ltr']);
    expect(document.querySelector('[data-testid="chrome-text"]')?.textContent).toBe('Main');

    act(() => {
      fieldOf(log, 'f_line').setValue('11');
    });
    const wizard = log.wizards.get('wizard');
    if (wizard === undefined) throw new Error('the wizard never rendered');
    act(() => {
      wizard.next();
    });
    const stepBefore = log.wizards.get('wizard')?.stepId;
    const rowsBefore = log.arrays.get('f_rows')?.rows.map((row) => row.rowKey);

    mounted.rerender(<Mount log={log} source={french} locale />);

    // The words, the default locale and the chrome's own text are the recompiled draft's.
    expect(log.rows.get('default-locale')).toEqual(['Principal', 'fr', 'ltr']);
    expect(document.querySelector('[data-testid="chrome-text"]')?.textContent).toBe('Principal');
    // Nothing the session owns moved: the values typed, the wizard step, the addressed rows.
    expect(fieldOf(log, 'f_line').value).toBe('11');
    expect(handleOf(log).getValues()['f_line']).toBe('11');
    expect(log.wizards.get('wizard')?.stepId).toBe(stepBefore);
    expect(log.arrays.get('f_rows')?.rows.map((row) => row.rowKey)).toEqual(rowsBefore);

    // A second presentation switch crosses the direction boundary. The default-locale reader and
    // the layout's own text must both leave the French presentation rather than retaining its
    // catalogue or its left-to-right direction.
    mounted.rerender(<Mount log={log} source={arabic} locale />);
    expect(log.rows.get('default-locale')).toEqual(['الرئيسية', 'ar', 'rtl']);
    expect(document.querySelector('[data-testid="chrome-text"]')?.textContent).toBe('الرئيسية');
    expect(handleOf(log).getValues()['f_line']).toBe('11');
    expect(log.wizards.get('wizard')?.stepId).toBe(stepBefore);
    expect(log.arrays.get('f_rows')?.rows.map((row) => row.rowKey)).toEqual(rowsBefore);
  });

  it('refuses a draft recompiled against different datasets rather than keeping stale rules', () => {
    const mounted = render(
      <Mount
        log={createLog()}
        source={previewSource(ADVANCED_SCHEMA, {
          sourceHash: 'draft:datasets',
          datasetHash: 'datasets:one',
        })}
      />,
    );

    expect(() => {
      mounted.rerender(
        <Mount
          log={createLog()}
          source={previewSource(ADVANCED_SCHEMA, {
            sourceHash: 'draft:datasets',
            datasetHash: 'datasets:two',
          })}
        />,
      );
    }).toThrow(/compiled against different datasets; mount a new provider \(a new key\)/);
  });

  it.each<{
    readonly name: string;
    readonly field: 'sourceHash' | 'datasetHash';
    readonly value: string | undefined;
  }>([
    { name: 'empty sourceHash', field: 'sourceHash', value: '' },
    { name: 'omitted sourceHash', field: 'sourceHash', value: undefined },
    { name: 'empty datasetHash', field: 'datasetHash', value: '' },
    { name: 'omitted datasetHash', field: 'datasetHash', value: undefined },
  ])('fails closed at mount when the preview handle states an $name', ({ field, value }) => {
    const base = previewSource(ADVANCED_SCHEMA, {
      sourceHash: 'draft:valid',
      datasetHash: 'datasets:valid',
    });
    const invalid: PreviewFormSource = { ...base, [field]: value as unknown as string };

    expect(() => render(<Mount log={createLog()} source={invalid} />)).toThrow(
      new RegExp(`non-empty string ${field}`),
    );
  });

  it('refuses a rerender whose preview handle drops its sourceHash or datasetHash', () => {
    const valid = previewSource(ADVANCED_SCHEMA, {
      sourceHash: 'draft:valid',
      datasetHash: 'datasets:valid',
    });
    const mounted = render(<Mount log={createLog()} source={valid} />);

    const withoutSourceHash: PreviewFormSource = {
      ...valid,
      sourceHash: undefined as unknown as string,
    };
    expect(() => mounted.rerender(<Mount log={createLog()} source={withoutSourceHash} />)).toThrow(
      /non-empty string sourceHash/,
    );

    const emptyDatasetHash: PreviewFormSource = { ...valid, datasetHash: '' };
    expect(() => mounted.rerender(<Mount log={createLog()} source={emptyDatasetHash} />)).toThrow(
      /non-empty string datasetHash/,
    );
  });
});
