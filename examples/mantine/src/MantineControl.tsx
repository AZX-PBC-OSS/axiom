import {
  Button,
  Checkbox,
  Fieldset,
  FileInput,
  Group,
  Input,
  MultiSelect,
  NumberInput,
  Pill,
  Radio,
  Rating,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  TagsInput,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { DateInput, DateTimePicker, TimeInput } from '@mantine/dates';
import {
  renderValueText,
  useAsyncOptions,
  useField,
  useForm,
  useSchema,
} from '@azx-pbc/axiom-react';
import type { FieldProps, RenderControlNode, RenderTranslate } from '@azx-pbc/axiom-react';
import {
  AxiomDecimal,
  COUNTRY_CODE_PATTERN,
  DECIMAL_TEXT_PATTERN,
  DURATION_UNITS,
  WriteRefusedError,
  asDecimalString,
  canonicalDecimal,
  compareDecimalTexts,
  isRecord,
  sameWireValue,
  sha256HexOfBytes,
  signatureBinding,
} from '@azx-pbc/axiom-runtime';
import type { DurationUnit, EngineOperation, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactElement, ReactNode } from 'react';
import { HOST_COPY, errorSentence } from './host-copy';
import { useBarcodeScan, usePositionCapture } from './host-actions';
import type { CapturedPosition } from './host-actions';

/**
 * One control, painted from its declared hint with a Mantine component.
 *
 * The binding owns the value, the ids and the answer to whether a write is offered; Mantine owns
 * the markup and its own stylesheet. Nothing in this file imports Axiom UI or Axiom CSS, and
 * nothing reads `field.value` for an input a writer owns: an input edits `useField`'s text and
 * writes it back through `setValue`. Structured wire values — a duration, an address, a
 * coordinate, a quantity, a timeslot — are composed from host components and written only when
 * the record the wire admits is complete.
 */

/** How one declared hint is painted. */
type Family =
  | 'text'
  | 'barcode'
  | 'textarea'
  | 'integer'
  | 'decimal'
  | 'money'
  | 'percentage'
  | 'quantity'
  | 'slider'
  | 'select'
  | 'multiselect'
  | 'checkbox'
  | 'switch'
  | 'radio'
  | 'date'
  | 'datetime'
  | 'time'
  | 'duration'
  | 'address'
  | 'coordinate'
  | 'tags'
  | 'rank'
  | 'rating'
  | 'likert'
  | 'timeslot'
  | 'media'
  | 'signature'
  | 'readonly';

/**
 * The control-to-affordance table, keyed by the hint the artifact declares.
 *
 * Every hint the language defines is painted. There is no `readonly` arm: a control the table did
 * not know would be a silent hole in the host's claim, so the switch ends in `never` and adding a
 * hint to the runtime fails typecheck here.
 */
function familyOf(node: RenderControlNode): Family {
  switch (node.control) {
    case 'text':
    case 'email':
    case 'phone':
    case 'url':
    case 'password':
      return 'text';
    // A barcode is a text entry with a host read beside it: the value is a string and the hints
    // ask the platform for no autofill, correction or capitalisation. The manual entry is the
    // baseline, so a page with no scanner paints exactly the text field.
    case 'barcode':
      return 'barcode';
    case 'textarea':
      return 'textarea';
    case 'integer':
      return 'integer';
    case 'decimal':
      return 'decimal';
    case 'money':
      return 'money';
    case 'percentage':
      return 'percentage';
    case 'quantity':
      return 'quantity';
    case 'slider':
      return 'slider';
    case 'select':
    case 'combobox':
      return 'select';
    case 'multiselect':
      return paintsCodeList(node) ? 'multiselect' : 'readonly';
    case 'checkbox':
      return 'checkbox';
    case 'switch':
      return 'switch';
    case 'radio':
      return 'radio';
    case 'date':
      return 'date';
    case 'datetime':
      return 'datetime';
    case 'time':
      return 'time';
    case 'duration':
      return 'duration';
    case 'address':
      return 'address';
    case 'map':
      // Mantine ships no map. The host brings its own map component through its own page; this
      // adapter paints the coordinate editor, which is the same value the map would write and is
      // the only path that works with no tiles, no network and no location permission.
      return 'coordinate';
    case 'tags':
      return paintsCodeList(node) ? 'tags' : 'readonly';
    case 'rank':
      return paintsCodeList(node) ? 'rank' : 'readonly';
    case 'rating':
      return 'rating';
    case 'likert':
      return 'likert';
    case 'timeslot':
      return 'timeslot';
    case 'media_capture':
      return 'media';
    case 'signature_capture':
      return 'signature';
    default:
      return assertNeverControl(node.control);
  }
}

function assertNeverControl(value: never): never {
  throw new Error(`unreachable control: ${JSON.stringify(value)}`);
}

/**
 * Whether a list control can name every code in the item domain.
 *
 * `Multiselect`, `TagsInput` and the rank list paint an option's label and hold the code as
 * text. The two item domains whose codes are text or safe integers are therefore answerable;
 * an array of money, quantity or duration items is not a list of labels, and the host paints
 * its value with a stated note rather than writing strings the wire would refuse.
 */
function paintsCodeList(node: RenderControlNode): boolean {
  const primitive = node.declaration.items?.primitive;
  return primitive === 'string' || primitive === 'integer';
}

/** One list selection as the item domain's own wire values. */
function codeListValue(node: RenderControlNode, codes: readonly string[]): WireValue[] {
  return node.declaration.items?.primitive === 'integer'
    ? codes.map((code) => Number.parseInt(code, 10))
    : [...codes];
}

/** The label with the required marker a sighted user reads; `aria-required` carries the fact. */
function requiredLabel(label: string, required: boolean): ReactNode {
  if (!required) return label;
  return (
    <>
      {label}
      <span aria-hidden="true"> *</span>
    </>
  );
}

/** The first revealed failure as a sentence, or `undefined` when the control is silent. */
function revealedError(
  field: FieldProps,
  label: string,
  translate: RenderTranslate,
): string | undefined {
  if (!field.showError) return undefined;
  const first = field.visibleErrors[0];
  return first === undefined ? undefined : errorSentence(first, label, translate);
}

/**
 * The ids a composite control's own element announces: its help, then its failure.
 *
 * A member of a group cannot rely on Mantine's wrapper linking them for it, so the group's
 * members name the same description and error the binding already owns.
 */
function describedByOf(field: FieldProps, error: string | undefined): string | undefined {
  const ids = [
    field.a11y.descriptionId,
    error === undefined ? undefined : field.a11y.errorId,
  ].filter((entry): entry is string => entry !== undefined);
  return ids.length === 0 ? undefined : ids.join(' ');
}

/** The props the Mantine input wrapper needs to paint one binding's label, help and failure. */
interface InputProps {
  readonly id: string;
  readonly label: ReactNode;
  readonly required: boolean;
  readonly withAsterisk: boolean;
  readonly disabled: boolean;
  readonly 'aria-required': boolean;
  readonly 'aria-invalid': boolean;
  readonly description?: string;
  readonly descriptionProps?: { readonly id: string };
  readonly error?: string;
  readonly errorProps?: { readonly id: string };
}

/**
 * Props every Mantine input shares, so an error and a help line are wired the same way.
 *
 * The `*Props.id` overrides are the point: the binding already owns the description and failure
 * ids, and Mantine reads the wrapper's ids into the control's `aria-describedby`. A host that
 * lets Mantine generate its own ids would leave `field.a11y.errorId` pointing at nothing, which
 * is the dangling IDREF the binding exists to prevent.
 */
function inputProps(
  field: FieldProps,
  node: RenderControlNode,
  translate: RenderTranslate,
): InputProps {
  const label = translate(node.declaration.labelKey ?? node.fieldId);
  const error = revealedError(field, label, translate);
  return {
    id: field.a11y.controlId,
    label: requiredLabel(node.label, field.a11y.required),
    required: field.a11y.required,
    withAsterisk: field.a11y.required,
    disabled: field.disabled,
    'aria-required': field.a11y.required,
    'aria-invalid': field.a11y.invalid,
    ...(node.description === undefined
      ? {}
      : {
          description: node.description,
          ...(field.a11y.descriptionId === undefined
            ? {}
            : { descriptionProps: { id: field.a11y.descriptionId } }),
        }),
    ...(error === undefined ? {} : { error, errorProps: { id: field.a11y.errorId } }),
  };
}

export function MantineControl({
  node,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement | null {
  const field = useField(node.fieldId, rowKey);
  if (!field.visible) return null;
  const family = familyOf(node);
  if (family === 'signature') {
    return <SignatureControl node={node} field={field} translate={translate} />;
  }
  if (field.maskedText !== undefined) {
    return (
      <ReadOnlyValue
        field={field}
        node={node}
        translate={translate}
        text={field.maskedText}
        note="The value is withheld."
      />
    );
  }
  if (family === 'media') {
    return field.mayWrite ? (
      <MediaControl node={node} field={field} translate={translate} />
    ) : (
      <ReadOnlyValue field={field} node={node} translate={translate} text={field.text} />
    );
  }
  // A control with no read-only state is painted as its value when the session will not accept a
  // write. A text input is the one exception, and only for the false answer that is exactly
  // `read_only`, where it may stay focusable and copyable.
  if (!field.mayWrite) {
    if (field.readOnly && (family === 'text' || family === 'textarea' || family === 'barcode')) {
      return <TextInput {...inputProps(field, node, translate)} readOnly value={field.text} />;
    }
    return (
      <ReadOnlyValue
        field={field}
        node={node}
        translate={translate}
        text={field.text}
        {...(family === 'address' || family === 'coordinate'
          ? { note: 'A structured value reads through the host formatter.' }
          : {})}
      />
    );
  }
  const shared = inputProps(field, node, translate);
  switch (family) {
    case 'text':
      return (
        <TextInput
          {...shared}
          type={node.hints.web.type}
          autoComplete={node.hints.web.autoComplete}
          autoCorrect={node.hints.web.autoCorrect}
          autoCapitalize={node.hints.web.autoCapitalize}
          {...(node.hints.web.inputMode === undefined
            ? {}
            : { inputMode: node.hints.web.inputMode })}
          value={field.text}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            const next = event.currentTarget.value;
            if (next === '') field.setNull();
            else field.setValue(next);
          }}
        />
      );
    case 'textarea':
      return (
        <Textarea
          {...shared}
          autosize
          minRows={2}
          value={field.text}
          onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
            const next = event.currentTarget.value;
            if (next === '') field.setNull();
            else field.setValue(next);
          }}
        />
      );
    case 'barcode':
      // Rebinding retires the old entry's pending scan through its unmount guard.
      return (
        <BarcodeControl
          key={field.bindingKey}
          node={node}
          field={field}
          shared={shared}
          translate={translate}
        />
      );
    case 'integer':
      return (
        <NumberInput
          {...shared}
          allowDecimal={false}
          allowNegative={false}
          hideControls
          {...numberBounds(node)}
          value={typeof field.value === 'number' ? field.value : ''}
          onChange={(value) => {
            if (typeof value === 'number') field.setValue(value);
            else field.setNull();
          }}
        />
      );
    case 'decimal':
      return <DecimalControl node={node} field={field} shared={shared} />;
    case 'money':
      return <MoneyControl node={node} field={field} shared={shared} />;
    case 'percentage':
      return <PercentageControl node={node} field={field} shared={shared} />;
    case 'quantity':
      return <QuantityControl node={node} field={field} shared={shared} />;
    case 'slider':
      return <SliderControl node={node} field={field} shared={shared} />;
    case 'select':
      return <ChoiceControl node={node} field={field} shared={shared} translate={translate} />;
    case 'multiselect':
      return (
        <MultiSelect
          {...shared}
          data={optionsOf(node, translate)}
          value={selectedCodes(field)}
          onChange={(values) => {
            field.setValue(codeListValue(node, values));
          }}
        />
      );
    case 'checkbox':
      return (
        <Checkbox
          id={shared.id}
          label={shared.label}
          required={shared.required}
          disabled={shared.disabled}
          aria-required={shared['aria-required']}
          aria-invalid={shared['aria-invalid']}
          {...(shared.description === undefined ? {} : { description: shared.description })}
          {...(shared.error === undefined ? {} : { error: shared.error })}
          checked={field.value === true}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            field.setValue(event.currentTarget.checked);
          }}
        />
      );
    case 'switch':
      return (
        <Switch
          id={shared.id}
          label={shared.label}
          required={shared.required}
          disabled={shared.disabled}
          aria-required={shared['aria-required']}
          aria-invalid={shared['aria-invalid']}
          {...(shared.description === undefined ? {} : { description: shared.description })}
          {...(shared.error === undefined ? {} : { error: shared.error })}
          checked={field.value === true}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            field.setValue(event.currentTarget.checked);
          }}
        />
      );
    case 'radio':
      return <RadioControl node={node} field={field} shared={shared} translate={translate} />;
    case 'date':
      return <DateControl field={field} shared={shared} />;
    case 'datetime':
      return <DateTimeControl field={field} shared={shared} />;
    case 'time':
      return <TimeControl field={field} shared={shared} />;
    case 'duration':
      return <DurationControl node={node} field={field} shared={shared} />;
    case 'address':
      return <AddressControl node={node} field={field} translate={translate} />;
    case 'coordinate':
      return <CoordinateControl node={node} field={field} translate={translate} />;
    case 'tags':
      return (
        <TagsInput
          {...shared}
          data={optionsOf(node, translate)}
          value={selectedCodes(field)}
          onChange={(values) => {
            field.setValue(codeListValue(node, values));
          }}
        />
      );
    case 'rank':
      return <RankControl node={node} field={field} shared={shared} translate={translate} />;
    case 'rating':
      return <RatingControl node={node} field={field} translate={translate} />;
    case 'likert':
      return <LikertControl node={node} field={field} shared={shared} translate={translate} />;
    case 'timeslot':
      return <TimeslotControl node={node} field={field} shared={shared} translate={translate} />;
    case 'readonly':
      return (
        <ReadOnlyValue
          field={field}
          node={node}
          translate={translate}
          text={field.text}
          note={`This host paints a list of string or integer codes; this array holds ${String(node.declaration.items?.primitive ?? 'unknown')} items.`}
        />
      );
    default:
      return assertNeverFamily(family);
  }
}

