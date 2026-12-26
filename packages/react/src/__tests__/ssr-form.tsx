import type { ReactElement } from 'react';
import type { CompiledField } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  getInputHints,
  renderErrorSummary,
  renderFieldText,
  renderLayout,
  useAsyncOptions,
  useBufferedInput,
  useDirection,
  useField,
  useFieldArray,
  useFieldValue,
  useFields,
  useForm,
  useFormState,
  useFormatMessage,
  useGate,
  useIdPrefix,
  useLayout,
  useLayoutNode,
  useMessage,
  useSchema,
  useSection,
  useSessionPublish,
  useStep,
  useWatch,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  FieldProps,
  FormProviderProps,
  OptionLoader,
  RenderErrorInput,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';

/**
 * One form that exercises every hook the package exports, rendered by the server and by the
 * browser from the same component.
 *
 * The point is not a pretty form: it is that a host may render this tree on a server with no
 * DOM, then hydrate it, and that every binding reads the same values in both places. So the
 * markup is plain HTML a string renderer can emit and a DOM can adopt, no effect decides what
 * is shown, and every identifier the tree emits comes from a fixed prefix the caller states.
 */

/** The host's display port for values no control edits; booleans have no neutral spelling. */
const DISPLAY: ValueDisplay = (value) =>
  typeof value === 'boolean' ? (value ? 'Yes' : 'No') : undefined;

/** The order the controls are painted in, so the server and client strings agree. */
const SCALARS = [
  'f_line',
  'f_count',
  'f_price',
  'f_phone',
  'f_date',
  'f_kind',
  'f_choice',
  'f_other',
  'f_tags',
  'f_slot',
] as const;

function declarationOf(fields: readonly CompiledField[], fieldId: string): CompiledField {
  for (const field of fields) {
    if (field.fieldId === fieldId) return field;
    const found = field.fields === undefined ? undefined : declarationOf(field.fields, fieldId);
    if (found !== undefined) return found;
  }
  throw new Error(`the fixture declares no field ${fieldId}`);
}

function controlProps(field: FieldProps): Readonly<Record<string, unknown>> {
  const hints = getInputHints(field.descriptor.control);
  return {
    id: field.a11y.controlId,
    name: field.fieldId,
    type: hints.web.type,
    readOnly: field.readOnly,
    disabled: field.disabled,
    required: field.required,
    'aria-invalid': field.a11y.invalid,
    'aria-describedby': field.a11y.errorId,
  };
}

