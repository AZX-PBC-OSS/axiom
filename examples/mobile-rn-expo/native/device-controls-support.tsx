import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type {
  OptionLoader,
  QueryDefer,
  RenderTranslate,
  ShowErrorsPolicy,
} from '@azx-pbc/axiom-react';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { HostActionsContext, HostCopyContext, RenderedForm, hostCopy } from '@azx-pbc/axiom-native';
import type { HostActions } from '@azx-pbc/axiom-native';

/**
 * Shared mount and query harness for mounted React Native device-control suites.
 *
 * `react-native` resolves to `react-native-web` in the native Vitest lane, so these helpers mount
 * real `RenderedForm` controls with real `TextInput`, `Pressable`, and `Switch` elements in jsdom.
 */

/** The one failure the option-group cases make visible, in the words their translator states. */
export const CHECK_FAILURE = 'This answer needs attention.';

export const LABELS: Readonly<Record<string, string>> = {
  'l.pick': 'Pick one',
  'l.on': 'On',
  'l.off': 'Off',
  'l.tags': 'Tags',
  'l.flags': 'Flags',
  'l.moments': 'Moments',
  'l.clock': 'Clock',
  'l.when': 'Starts at',
  'l.wait': 'Wait time',
  'l.site': 'Site address',
  'l.phone': 'Phone',
  'l.source': 'Source values',
  'l.rank': 'Priority order',
  'l.first': 'First',
  'l.second': 'Second',
  'l.unavailable': 'Not available with this record',
  'l.note': 'Note',
  'l.price': 'Price',
  'l.rate': 'Rate',
  'l.pct': 'Share',
  'l.qty': 'Quantity',
  'l.photo': 'Site photo',
  'l.location': 'Site location',
  'l.code': 'Asset barcode',
  'l.slot': 'Visit window',
  'l.start': 'Earliest date',
  'l.end': 'Latest date',
  'l.check': CHECK_FAILURE,
};

export const translate: RenderTranslate = (key) => LABELS[key] ?? key;

export function schemaOf(fields: readonly CompiledField[]): CompiledSchema {
  return {
    schemaId: 's_device_controls',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: fields.map((field) => ({
          kind: 'field' as const,
          fieldId: field.fieldId,
          colSpan: 1,
        })),
      },
    ],
  };
}

/**
 * The compiled document plus one block-severity check that fails, so the control has an active
 * error beside it. A `validate` rule speaks for a scalar field and for a whole array alike, which
 * a requirement does not: an array's presence is reported by the summary rather than under the
 * control.
 */
export function failingDocument(fields: readonly CompiledField[], fieldId: string): CompiledSchema {
  const schema = schemaOf(fields);
  const rule: CompiledRule = {
    ruleId: `r_${fieldId}_check`,
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'l.check',
    expr: { kind: 'literal', domain: 'boolean', value: false },
  };
  return { ...schema, rules: [rule] };
}

/** One binding's committed value as canonical text, so a write can be asserted. */
export function FieldValueReader({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <span data-testid={`value:${fieldId}`}>{JSON.stringify(field.value ?? null)}</span>;
}

export function mount(
  fields: readonly CompiledField[],
  initialValues: Readonly<Record<string, WireValue>>,
  observedFieldId: string,
  optionSources?: Readonly<Record<string, OptionLoader>>,
  actions: HostActions = {},
): void {
  mountCompiled({
    compiled: schemaOf(fields),
    initialValues,
    observedFieldId,
    actions,
    ...(optionSources === undefined ? {} : { optionSources }),
  });
}

/** One session to mount: the document, the record it opens with, and the host's ports. */
export interface SessionToMount {
  readonly compiled: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly observedFieldId: string;
  readonly access?: readonly AccessEntry[];
  readonly optionSources?: Readonly<Record<string, OptionLoader>>;
  readonly actions?: HostActions;
  /** The host's search debounce port; absent leaves option search refused. */
  readonly defer?: QueryDefer;
  /** The session's reveal policy; `'touched'` is the provider's own default. */
  readonly showErrors?: ShowErrorsPolicy;
  /**
   * The language the form speaks and reads numbers in.
   *
   * It reaches the tree twice from one choice: the copy catalogue states the sentences, and
   * `RenderedForm` publishes it as the locale its buffered entries read their marks under. Omit
   * it to follow the session's resolved locale and its catalogue.
   */
  readonly locale?: string;
  /** A host control beside the form, for driving a real session operation. */
  readonly accessory?: ReactElement;
  /**
   * The tree to mount in place of the plain form, for a case that wraps it.
   *
   * A case that has to change the session's language while the controls stay mounted composes its
   * own `RenderedForm` so the provider wiring and the value reader still come from here.
   */
  readonly form?: ReactElement;
}

/**
 * Mounts one already-compiled document, which is what a case needs when it states rules, messages
 * or identities a field list alone cannot carry.
 *
 * `showErrors: 'always'` paints every decided failure at once, which is how a case shows the error
 * beside a control without a submit whose only job is to reveal it.
 */
export function mountCompiled({
  compiled,
  initialValues,
  observedFieldId,
  access: requestedAccess,
  optionSources,
  actions = {},
  defer,
  showErrors = 'touched',
  locale,
  accessory,
  form: requestedForm,
}: SessionToMount): void {
  const access: readonly AccessEntry[] =
    requestedAccess ??
    compiled.fields.map((field) => ({
      fieldId: field.fieldId,
      access: 'read_write',
    }));
  const plainForm = (
    <RenderedForm
      fields={compiled.fields}
      translate={translate}
      {...(locale === undefined ? {} : { locale })}
    />
  );
  const form = requestedForm ?? plainForm;
  render(
    <HostActionsContext.Provider value={actions}>
      <FormProvider
        compiled={compiled}
        initialValues={initialValues}
        access={access}
        idFactory={seededIdFactory(compiled.schemaId)}
        showErrors={showErrors}
        {...(optionSources === undefined ? {} : { optionSources })}
        {...(defer === undefined ? {} : { defer })}
      >
        {locale === undefined ? (
          form
        ) : (
          <HostCopyContext.Provider value={hostCopy(locale)}>{form}</HostCopyContext.Provider>
        )}
        <FieldValueReader fieldId={observedFieldId} />
        {accessory}
      </FormProvider>
    </HostActionsContext.Provider>,
  );
}

export function controlOf(fieldId: string): HTMLElement {
  return screen.getByTestId(`control:${fieldId}:`);
}

export function inputOf(fieldId: string): HTMLInputElement {
  const input = controlOf(fieldId).querySelector('input, textarea');
  if (!(input instanceof HTMLInputElement)) throw new Error(`no text entry for ${fieldId}`);
  return input;
}

export function valueOf(fieldId: string): string {
  return screen.getByTestId(`value:${fieldId}`).textContent ?? '';
}