function assertNeverFamily(value: never): never {
  throw new Error(`unreachable control family: ${JSON.stringify(value)}`);
}

/** The declared option domain as Mantine's `{ value, label }` rows. */
function optionsOf(
  node: RenderControlNode,
  translate: RenderTranslate,
): readonly { readonly value: string; readonly label: string }[] {
  const options = node.declaration.options;
  if (options === undefined) return [];
  return options.map((option) => ({
    value: String(option.code),
    label: translate(option.labelKey),
  }));
}

/** The label of one declared option code, for a control that names it in an accessible string. */
function optionLabel(node: RenderControlNode, translate: RenderTranslate, code: string): string {
  return optionsOf(node, translate).find((option) => option.value === code)?.label ?? code;
}

/** The selected codes of an array field, filtered to the strings a Mantine list can show. */
function selectedCodes(field: FieldProps): string[] {
  if (!Array.isArray(field.value)) return [];
  return field.value
    .filter(
      (entry): entry is string | number => typeof entry === 'string' || typeof entry === 'number',
    )
    .map((entry) => String(entry));
}

/** The declared numeric bounds a number input presents, when the declaration states them. */
function numberBounds(node: RenderControlNode): { readonly min?: number; readonly max?: number } {
  const { minimum, maximum } = node.declaration;
  return {
    ...(typeof minimum === 'number' ? { min: minimum } : {}),
    ...(typeof maximum === 'number' ? { max: maximum } : {}),
  };
}