/** One scalar control: a real input for the domains an input can hold, static text otherwise. */
function ScalarControl({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  const value = useFieldValue(fieldId);
  const watched = useWatch(fieldId);
  const text = renderFieldText(field, DISPLAY);
  const options = field.descriptor.options ?? [];
  const input =
    field.descriptor.control === 'checkbox' ? (
      <input
        {...controlProps(field)}
        checked={value.kind === 'boolean' && value.value}
        onChange={(event) => {
          if (field.mayWrite) field.setValue(event.currentTarget.checked);
        }}
      />
    ) : field.descriptor.control === 'select' || field.descriptor.control === 'radio' ? (
      <select
        {...controlProps(field)}
        value={field.text}
        multiple={false}
        onChange={(event) => {
          if (field.mayWrite) field.setValue(event.currentTarget.value);
        }}
      >
        {options.map((option) => (
          <option key={option.code} value={option.code}>
            {option.labelKey}
          </option>
        ))}
      </select>
    ) : field.descriptor.control === 'money' ||
      field.descriptor.control === 'timeslot' ||
      field.descriptor.control === 'media_capture' ? (
      <span>{text}</span>
    ) : (
      <input
        {...controlProps(field)}
        value={field.text}
        onChange={(event) => {
          if (field.mayWrite) field.setValue(event.currentTarget.value);
        }}
      />
    );
  return (
    <div data-control={fieldId} data-access={field.access} data-watch={watched.kind}>
      <label htmlFor={field.a11y.controlId}>{field.descriptor.labelKey ?? fieldId}</label>
      {input}
      <span data-text>{text}</span>
      <span data-dirty>{String(field.dirty)}</span>
    </div>
  );
}

/** One row of an array: its own binding, with the same control the scalar path paints. */
function RowControl({
  fieldId,
  rowKey,
}: {
  readonly fieldId: string;
  readonly rowKey: string | number;
}): ReactElement {
  const field = useField(fieldId, rowKey);
  return (
    <li data-row={String(rowKey)}>
      <label htmlFor={field.a11y.controlId}>{fieldId}</label>
      <input
        {...controlProps(field)}
        value={field.text}
        onChange={(event) => {
          if (field.mayWrite) field.setValue(event.currentTarget.value);
        }}
      />
    </li>
  );
}

/** The array bindings, including a row member another member's option source depends on. */
function ArrayControl({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  const array = useFieldArray(fieldId);
  return (
    <fieldset id={field.a11y.controlId} data-array={fieldId} data-rows={array.rows.length}>
      <legend>{fieldId}</legend>
      <ul>
        {array.rows.map((row) => (
          <RowControl key={row.renderKey} fieldId="f_row_value" rowKey={row.rowKey} />
        ))}
      </ul>
    </fieldset>
  );
}

/** The decimals whose keystrokes the buffer owns, and the host-loaded pickers. */
function BufferControl({ fieldId }: { readonly fieldId: string }): ReactElement {
  const buffer = useBufferedInput(fieldId, { kind: 'decimal' });
  return (
    <div data-buffer={fieldId} data-dirty={String(buffer.dirty)}>
      <input
        id={`buffer-${fieldId}`}
        value={buffer.text}
        onChange={(event) => buffer.setText(event.currentTarget.value)}
        onBlur={buffer.onBlur}
      />
      <span data-parse>{buffer.parseKind}</span>
    </div>
  );
}

/** A picker whose domain a host loads; the server render must not start a request. */
function OptionControl({ fieldId }: { readonly fieldId: string }): ReactElement {
  const list = useAsyncOptions(fieldId);
  return (
    <div
      data-options={fieldId}
      data-loading={String(list.loading)}
      data-error={String(list.error !== undefined)}
    >
      <span data-count>{list.items.length}</span>
    </div>
  );
}

/** Every chrome reading the layout and message channels, painted as one definition list. */
function Chrome(): ReactElement {
  const layout = useLayout();
  const section = useSection('sec_main');
  const collapsed = useSection('sec_collapsed');
  const readout = useLayoutNode('layout[2]');
  const format = useFormatMessage();
  const direction = useDirection();
  const fields = useFields();
  const schema = useSchema();
  const idPrefix = useIdPrefix();
  const wizard = useWizard();
  const step = useStep('w_one');
  const primaryGate = useGate();
  const lineGate = useGate('g_line');
  const state = useFormState();
  const handle = useForm();
  const publish = useSessionPublish();
  const tree = renderLayout({
    layout,
    fields,
    translate: format,
    ...(wizard.stepId === undefined ? {} : { stepId: wizard.stepId }),
  });
  const errors: readonly RenderErrorInput[] = state.errors.map((error) => ({
    ...(error.kind === 'required' ? { fieldId: error.fieldId } : {}),
    message:
      'messageKey' in error && error.messageKey !== undefined ? error.messageKey : error.kind,
  }));
  const summary = renderErrorSummary({ errors, fields, translate: format, idPrefix });
  return (
    <section data-chrome dir={direction} data-schema={schema.schemaId}>
      <h1>{useMessage('title.main')}</h1>
      <dl>
        <dt>section</dt>
        <dd data-section={section.nodeId}>{section.text}</dd>
        <dt>collapsed</dt>
        <dd data-collapsed={collapsed.nodeId}>{collapsed.text}</dd>
        <dt>readout</dt>
        <dd data-readout={readout.nodeId}>{readout.text}</dd>
        <dt>layout</dt>
        <dd data-layout={tree.map((node) => node.kind).join(',')}>{String(layout.length)}</dd>
        <dt>wizard</dt>
        <dd data-step={wizard.stepId} data-step-index={String(step.index)}>
          {wizard.visibleStepIds.join(',')}
        </dd>
        <dt>gate</dt>
        <dd data-gate={primaryGate?.gateId ?? 'none'} data-open={String(lineGate?.open ?? false)}>
          {String(state.verdict)}
        </dd>
        <dt>state</dt>
        <dd data-dirty={String(state.isDirty)} data-valid={String(state.isValid)}>
          {state.blockers.length}
        </dd>
        <dt>handle</dt>
        <dd data-handle={typeof handle.getState}>{typeof handle.exportSubmission}</dd>
        <dt>publish</dt>
        <dd
          data-publish={publish.sequence}
          data-publish-record-changed={String(publish.trace.recordChanged)}
        >
          {publish.sequence}
        </dd>
        <dt>summary</dt>
        <dd data-summary={summary?.items.length ?? 0}>{summary?.kind ?? 'none'}</dd>
      </dl>
    </section>
  );
}

/** The full control set, bound to the advanced fixture. */
export function SsrControlSet(): ReactElement {
  const fields = useFields();
  return (
    <div data-form="ssr-control-set">
      <Chrome />
      {SCALARS.map((fieldId) => {
        const declaration = declarationOf(fields, fieldId);
        return declaration.fields === undefined ? (
          <ScalarControl key={fieldId} fieldId={fieldId} />
        ) : null;
      })}
      <ArrayControl fieldId="f_rows" />
      <BufferControl fieldId="f_amount" />
      <OptionControl fieldId="f_choice" />
      <OptionControl fieldId="f_slot" />
    </div>
  );
}

/**
 * A host loader that counts the requests it answered.
 *
 * The counter is closed over rather than kept at module scope on purpose. A module-level counter
 * is state one case bequeaths to the next: a client render that loads options leaves it non-zero,
 * and a server render in another case then reads that history instead of its own. A caller that
 * wants to prove "this render started no request" asks for a loader it owns.
 */
/** The empty page every counted loader answers, structurally an `OptionPage<WireValue>`. */
export interface EmptyOptionPage {
  readonly items: readonly never[];
  readonly nextCursor: null;
}

export interface CountedLoader {
  /**
   * Declared with no parameters so a case can call it directly; a function of fewer parameters
   * is assignable to `OptionLoader`, which is the only way it is used.
   */
  readonly source: () => Promise<EmptyOptionPage>;
  readonly count: () => number;
}

export function countedLoader(): CountedLoader {
  let requests = 0;
  return {
    source: () => {
      requests += 1;
      return Promise.resolve({ items: [], nextCursor: null });
    },
    count: () => requests,
  };
}

/** The default host loaders; a server render must not call any of them. */
const NEVER_LOADED: OptionLoader = countedLoader().source;

/** Props the two renderers share, so the markup comparison differs only by renderer. */
export const SSR_PROPS = {
  compiled: ADVANCED_SCHEMA,
  initialValues: ADVANCED_VALUES,
  access: ADVANCED_ACCESS,
  idPrefix: 'ssr-proof',
  optionSources: { s_choice: NEVER_LOADED, s_slots: NEVER_LOADED, s_row_choice: NEVER_LOADED },
} satisfies FormProviderProps;

/** The props a case may vary without changing the tree; the defaults are the shared ones. */
export interface SsrFormProps {
  readonly onPublish?: FormProviderProps['onPublish'];
  readonly optionSources?: FormProviderProps['optionSources'];
}

/** The one tree both the server string and the client root render. */
export function SsrForm({ onPublish, optionSources }: SsrFormProps): ReactElement {
  return (
    <FormProvider
      {...SSR_PROPS}
      {...(optionSources === undefined ? {} : { optionSources })}
      {...(onPublish === undefined ? {} : { onPublish })}
    >
      <SsrControlSet />
    </FormProvider>
  );
}