/** A finite number as canonical decimal text, or `undefined` when it has no exact spelling. */
function canonicalText(amount: number): string | undefined {
  if (!Number.isFinite(amount)) return undefined;
  try {
    return canonicalDecimal(new AxiomDecimal(amount));
  } catch {
    return undefined;
  }
}

/**
 * A select over a declared domain.
 *
 * A boolean's codes are the strings `true` and `false` while its wire value is a JSON boolean, so
 * the conversion happens here rather than writing the code. A string or integer domain writes the
 * option's own code.
 */
function ChoiceControl({
  node,
  field,
  shared,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
  readonly translate: RenderTranslate;
}): ReactElement {
  const options = optionsOf(node, translate);
  const primitive = node.declaration.primitive;
  const value =
    typeof field.value === 'string' || typeof field.value === 'number'
      ? String(field.value)
      : typeof field.value === 'boolean'
        ? String(field.value)
        : null;
  return (
    <Select
      {...shared}
      clearable
      data={options}
      value={value}
      onChange={(chosen) => {
        if (chosen === null) {
          field.setNull();
          return;
        }
        if (primitive === 'boolean') field.setValue(chosen === 'true');
        else if (primitive === 'integer') field.setValue(Number.parseInt(chosen, 10));
        else field.setValue(chosen);
      }}
    />
  );
}

/**
 * A barcode: the code the reader types, with the page's scan trigger beside it.
 *
 * The manual entry is the baseline and is always offered. The trigger exists only when the page
 * supplies a scanner, so a page with none paints the text field alone rather than a button that
 * could not answer. A scan replaces the code the reader holds; a cancel (`undefined` or the empty
 * string) keeps it, because cancelling is not an answer to the question.
 */
function BarcodeControl({
  node,
  field,
  shared,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
  readonly translate: RenderTranslate;
}): ReactElement {
  const scan = useBarcodeScan();
  const [scanning, setScanning] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const inFlight = useRef(false);
  const manualEditVersion = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const label = translate(node.declaration.labelKey ?? node.fieldId);
  const failureId = `${shared.id}-barcode-failure`;
  const describedBy = [
    describedByOf(field, shared.error),
    failure === undefined ? undefined : failureId,
  ]
    .filter((entry): entry is string => entry !== undefined && entry !== '')
    .join(' ');
  /**
   * One code written through the binding, whether it came from the scanner or the keyboard.
   *
   * An emptied entry records absence rather than the empty string, which `empty("")` does not
   * count as unanswered. An accepted write retires the scan refusal, because the reader has now
   * supplied the code that sentence asked them for; a refused one states itself instead.
   */
  const write = (code: string | null): void => {
    try {
      if (code === null) field.setNull();
      else field.setValue(code);
      setFailure(undefined);
    } catch (error) {
      if (!(error instanceof WriteRefusedError)) throw error;
      setFailure(HOST_COPY.barcodeFailed());
    }
  };
  const settle = (scanned: unknown, editVersion: number): void => {
    // The host is a runtime boundary too: only a string is a decoded code. In particular, null
    // must not become the authored empty value.
    if (scanned !== undefined && typeof scanned !== 'string') {
      fail(scanned, editVersion);
      return;
    }
    inFlight.current = false;
    if (!mounted.current) return;
    setScanning(false);
    // A newer manual answer owns the field. The old scan still clears pending, but neither its
    // value nor its failure may replace what the reader has since typed.
    if (editVersion !== manualEditVersion.current) return;
    if (scanned === undefined || scanned === '') return;
    write(scanned);
  };
  const fail = (reason: unknown, editVersion: number): void => {
    inFlight.current = false;
    if (!mounted.current) return;
    setScanning(false);
    if (editVersion !== manualEditVersion.current) return;
    const detail = reason instanceof Error && reason.message !== '' ? reason.message : undefined;
    setFailure(HOST_COPY.barcodeFailed(detail));
  };
  const startScan = (): void => {
    if (scan === undefined || inFlight.current) return;
    inFlight.current = true;
    setScanning(true);
    const editVersion = manualEditVersion.current;
    try {
      void scan(label).then(
        (scanned) => settle(scanned, editVersion),
        (error: unknown) => fail(error, editVersion),
      );
    } catch (error) {
      fail(error, editVersion);
    }
  };
  const entry = (
    <TextInput
      {...shared}
      {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
      aria-invalid={shared['aria-invalid'] || failure !== undefined}
      type={node.hints.web.type}
      {...(node.hints.web.inputMode === undefined ? {} : { inputMode: node.hints.web.inputMode })}
      autoComplete={node.hints.web.autoComplete}
      autoCorrect={node.hints.web.autoCorrect}
      autoCapitalize={node.hints.web.autoCapitalize}
      spellCheck={false}
      value={field.text}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        manualEditVersion.current += 1;
        const text = event.currentTarget.value;
        write(text === '' ? null : text);
      }}
    />
  );
  const alert =
    failure === undefined ? null : (
      <Text size="sm" c="red" role="alert" id={failureId}>
        {failure}
      </Text>
    );
  if (scan === undefined) {
    return (
      <>
        {entry}
        {alert}
      </>
    );
  }
  return (
    <>
      <Group align="flex-end" gap="xs" wrap="nowrap">
        <div style={{ flex: 1 }}>{entry}</div>
        <Button
          size="compact-md"
          variant="default"
          aria-label={HOST_COPY.scanBarcode(label)}
          disabled={scanning || field.disabled}
          aria-busy={scanning ? true : undefined}
          onClick={startScan}
        >
          {HOST_COPY.scan}
        </Button>
      </Group>
      <Text size="sm" c="dimmed" role="status">
        {scanning ? HOST_COPY.barcodeScanning : ''}
      </Text>
      {alert}
    </>
  );
}

/** A decimal: Mantine's number input, writing the canonical text the wire holds. */
function DecimalControl({
  node,
  field,
  shared,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
}): ReactElement {
  return (
    <NumberInput
      {...shared}
      decimalScale={12}
      hideControls
      {...numberBounds(node)}
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={(value) => {
        if (typeof value !== 'number') {
          field.setNull();
          return;
        }
        const text = canonicalText(value);
        if (text !== undefined) field.setValue(text);
      }}
    />
  );
}

/**
 * A money amount as a number in major units, written as the closed `{ minor, currency, scale }`.
 *
 * The declaration's `scale` is the denominating authority, so the control converts in one place
 * and writes minor units as text. No float reaches the wire: the multiplication is rounded and
 * checked before it is stringified, and a magnitude past the safe integer range is not written.
 */
function MoneyControl({
  node,
  field,
  shared,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
}): ReactElement {
  const currency = node.declaration.currency ?? '';
  const scale = node.declaration.scale ?? 2;
  const factor = 10 ** scale;
  const committed = moneyMajorOf(field.value);
  return (
    <NumberInput
      {...shared}
      decimalScale={scale}
      fixedDecimalScale
      hideControls
      {...(currency === '' ? {} : { suffix: ` ${currency}` })}
      value={committed ?? ''}
      onChange={(value) => {
        if (typeof value !== 'number') {
          field.setNull();
          return;
        }
        const minor = Math.round(value * factor);
        if (!Number.isSafeInteger(minor)) return;
        field.setValue({ minor: String(minor), currency, scale });
      }}
    />
  );
}

/** The major-unit amount a stored money value states, or `undefined` for another shape. */
function moneyMajorOf(value: WireValue | undefined): number | undefined {
  if (!isRecord(value)) return undefined;
  const minor = value['minor'];
  const scale = value['scale'];
  if (typeof minor !== 'string' || typeof scale !== 'number') return undefined;
  const amount = Number(minor);
  if (!Number.isSafeInteger(amount)) return undefined;
  return amount / 10 ** scale;
}

/** A percentage: the number input with the unit the hint names, writing the primitive's value. */
function PercentageControl({
  node,
  field,
  shared,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
}): ReactElement {
  const integer = node.declaration.primitive === 'integer';
  return (
    <NumberInput
      {...shared}
      allowDecimal={!integer}
      allowNegative={false}
      {...(integer ? {} : { decimalScale: 6 })}
      hideControls
      suffix="%"
      value={
        integer
          ? typeof field.value === 'number'
            ? field.value
            : ''
          : typeof field.value === 'string'
            ? field.value
            : ''
      }
      onChange={(value) => {
        if (typeof value !== 'number') {
          field.setNull();
          return;
        }
        if (integer) {
          if (Number.isSafeInteger(value) && value >= 0) field.setValue(value);
          return;
        }
        const text = canonicalText(value);
        if (text !== undefined) field.setValue(text);
      }}
    />
  );
}

/**
 * A measured quantity: the number and the declared unit codes, writing `{ value, unit }`.
 *
 * `value` is canonical decimal text at the declaration's scale, so the control writes the text
 * the wire holds rather than a float. v1 defines no unit conversion, so changing the unit keeps
 * the amount and states the new measure.
 */
function QuantityControl({
  node,
  field,
  shared,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
}): ReactElement {
  const units = node.declaration.units ?? [];
  const stored = quantityOf(field.value);
  const unit = stored !== undefined && units.includes(stored.unit) ? stored.unit : (units[0] ?? '');
  const committed = stored === undefined ? undefined : Number.parseFloat(stored.value);
  const write = (amount: number, nextUnit: string): void => {
    const text = canonicalText(amount);
    if (text === undefined || nextUnit === '') return;
    field.setValue({ value: text, unit: nextUnit });
  };
  return (
    <Group align="flex-end" gap="xs" wrap="nowrap">
      <NumberInput
        {...shared}
        style={{ flex: 1 }}
        allowDecimal={(node.declaration.scale ?? 0) > 0}
        allowNegative={false}
        decimalScale={node.declaration.scale ?? 0}
        hideControls
        value={committed === undefined ? '' : committed}
        onChange={(value) => {
          if (typeof value !== 'number') {
            field.setNull();
            return;
          }
          write(value, unit);
        }}
      />
      <Select
        aria-label={HOST_COPY.unit}
        data={units.map((code) => ({ value: code, label: code }))}
        value={unit === '' ? null : unit}
        onChange={(chosen) => {
          if (chosen !== null) write(committed ?? 0, chosen);
        }}
        w={110}
      />
    </Group>
  );
}

/** The two members of a stored quantity, when the value is one. */
function quantityOf(
  value: WireValue | undefined,
): { readonly value: string; readonly unit: string } | undefined {
  if (!isRecord(value)) return undefined;
  const amount = value['value'];
  const unit = value['unit'];
  return typeof amount === 'string' && typeof unit === 'string'
    ? { value: amount, unit }
    : undefined;
}

/**
 * A slider over the declared bounds, writing the primitive's own value.
 *
 * The bounds are presentation hints the compiler also compiles into minimum/maximum rules, so
 * the track and the enforcement state one range. A slider with no declared bounds would have
 * no honest track; the control falls back to the input's 0–100 and the value is still the one
 * the user chose.
 */
function SliderControl({
  node,
  field,
  shared,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
}): ReactElement {
  const min = typeof node.declaration.minimum === 'number' ? node.declaration.minimum : 0;
  const max = typeof node.declaration.maximum === 'number' ? node.declaration.maximum : 100;
  const step = typeof node.declaration.step === 'number' ? node.declaration.step : 1;
  const committed =
    typeof field.value === 'number'
      ? field.value
      : typeof field.value === 'string'
        ? Number(field.value)
        : min;
  const labelId = `${field.a11y.controlId}-label`;
  const describedBy = describedByOf(field, shared.error);
  return (
    <Input.Wrapper
      label={shared.label}
      labelElement="div"
      labelProps={{ id: labelId }}
      withAsterisk={shared.withAsterisk}
      {...(shared.description === undefined ? {} : { description: shared.description })}
      {...(shared.descriptionProps === undefined
        ? {}
        : { descriptionProps: shared.descriptionProps })}
      {...(shared.error === undefined ? {} : { error: shared.error })}
      {...(shared.errorProps === undefined ? {} : { errorProps: shared.errorProps })}
    >
      <Slider
        id={field.a11y.controlId}
        aria-labelledby={labelId}
        aria-required={field.a11y.required}
        aria-invalid={field.a11y.invalid}
        {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
        min={min}
        max={max}
        step={step}
        value={committed}
        onChange={(value) => {
          if (node.declaration.primitive === 'integer') field.setValue(value);
          else {
            const text = canonicalText(value);
            if (text !== undefined) field.setValue(text);
          }
        }}
      />
      <Text size="sm" c="dimmed" mt={4}>
        {String(committed)}
      </Text>
    </Input.Wrapper>
  );
}

/** A radio group over a declared domain, writing the code's own wire type. */
function RadioControl({
  node,
  field,
  shared,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
  readonly translate: RenderTranslate;
}): ReactElement {
  const primitive = node.declaration.primitive;
  const value =
    typeof field.value === 'number'
      ? String(field.value)
      : typeof field.value === 'string'
        ? field.value
        : typeof field.value === 'boolean'
          ? String(field.value)
          : null;
  return (
    <Radio.Group
      id={shared.id}
      label={shared.label}
      withAsterisk={shared.withAsterisk}
      disabled={shared.disabled}
      {...(shared.description === undefined ? {} : { description: shared.description })}
      {...(shared.error === undefined ? {} : { error: shared.error })}
      value={value}
      onChange={(chosen) => {
        if (primitive === 'boolean') field.setValue(chosen === 'true');
        else if (primitive === 'integer') field.setValue(Number.parseInt(chosen, 10));
        else field.setValue(chosen);
      }}
    >
      <Group mt="xs">
        {optionsOf(node, translate).map((option) => (
          <Radio key={option.value} value={option.value} label={option.label} />
        ))}
      </Group>
    </Radio.Group>
  );
}

/** A civil date. */
function DateControl({
  field,
  shared,
}: {
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
}): ReactElement {
  return (
    <DateInput
      {...shared}
      valueFormat="YYYY-MM-DD"
      value={typeof field.value === 'string' ? field.value : null}
      onChange={(value) => {
        if (value === null) {
          field.setNull();
          return;
        }
        // The wire date is the canonical civil spelling. `valueFormat` already gives that
        // shape here; dayjs is the host's own normaliser when a kit returns another one.
        field.setValue(dayjs(value).format('YYYY-MM-DD'));
      }}
    />
  );
}

/** An instant: Mantine's date-and-time picker, written as the canonical UTC instant. */
function DateTimeControl({
  field,
  shared,
}: {
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
}): ReactElement {
  const date = typeof field.value === 'string' ? new Date(field.value) : null;
  return (
    <DateTimePicker
      {...shared}
      valueFormat="YYYY-MM-DD HH:mm"
      value={date !== null && !Number.isNaN(date.getTime()) ? date : null}
      onChange={(value) => {
        if (value === null) {
          field.setNull();
          return;
        }
        field.setValue(dayjs(value).toISOString());
      }}
    />
  );
}

/** A clock time on its own, written as `HH:MM` only when the text names one. */
const TIME_PATTERN: RegExp = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/u;

function TimeControl({
  field,
  shared,
}: {
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
}): ReactElement {
  const committed = typeof field.value === 'string' ? field.value : '';
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const shown = draft ?? committed;
  return (
    <TimeInput
      {...shared}
      value={shown}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        const text = event.currentTarget.value;
        setDraft(text);
        // A native time input reports `HH:MM`, or `HH:MM:SS` where a host turns seconds on.
        // A partial reading stays a draft and writes nothing.
        if (TIME_PATTERN.test(text)) field.setValue(text);
        else if (text === '') field.setNull();
      }}
      onBlur={() => {
        setDraft(undefined);
        field.onBlur();
      }}
    />
  );
}

/**
 * A duration: a whole number and the unit the artifact declares, `MODEL-2.1.24`.
 *
 * The unit travels in the value, so the control writes `{ amount, unit }` and never a bare
 * number. v1 fixes one unit per declaration and refuses a value that names another — there is no
 * conversion — so the picker offers exactly the declared unit. It is painted as a Select rather
 * than as text because that is the shape a host's design system gives a measure, and a document
 * declared in `hours` or `seconds` changes it with no code change here.
 */
function DurationControl({
  node,
  field,
  shared,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
}): ReactElement {
  const unit: DurationUnit = node.declaration.unit ?? 'minutes';
  const units = DURATION_UNITS.filter((entry) => entry === unit);
  const committed = durationAmountOf(field.value);
  return (
    <Group align="flex-end" gap="xs" wrap="nowrap">
      <NumberInput
        {...shared}
        style={{ flex: 1 }}
        allowDecimal={false}
        allowNegative={false}
        hideControls
        min={0}
        value={committed === undefined ? '' : committed}
        onChange={(value) => {
          if (typeof value !== 'number') {
            field.setNull();
            return;
          }
          if (Number.isSafeInteger(value) && value >= 0) field.setValue({ amount: value, unit });
        }}
      />
      <Select
        aria-label={HOST_COPY.unit}
        data={units.map((entry) => ({ value: entry, label: entry }))}
        value={unit}
        onChange={() => {
          // The declaration is the only unit the wire admits; choosing the declared unit is a
          // no-op, and `familyOf` never offers another.
        }}
        w={130}
      />
    </Group>
  );
}

function durationAmountOf(value: WireValue | undefined): number | undefined {
  if (!isRecord(value)) return undefined;
  const amount = value['amount'];
  return typeof amount === 'number' ? amount : undefined;
}

/**
 * The upper-case alpha-2 codes this host offers.
 *
 * The list is the host's data, not Axiom's: the wire accepts any upper-case alpha-2 code and
 * validates no world postal format (`MODEL-2.1.25`). A stored code this list does not hold is
 * still shown, so opening a record cannot silently change the reader's country.
 */
const COUNTRY_CODES: readonly string[] = [
  'AU',
  'AT',
  'BE',
  'BR',
  'CA',
  'CH',
  'CL',
  'CN',
  'CZ',
  'DE',
  'DK',
  'ES',
  'FI',
  'FR',
  'GB',
  'GR',
  'HK',
  'IE',
  'IN',
  'IT',
  'JP',
  'KR',
  'MX',
  'MY',
  'NL',
  'NO',
  'NZ',
  'PH',
  'PL',
  'PT',
  'SE',
  'SG',
  'TH',
  'TR',
  'US',
  'ZA',
];

interface AddressParts {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
  readonly country: string;
}

const BLANK_ADDRESS: AddressParts = Object.freeze({
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
});

/** The members a stored address shows, with anything that is not text read as empty. */
function addressPartsOf(value: WireValue | undefined): AddressParts {
  if (!isRecord(value)) return BLANK_ADDRESS;
  const member = (key: keyof AddressParts): string => {
    const raw = value[key];
    return typeof raw === 'string' ? raw : '';
  };
  return {
    line1: member('line1'),
    line2: member('line2'),
    city: member('city'),
    region: member('region'),
    postalCode: member('postalCode'),
    country: member('country'),
  };
}

/**
 * The wire record a draft states, or `undefined` while it is incomplete.
 *
 * Empty optional members are omitted rather than written as empty strings: the wire refuses a
 * present empty member. The required members are trimmed for the same reason: whitespace is a
 * draft, not an address line. A postal code a country never issued stays unstated, matching the
 * optional `postalCode` the wire declares (`MODEL-2.1.25`).
 */
function addressRecordOf(parts: AddressParts): WireRecord | undefined {
  const line1 = parts.line1.trim();
  const line2 = parts.line2.trim();
  const city = parts.city.trim();
  const region = parts.region.trim();
  const postalCode = parts.postalCode.trim();
  const country = parts.country;
  if (line1 === '' || city === '' || !COUNTRY_CODE_PATTERN.test(country)) {
    return undefined;
  }
  return {
    line1,
    city,
    country,
    ...(line2 === '' ? {} : { line2 }),
    ...(region === '' ? {} : { region }),
    ...(postalCode === '' ? {} : { postalCode }),
  };
}

/**
 * Whether the wire requires one address member, so its sub-input states a required marker. A
 * postal code a country never issued is not a failure: `line1`, `city` and `country` are the
 * required three.
 */
function isRequiredAddressMember(member: keyof AddressParts): boolean {
  return member === 'line1' || member === 'city' || member === 'country';
}

/**
 * An address as the closed shape the wire declares: a Fieldset of host inputs.
 *
 * The group is a `fieldset` with the field's own label as its legend, and every member has its
 * own label. A complete record is written on every keystroke that completes it; an incomplete
 * one stays a local draft, so a half-typed address cannot overwrite a stored one.
 */
function AddressControl({
  node,
  field,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly translate: RenderTranslate;
}): ReactElement {
  const label = translate(node.declaration.labelKey ?? node.fieldId);
  const error = revealedError(field, label, translate);
  const published = addressPartsOf(field.value);
  const [draft, setDraft] = useState<AddressParts | undefined>(undefined);
  const shown = draft ?? published;
  const codes =
    shown.country === '' || COUNTRY_CODES.includes(shown.country)
      ? COUNTRY_CODES
      : [shown.country, ...COUNTRY_CODES];
  const change = (member: keyof AddressParts, text: string): void => {
    const next = { ...shown, [member]: text };
    setDraft(next);
    const record = addressRecordOf(next);
    if (record !== undefined && !sameWireValue(record, field.value)) field.setValue(record);
  };
  const describedBy =
    field.a11y.descriptionId === undefined && error === undefined
      ? undefined
      : [field.a11y.descriptionId, error === undefined ? undefined : field.a11y.errorId]
          .filter((entry): entry is string => entry !== undefined)
          .join(' ');
  const member = (id: string, labelText: string, key: keyof AddressParts): ReactElement => (
    <TextInput
      id={id}
      label={labelText}
      value={shown[key]}
      required={isRequiredAddressMember(key)}
      disabled={field.disabled}
      aria-required={isRequiredAddressMember(key)}
      {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        change(key, event.currentTarget.value);
      }}
      onBlur={() => {
        if (addressRecordOf(shown) !== undefined) setDraft(undefined);
        field.onBlur();
      }}
    />
  );
  return (
    <Fieldset
      id={field.a11y.controlId}
      // The group is what a summary link would land on; `-1` makes it focusable by script
      // without adding a tab stop. Its members follow as their own stops.
      tabIndex={-1}
      legend={requiredLabel(node.label, field.a11y.required)}
      disabled={field.disabled}
      aria-required={field.a11y.required}
      aria-invalid={field.a11y.invalid}
      {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
      data-testid={`address-${node.fieldId}`}
    >
      <Stack gap="sm">
        <SimpleGrid cols={2} spacing="sm">
          <div style={{ gridColumn: '1 / -1' }}>
            {member(`${field.a11y.controlId}-line1`, HOST_COPY.addressLine1, 'line1')}
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            {member(`${field.a11y.controlId}-line2`, HOST_COPY.addressLine2, 'line2')}
          </div>
          {member(`${field.a11y.controlId}-city`, HOST_COPY.addressCity, 'city')}
          {member(`${field.a11y.controlId}-region`, HOST_COPY.addressRegion, 'region')}
          {member(`${field.a11y.controlId}-postal`, HOST_COPY.addressPostalCode, 'postalCode')}
          <Select
            id={`${field.a11y.controlId}-country`}
            label={HOST_COPY.addressCountry}
            data={codes.map((code) => ({ value: code, label: code }))}
            value={shown.country === '' ? null : shown.country}
            disabled={field.disabled}
            required
            aria-required
            {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
            onChange={(code) => {
              change('country', code ?? '');
            }}
            onBlur={() => {
              if (addressRecordOf(shown) !== undefined) setDraft(undefined);
              field.onBlur();
            }}
          />
        </SimpleGrid>
        {node.description === undefined || field.a11y.descriptionId === undefined ? null : (
          <Input.Description id={field.a11y.descriptionId}>{node.description}</Input.Description>
        )}
        {error === undefined ? null : <Input.Error id={field.a11y.errorId}>{error}</Input.Error>}
      </Stack>
    </Fieldset>
  );
}

interface CoordinateParts {
  readonly latitude: string;
  readonly longitude: string;
  readonly accuracy: string;
}

const BLANK_COORDINATE: CoordinateParts = Object.freeze({
  latitude: '',
  longitude: '',
  accuracy: '',
});

function coordinatePartsOf(value: WireValue | undefined): CoordinateParts | undefined {
  if (!isRecord(value)) return undefined;
  const latitude = value['latitude'];
  const longitude = value['longitude'];
  const accuracy = value['accuracy'];
  if (typeof latitude !== 'string' || typeof longitude !== 'string') return undefined;
  return {
    latitude,
    longitude,
    accuracy: typeof accuracy === 'string' ? accuracy : '',
  };
}

/** A decimal-degree member inside its range, or `undefined` when the text is not one. */
function coordinateMember(text: string, low: string, high: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed === '' || trimmed === '-0' || !DECIMAL_TEXT_PATTERN.test(trimmed)) return undefined;
  const value = asDecimalString(trimmed);
  if (compareDecimalTexts(value, asDecimalString(low)) < 0) return undefined;
  if (compareDecimalTexts(value, asDecimalString(high)) > 0) return undefined;
  return value;
}

/** The record a coordinate draft states, or `undefined` while a required member is invalid. */
function coordinateRecordOf(parts: CoordinateParts): WireRecord | undefined {
  const latitude = coordinateMember(parts.latitude, '-90', '90');
  const longitude = coordinateMember(parts.longitude, '-180', '180');
  if (latitude === undefined || longitude === undefined) return undefined;
  const accuracy = parts.accuracy.trim();
  const record: WireRecord = { latitude, longitude };
  if (accuracy === '') return record;
  const checked = coordinateMember(accuracy, '0', '10000000');
  return checked === undefined ? record : { ...record, accuracy: checked };
}

/**
 * A coordinate: the manual latitude/longitude pair, with an optional capture from the host.
 *
 * Mantine ships no map, and this example bundles no tiles. The page may pass a position capture
 * through its own host-action port (`host-actions.ts`); a host that supplies none gets the manual
 * path alone, which is the path that works with the radio off and permission denied.
 * A denied or unavailable capture states its outcome in words instead of quietly doing nothing.
 * Accuracy is kept only from a capture: editing the point by hand invalidates the radius that
 * described the old one.
 */
function CoordinateControl({
  node,
  field,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly translate: RenderTranslate;
}): ReactElement {
  const shared = inputProps(field, node, translate);
  const capture = usePositionCapture();
  const published = coordinatePartsOf(field.value);
  const [draft, setDraft] = useState<CoordinateParts | undefined>(undefined);
  const [caption, setCaption] = useState<string | undefined>(undefined);
  const shown = draft ?? published ?? BLANK_COORDINATE;
  const change = (member: 'latitude' | 'longitude', text: string): void => {
    const next = { ...shown, [member]: text, accuracy: '' };
    setDraft(next);
    const record = coordinateRecordOf(next);
    if (record !== undefined && !sameWireValue(record, field.value)) field.setValue(record);
  };
  const describedBy =
    field.a11y.descriptionId === undefined && shared.error === undefined
      ? undefined
      : [field.a11y.descriptionId, shared.error === undefined ? undefined : field.a11y.errorId]
          .filter((entry): entry is string => entry !== undefined)
          .join(' ');
  const captureNow = (): void => {
    if (capture === undefined) return;
    setCaption(HOST_COPY.captureRequesting);
    const settle = (position: CapturedPosition): void => {
      const record: WireRecord = {
        latitude: position.latitude,
        longitude: position.longitude,
        ...(position.accuracy === undefined ? {} : { accuracy: position.accuracy }),
      };
      setDraft(undefined);
      field.setValue(record);
      setCaption(undefined);
    };
    const fail = (reason: unknown): void => {
      const detail = reason instanceof Error ? reason.message : String(reason);
      setCaption(
        detail === 'denied'
          ? HOST_COPY.captureDenied
          : detail === 'unavailable'
            ? HOST_COPY.captureUnavailable
            : HOST_COPY.captureFailed(detail),
      );
    };
    void capture().then(settle, fail);
  };
  const labelId = `${field.a11y.controlId}-label`;
  const member = (
    id: string,
    labelText: string,
    hint: string,
    key: 'latitude' | 'longitude',
  ): ReactElement => {
    const hintId = `${id}-range`;
    return (
      <NumberInput
        id={id}
        label={labelText}
        description={hint}
        descriptionProps={{ id: hintId }}
        decimalScale={6}
        hideControls
        allowNegative
        min={key === 'latitude' ? -90 : -180}
        max={key === 'latitude' ? 90 : 180}
        value={shown[key]}
        disabled={field.disabled}
        aria-required={field.a11y.required}
        aria-invalid={shared['aria-invalid']}
        onChange={(value) => {
          change(key, typeof value === 'number' ? String(value) : '');
        }}
        onBlur={() => {
          if (coordinateRecordOf(shown) !== undefined) setDraft(undefined);
          field.onBlur();
        }}
      />
    );
  };
  return (
    <Input.Wrapper
      label={shared.label}
      labelElement="div"
      labelProps={{ id: labelId }}
      withAsterisk={shared.withAsterisk}
      {...(node.description === undefined || field.a11y.descriptionId === undefined
        ? {}
        : {
            description: node.description,
            descriptionProps: { id: field.a11y.descriptionId },
          })}
      {...(shared.error === undefined
        ? {}
        : { error: shared.error, errorProps: { id: field.a11y.errorId } })}
      data-testid={`coordinate-${node.fieldId}`}
    >
      <Stack
        gap="sm"
        role="group"
        id={field.a11y.controlId}
        tabIndex={-1}
        aria-labelledby={labelId}
        aria-required={field.a11y.required}
        aria-invalid={shared['aria-invalid']}
        {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
      >
        <SimpleGrid cols={2} spacing="sm">
          {member(
            `${field.a11y.controlId}-latitude`,
            HOST_COPY.latitude,
            HOST_COPY.latitudeRange,
            'latitude',
          )}
          {member(
            `${field.a11y.controlId}-longitude`,
            HOST_COPY.longitude,
            HOST_COPY.longitudeRange,
            'longitude',
          )}
        </SimpleGrid>
        <NumberInput
          label={HOST_COPY.accuracy}
          decimalScale={2}
          hideControls
          allowNegative={false}
          value={shown.accuracy === '' ? '' : shown.accuracy}
          disabled={field.disabled}
          onChange={(value) => {
            const next = {
              ...shown,
              accuracy: typeof value === 'number' ? String(value) : '',
            };
            setDraft(next);
            const record = coordinateRecordOf(next);
            if (record !== undefined) field.setValue(record);
          }}
        />
        {capture === undefined ? null : (
          <Group>
            <Button size="compact-sm" variant="default" onClick={captureNow}>
              {HOST_COPY.capturePosition}
            </Button>
            {caption === undefined ? null : (
              <Text size="sm" c="dimmed" role="status">
                {caption}
              </Text>
            )}
          </Group>
        )}
      </Stack>
    </Input.Wrapper>
  );
}

/**
 * An ordered array: the host's pills, a Select of the declared codes, and explicit moves.
 *
 * The order is the value, so every mutation writes the whole array. The controls stay operable
 * by keyboard and by a screen reader: "move up" and "move down" are buttons with labels that name
 * the entry, not drag handles a keyboard cannot reach.
 */
function RankControl({
  node,
  field,
  shared,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
  readonly translate: RenderTranslate;
}): ReactElement {
  const values = selectedCodes(field);
  const options = optionsOf(node, translate);
  const remaining = options.filter((option) => !values.includes(option.value));
  const move = (index: number, delta: -1 | 1): void => {
    const target = index + delta;
    if (target < 0 || target >= values.length) return;
    const next = [...values];
    const [entry] = next.splice(index, 1);
    if (entry === undefined) return;
    next.splice(target, 0, entry);
    field.setValue(codeListValue(node, next));
  };
  const labelId = `${field.a11y.controlId}-label`;
  const describedBy = describedByOf(field, shared.error);
  return (
    <Input.Wrapper
      label={shared.label}
      labelElement="div"
      labelProps={{ id: labelId }}
      withAsterisk={shared.withAsterisk}
      {...(shared.description === undefined ? {} : { description: shared.description })}
      {...(shared.descriptionProps === undefined
        ? {}
        : { descriptionProps: shared.descriptionProps })}
      {...(shared.error === undefined ? {} : { error: shared.error })}
      {...(shared.errorProps === undefined ? {} : { errorProps: shared.errorProps })}
      data-testid={`rank-${node.fieldId}`}
    >
      <Stack
        gap="xs"
        role="group"
        id={field.a11y.controlId}
        tabIndex={-1}
        aria-labelledby={labelId}
        aria-required={field.a11y.required}
        aria-invalid={shared['aria-invalid']}
        {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
      >
        {values.length === 0 ? (
          <Text size="sm" c="dimmed">
            {HOST_COPY.noRanked}
          </Text>
        ) : (
          <Stack
            component="ol"
            gap={4}
            aria-labelledby={labelId}
            style={{ paddingInlineStart: 20, margin: 0 }}
          >
            {values.map((value, index) => {
              const label = optionLabel(node, translate, value);
              return (
                <Group component="li" key={value} gap="xs" wrap="nowrap">
                  <Pill
                    withRemoveButton
                    onRemove={() =>
                      field.setValue(
                        codeListValue(
                          node,
                          values.filter((v) => v !== value),
                        ),
                      )
                    }
                  >
                    {label}
                  </Pill>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    disabled={index === 0}
                    aria-label={HOST_COPY.moveUp(label)}
                    onClick={() => {
                      move(index, -1);
                    }}
                  >
                    ↑
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    disabled={index === values.length - 1}
                    aria-label={HOST_COPY.moveDown(label)}
                    onClick={() => {
                      move(index, 1);
                    }}
                  >
                    ↓
                  </Button>
                </Group>
              );
            })}
          </Stack>
        )}
        {remaining.length === 0 ? null : (
          <Select
            aria-labelledby={labelId}
            placeholder={HOST_COPY.addRanked}
            data={remaining}
            value={null}
            onChange={(chosen) => {
              if (chosen !== null) field.setValue(codeListValue(node, [...values, chosen]));
            }}
            w={240}
          />
        )}
      </Stack>
    </Input.Wrapper>
  );
}

/**
 * A short scale of stars: Mantine's `Rating`, with the declared scale as its count.
 *
 * The scale's points are the declaration's options, so the symbol count and the label a screen
 * reader hears both come from the artifact. The value is the chosen integer.
 */
function RatingControl({
  node,
  field,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly translate: RenderTranslate;
}): ReactElement {
  const label = translate(node.declaration.labelKey ?? node.fieldId);
  const error = revealedError(field, label, translate);
  const options = optionsOf(node, translate);
  const count = options.length === 0 ? 5 : options.length;
  // The committed value is the option's code, while Mantine's rating is a position 1..count.
  // Mapping through the declaration keeps a scale that is not `1..n` honest: the symbols are
  // the artifact's stops, and the value written is the code the stop declares.
  const committedIndex = options.findIndex(
    (option) => typeof field.value === 'number' && option.value === String(field.value),
  );
  const ratingValue = committedIndex === -1 ? 0 : committedIndex + 1;
  const labelId = `${field.a11y.controlId}-label`;
  const describedBy = describedByOf(field, error);
  return (
    <Input.Wrapper
      label={requiredLabel(node.label, field.a11y.required)}
      labelElement="div"
      labelProps={{ id: labelId }}
      withAsterisk={field.a11y.required}
      {...(node.description === undefined
        ? {}
        : {
            description: node.description,
            ...(field.a11y.descriptionId === undefined
              ? {}
              : { descriptionProps: { id: field.a11y.descriptionId } }),
          })}
      {...(error === undefined ? {} : { error, errorProps: { id: field.a11y.errorId } })}
      data-testid={`rating-${node.fieldId}`}
    >
      <Rating
        id={field.a11y.controlId}
        name={field.a11y.controlId}
        role="radiogroup"
        aria-labelledby={labelId}
        count={count}
        value={ratingValue}
        getSymbolLabel={(value) => options[value - 1]?.label ?? String(value)}
        aria-required={field.a11y.required}
        aria-invalid={field.a11y.invalid}
        {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
        onChange={(value) => {
          const option = options[value - 1];
          if (option === undefined) {
            field.setNull();
            return;
          }
          const code = Number.parseInt(option.value, 10);
          if (Number.isSafeInteger(code)) field.setValue(code);
        }}
      />
    </Input.Wrapper>
  );
}

/** A labelled agreement scale: Mantine's radio group over the declared points. */
function LikertControl({
  node,
  field,
  shared,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
  readonly translate: RenderTranslate;
}): ReactElement {
  return (
    <Radio.Group
      id={shared.id}
      label={shared.label}
      withAsterisk={shared.withAsterisk}
      disabled={shared.disabled}
      {...(shared.description === undefined ? {} : { description: shared.description })}
      {...(shared.error === undefined ? {} : { error: shared.error })}
      value={typeof field.value === 'number' ? String(field.value) : null}
      onChange={(chosen) => {
        field.setValue(Number.parseInt(chosen, 10));
      }}
      data-testid={`likert-${node.fieldId}`}
    >
      <Stack gap={4} mt="xs">
        {optionsOf(node, translate).map((option) => (
          <Radio key={option.value} value={option.value} label={option.label} />
        ))}
      </Stack>
    </Radio.Group>
  );
}

/**
 * A timeslot: the host loads the windows it offers, and the Select writes the chosen record.
 *
 * `useAsyncOptions` keys one bounded page list by the declaration's source and the record's
 * basis, so the host decides which slots this principal may select. A slot is an object rather
 * than a code, so the selection is matched with the wire contract's own equality.
 */
function TimeslotControl({
  node,
  field,
  shared,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: ReturnType<typeof inputProps>;
  readonly translate: RenderTranslate;
}): ReactElement {
  const list = useAsyncOptions(node.fieldId);
  const selected = list.items.findIndex((item) => sameWireValue(item.value, field.value));
  return (
    <Stack gap={4}>
      <Select
        {...shared}
        data={list.items.map((item, index) => ({
          value: String(index),
          label: item.labelKey === '' ? renderValueText(item.value) : translate(item.labelKey),
        }))}
        value={selected === -1 ? null : String(selected)}
        disabled={shared.disabled || list.loading}
        onChange={(chosen) => {
          if (chosen === null) {
            field.setNull();
            return;
          }
          const item = list.items[Number(chosen)];
          if (item !== undefined) field.setValue(item.value);
        }}
      />
      {list.loading ? (
        <Text size="xs" c="dimmed" role="status">
          {HOST_COPY.slotsLoading}
        </Text>
      ) : null}
      {list.error === undefined ? null : (
        <Text size="sm" c="red" role="alert">
          {HOST_COPY.slotsFailed(list.error.message)}
        </Text>
      )}
    </Stack>
  );
}

/** The static value a control shows when no write is offered, with the same label and help. */
function ReadOnlyValue({
  field,
  node,
  translate,
  text,
  note,
}: {
  readonly field: FieldProps;
  readonly node: RenderControlNode;
  readonly translate: RenderTranslate;
  readonly text: string;
  readonly note?: string;
}): ReactElement {
  const label = translate(node.declaration.labelKey ?? node.fieldId);
  const error = revealedError(field, label, translate);
  // A static value keeps the relations an input would have: the label points at the output, and
  // the output names the same description or failure element the binding's ids already own.
  const describedBy = error === undefined ? field.a11y.descriptionId : field.a11y.errorId;
  return (
    <Input.Wrapper
      id={field.a11y.controlId}
      label={requiredLabel(node.label, field.a11y.required)}
      withAsterisk={field.a11y.required}
      {...(node.description === undefined
        ? {}
        : {
            description: node.description,
            ...(field.a11y.descriptionId === undefined
              ? {}
              : { descriptionProps: { id: field.a11y.descriptionId } }),
          })}
      {...(error === undefined ? {} : { error, errorProps: { id: field.a11y.errorId } })}
    >
      <Text
        component="output"
        id={field.a11y.controlId}
        aria-required={field.a11y.required}
        aria-invalid={field.a11y.invalid}
        {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
      >
        {text === '' ? '—' : text}
      </Text>
      {note === undefined ? null : (
        <Text size="xs" c="dimmed">
          {note}
        </Text>
      )}
    </Input.Wrapper>
  );
}

/**
 * A file picker that hands the file to the host, not to Axiom.
 *
 * The library never opens, uploads or stores a file: the host reads the bytes, computes the
 * closed `media_ref` the wire admits and writes the reference. The reference here is derived from
 * the file's own digest with the runtime's SHA-256 helper, so the example needs no upload service
 * and still writes a value the artifact can validate.
 */
function MediaControl({
  node,
  field,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly translate: RenderTranslate;
}): ReactElement {
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const read = (file: File): void => {
    const complete = async (): Promise<void> => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const sha256 = sha256HexOfBytes(bytes);
        const reference: WireRecord = {
          id: `media_${sha256.slice(0, 16)}`,
          sha256,
          mime: file.type === '' ? 'application/octet-stream' : file.type,
          byteSize: file.size,
          capturedAt: new Date().toISOString(),
          tags: [],
          status: 'CAPTURED',
        };
        field.setValue(reference);
        setFailure(undefined);
      } catch (error) {
        setFailure(error instanceof Error ? error.message : String(error));
      }
    };
    void complete();
  };
  return (
    <Stack gap="xs">
      <FileInput
        {...inputProps(field, node, translate)}
        clearable
        accept="image/*,application/pdf"
        placeholder="Choose a file"
        value={null}
        onChange={(file) => {
          if (file === null) field.setNull();
          else read(file);
        }}
      />
      <Group justify="space-between">
        <Text size="sm" {...(field.value === undefined ? { c: 'dimmed' } : {})}>
          {field.text === '' ? 'No file attached' : field.text}
        </Text>
        {field.value === undefined ? null : (
          <Button size="compact-sm" variant="subtle" onClick={() => field.setNull()}>
            Remove file
          </Button>
        )}
      </Group>
      {failure === undefined ? null : (
        <Text size="sm" c="red" role="alert">
          {HOST_COPY.uploadFailed(failure)}
        </Text>
      )}
    </Stack>
  );
}

/**
 * A signature capture: the host's ceremony over the record as the page shows it.
 *
 * `mayWrite` is false for a `signature_ref` whatever the access says, so the write is a `system`
 * operation rather than a user write. The digest binds the declared `covers` targets and their
 * current values, exactly as a signer service would compute it.
 */
function SignatureControl({
  node,
  field,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly translate: RenderTranslate;
}): ReactElement {
  const form = useForm();
  const schema = useSchema();
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const label = translate(node.declaration.labelKey ?? node.fieldId);
  const error = revealedError(field, label, translate);
  const describedBy = describedByOf(field, error);
  const canSign = field.enabled && field.access === 'read_write';
  const capture = (): void => {
    const declaration = schema.fields.find((entry) => entry.fieldId === node.fieldId);
    const covers = declaration?.covers ?? [];
    const values = form.getValues();
    const signature: WireRecord = {
      id: `sig_${schema.schemaVersion.toString(10)}`,
      mediaRefId: `media_sig_${schema.schemaVersion.toString(10)}`,
      signerRole: 'RESPONDENT',
      signedAt: new Date().toISOString(),
      schemaVersion: schema.schemaVersion,
      coveredTargets: covers.map((fieldId) => ({ fieldId })),
      dataHash: signatureBinding(
        covers.map((fieldId) => ({ target: { fieldId }, value: values[fieldId] ?? null })),
        schema.schemaVersion,
      ),
      status: 'CAPTURED',
    };
    const operation: EngineOperation = {
      kind: 'value',
      ref: { fieldId: node.fieldId },
      value: signature,
      origin: 'system',
    };
    try {
      const outcome = form.batch([operation]);
      setFailure(outcome.outcome === 'refused' ? outcome.code : undefined);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <Stack gap="xs">
      <Input.Wrapper
        id={field.a11y.controlId}
        label={requiredLabel(node.label, field.a11y.required)}
        withAsterisk={field.a11y.required}
        {...(node.description === undefined
          ? {}
          : {
              description: node.description,
              ...(field.a11y.descriptionId === undefined
                ? {}
                : { descriptionProps: { id: field.a11y.descriptionId } }),
            })}
        {...(error === undefined ? {} : { error, errorProps: { id: field.a11y.errorId } })}
      >
        <Group justify="space-between">
          <Text
            component="output"
            id={field.a11y.controlId}
            size="sm"
            aria-required={field.a11y.required}
            aria-invalid={field.a11y.invalid}
            {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
            {...(field.value === undefined ? { c: 'dimmed' } : {})}
          >
            {field.text === '' ? 'Not signed' : field.text}
          </Text>
          {canSign ? (
            <Button size="compact-sm" onClick={capture}>
              {HOST_COPY.sign}
            </Button>
          ) : null}
        </Group>
      </Input.Wrapper>
      {failure === undefined ? null : (
        <Text size="sm" c="red" role="alert">
          {HOST_COPY.signFailed(failure)}
        </Text>
      )}
    </Stack>
  );
}
