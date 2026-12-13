import { renderValueText, useField } from '@azx-pbc/axiom-react';
import type {
  BufferedFormat,
  FieldProps,
  RenderControlNode,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import { optionCodeValue, sameWireValue } from '@azx-pbc/axiom-runtime';
import { useContext, useState } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import { AddressEditor } from '../address.js';
import { useHostCopy } from '../copy/context.js';
import { CoordinateEditor } from '../coordinate.js';
import { useValueDisplay } from '../display.js';
import { useHostActions, useLocale } from '../host.js';
import { AsyncChoice, BooleanChoice, ChoiceRadioGroup, ComboboxEntry } from './choice.js';
import { ListEntry, paintsRankEditor } from './list-rank.js';
import { MediaEntry, SignatureEntry } from './media.js';
import {
  BufferedEntry,
  DateEntry,
  DateTimeEntry,
  DurationEntry,
  QuantityEntry,
  SliderEntry,
  TimeEntry,
  TimeslotEntry,
} from './numeric-temporal.js';
import {
  ChoiceList,
  choiceListSource,
  codeText,
  declaredChoiceEntries,
  heldCodeSentence,
  unmatchedDeclaredCode,
} from './options-shared.js';
import {
  ControlComponentsContext,
  ControlLabel,
  Errors,
  ReadOnlyValue,
  WriteRefusalContext,
  controlClassName,
  useFieldWrite,
  visibleErrorsOf,
  withheldIsStatic,
} from './shared.js';
import type { ControlComponentProps, SharedProps, WriteReporter } from './shared.js';
import { BarcodeEntry, TextEntry } from './text-barcode.js';

/** How one declared control is painted, with the parse contract a text entry needs. */
type ControlPlan =
  | { readonly family: 'buffered'; readonly format: BufferedFormat }
  | { readonly family: 'text' }
  | { readonly family: 'barcode' }
  | { readonly family: 'boolean' }
  | { readonly family: 'boolean-choice' }
  | { readonly family: 'choice' }
  | { readonly family: 'radio-group' }
  | { readonly family: 'combobox' }
  | { readonly family: 'rating' }
  | { readonly family: 'list' }
  | { readonly family: 'media' }
  | { readonly family: 'signature' }
  | { readonly family: 'quantity' }
  | { readonly family: 'slider' }
  | { readonly family: 'date' }
  | { readonly family: 'datetime' }
  | { readonly family: 'time' }
  | { readonly family: 'duration' }
  | { readonly family: 'address' }
  | { readonly family: 'coordinate' }
  | { readonly family: 'static' };

/**
 * The control-to-affordance table, keyed by the primitive and the hint together.
 *
 * The hint alone is not enough: the wire refuses a value of the wrong shape, and a refused write
 * is surfaced rather than silently absorbed. A plan keyed only by `control` therefore writes a
 * value the wire cannot hold for the two pairs where the hint's affordance and the primitive
 * disagree: an integer `percentage` and a boolean `select`/`radio`. Each branch below states the
 * wire type its affordance writes.
 *
 * A hint the compiler admits on a primitive it cannot write (a `checkbox` on a string) falls back
 * to the primitive's own entry rather than an affordance that would be refused. `datetime`,
 * `media_capture` and `timeslot` paint their own interactive controls: a local date and clock, the
 * host's capture port, and the host-loaded schedule respectively.
 */
function planOf(node: RenderControlNode): ControlPlan {
  const { primitive } = node.declaration;
  switch (node.control) {
    case 'percentage':
      return primitive === 'integer'
        ? { family: 'buffered', format: { kind: 'integer' } }
        : { family: 'buffered', format: { kind: 'decimal' } };
    case 'checkbox':
    case 'switch':
      // A checkbox writes a JSON boolean. A string field carrying the hint keeps a text entry.
      return primitive === 'boolean' ? { family: 'boolean' } : { family: 'text' };
    case 'select':
      return primitive === 'boolean' ? { family: 'boolean-choice' } : { family: 'choice' };
    // A radio is a radio group and a combobox is a filtering picker. Painting either as a
    // `<select>` would erase the affordance the author declared while claiming to honour it.
    case 'radio':
      return primitive === 'boolean' ? { family: 'boolean-choice' } : { family: 'radio-group' };
    case 'combobox':
      return primitive === 'boolean' ? { family: 'boolean-choice' } : { family: 'combobox' };
    // A rating is a short scale of stops, which is a radio group of stars or numbers rather
    // than a dropdown. `likert` keeps the picker: its domain is usually a long labelled scale.
    case 'rating':
      return { family: 'rating' };
    case 'likert':
      return { family: 'choice' };
    case 'text':
    case 'textarea':
    case 'email':
    case 'url':
    case 'password':
      return { family: 'text' };
    // A barcode is manual text entry plus the host's scan action. The value is the string the
    // reader types or a device decodes, and the hint already asks the platform for no autofill,
    // correction or capitalisation. A host that can scan supplies it through `scanBarcode`.
    case 'barcode':
      return { family: 'barcode' };
    case 'phone':
      // A control hint implies no validation (`MODEL-3.1.3`). A national spelling such as
      // `(415) 555-0123` writes the raw string; `is_phone` is the optional canonical check.
      return { family: 'text' };
    case 'integer':
      return { family: 'buffered', format: { kind: 'integer' } };
    case 'decimal':
      return { family: 'buffered', format: { kind: 'decimal' } };
    case 'money':
      return { family: 'buffered', format: { kind: 'money' } };
    case 'quantity':
      // A quantity is an exact amount and a unit. The numeric entry is buffered against the
      // declaration's scale and the picker supplies the value's second member, so one control
      // writes `{ value, unit }` rather than a bare number the wire would refuse.
      return { family: 'quantity' };
    case 'slider':
      return { family: 'slider' };
    case 'date':
      return { family: 'date' };
    case 'datetime':
      return { family: 'datetime' };
    case 'time':
      return { family: 'time' };
    case 'duration':
      return { family: 'duration' };
    // An address and a coordinate are structured records, not scalars: the wire refuses a
    // string where either shape is required, so a text box would silently lose the write. The
    // matrix admits exactly one hint per primitive, and the primitive is restated here because
    // a hint the compiler refuses on a string was historically painted as a static value.
    case 'address':
      return primitive === 'address' ? { family: 'address' } : { family: 'static' };
    case 'map':
      return primitive === 'coordinate' ? { family: 'coordinate' } : { family: 'static' };
    case 'media_capture':
      return { family: 'media' };
    case 'signature_capture':
      return { family: 'signature' };
    case 'multiselect':
    case 'rank':
    case 'tags':
      return { family: 'list' };
    case 'timeslot':
      return { family: 'choice' };
    default:
      return assertNeverControl(node.control);
  }
}

/** A union arm the compiler proves unreachable. */
function assertNeverControl(value: never): never {
  throw new Error(`unreachable control: ${JSON.stringify(value)}`);
}

/** A union arm the compiler proves unreachable. */
function assertNeverPlan(value: never): never {
  throw new Error(`unreachable control plan: ${JSON.stringify(value)}`);
}

interface ControlProps {
  readonly node: RenderControlNode;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}

type ControlField = FieldProps & Pick<ControlComponentProps, 'trySetValue'>;

/**
 * One control, bound to its session binding. Returns `null` when `!field.visible` (including
 * hidden bindings and absent rows).
 */
export function Control({ node, rowKey, translate }: ControlProps): ReactElement | null {
  const field = useField(node.fieldId, rowKey);
  if (!field.visible) return null;
  return (
    <ControlBinding
      // A binding's local drafts and refusal belong to its mounted control. Reusing the public
      // Control for another field or row starts a fresh subtree instead of reviving them on a
      // later visit, while renaming the row in place keeps this subtree — and the caret in it.
      key={field.renderKey}
      node={node}
      field={field}
      {...(rowKey === undefined ? {} : { rowKey })}
      translate={translate}
    />
  );
}

function ControlBinding({
  node,
  field,
  rowKey,
  translate,
}: ControlProps & { readonly field: ControlField }): ReactElement {
  const copy = useHostCopy();
  const locale = useLocale();
  const components = useContext(ControlComponentsContext);
  const Custom =
    components?.[node.control] ??
    (node.declaration.primitive === 'signature_ref'
      ? components?.signature
      : node.declaration.primitive === 'media_ref'
        ? components?.media
        : undefined);
  const canCustom =
    Custom !== undefined && field.computation.kind === 'none' && !withheldIsStatic(field);
  // The binding owns the ids: the control, its failure and its description are three elements
  // the session already names, so a row cannot collide with its sibling and this adapter invents
  // no convention of its own.
  const id = field.a11y.controlId;
  const errorId = field.a11y.errorId;
  const descriptionId = field.a11y.descriptionId;
  // A value the record withholds is one the reader did not answer, so the note describes the
  // record rather than a control the reader has changed. The binding owns the answer, so a masked,
  // redacted or stored `write_only` value states it without the host naming the field again.
  const showDeferred = field.withheld === true;
  // The deferral is text the control is described by, so a reader who lands on the empty box is
  // told the record holds a value the server chose not to send rather than that nobody answered.
  const deferredId = `${id}-deferred`;
  const hasVisibleErrors = visibleErrorsOf(field).length > 0;
  const [refusal, setRefusal] = useState<
    | {
        readonly detail: string | undefined;
        readonly writer: ControlField['setValue'];
      }
    | undefined
  >(undefined);
  // Reset retires the binding's writers. A refusal from that session must not paint over the fresh
  // record, while ordinary renders keep the same writer and leave the refusal in place.
  const shownRefusal =
    refusal !== undefined && refusal.writer === field.setValue ? refusal : undefined;
  const refusalId = `${id}-write-refusal`;
  const reportWrite: WriteReporter = (attempt) => {
    setRefusal(
      attempt.kind === 'refused' ? { detail: attempt.detail, writer: field.setValue } : undefined,
    );
  };
  // A visible failure and the hint are both reasons the control cannot be used as it stands, so
  // the control is described by the concatenation rather than by whichever one wins: swapping
  // the hint out on failure removes the help text exactly when the reader needs it.
  const describedBy = [
    hasVisibleErrors ? errorId : undefined,
    node.description === undefined ? undefined : descriptionId,
    showDeferred ? deferredId : undefined,
    shownRefusal === undefined ? undefined : refusalId,
  ]
    .filter((entry) => entry !== undefined)
    .join(' ');
  const plan = planOf(node);
  // A caption that names a group is never a `<label for>`: pointing one at the first option let
  // a click on the caption answer for the user. These families paint the caption as their own
  // `<legend>` instead, and the group is the element a summary link reaches.
  const checkboxGroup =
    plan.family === 'list' &&
    node.control !== 'rank' &&
    node.declaration.primitive === 'array' &&
    (node.declaration.options !== undefined || node.declaration.optionSource !== undefined);
  // The states belong on the field wrapper so the label, hint and failure can react to them; the
  // control itself still carries `aria-invalid`/`aria-required`, which is what assistive
  // technology reads. A value this device may not write is read-only in every branch below.
  // A masked or unfillable stored `write_only` value has no editable control at all; a redacted
  // value the access answer still permits a write, and a fillable stored `write_only` value the
  // reader may replace blind, keep an ordinary control and state the handoff beside it. The
  // wrapper's read-only marker follows the same answer.
  const settled = withheldIsStatic(field);
  const readOnlyLike = field.computation.kind !== 'none' || settled || field.readOnly;
  // A standalone boolean is one row: the mark and its label side by side. Its label is the
  // choice's own `<label>`, so no second label above it is painted unless the entry is read-only
  // or replaced by a host slot.
  const labelBeside = !readOnlyLike && plan.family === 'boolean';
  const readableMediaList =
    plan.family === 'list' &&
    node.declaration.items?.primitive === 'media_ref' &&
    field.computation.kind === 'none' &&
    !settled;
  const labelInGroup =
    readableMediaList ||
    (!readOnlyLike &&
      ((plan.family === 'radio-group' &&
        (node.declaration.options !== undefined ||
          node.declaration.optionSource?.kind === 'host')) ||
        plan.family === 'rating' ||
        plan.family === 'address' ||
        plan.family === 'coordinate' ||
        checkboxGroup ||
        choiceListSource(node, field) !== undefined ||
        (node.control === 'rank' && paintsRankEditor(node)) ||
        (plan.family === 'boolean-choice' && node.control === 'radio')));
  const customPaint = canCustom && Custom !== undefined;
  return (
    <div
      className="ax-field"
      data-control={node.control}
      data-binding={node.fieldId}
      {...(field.a11y.invalid || shownRefusal !== undefined ? { 'data-invalid': '' } : {})}
      {...(field.a11y.required ? { 'data-required': '' } : {})}
      {...(readOnlyLike ? { 'data-readonly': '' } : {})}
      {...(field.withheld === true ? { 'data-deferred': node.fieldId } : {})}
    >
      {(labelBeside && !customPaint) ||
      (labelInGroup && (!customPaint || (node.control === 'address' && field.mayWrite))) ? null : (
        <label className="ax-label" htmlFor={id} id={`${id}-label`}>
          <ControlLabel label={node.label} required={field.a11y.required} />
        </label>
      )}
      {customPaint && Custom !== undefined ? (
        <Custom
          controlId={id}
          descriptionId={descriptionId}
          errorId={errorId}
          label={node.label}
          field={field}
          value={field.value}
          setValue={field.setValue}
          trySetValue={field.trySetValue}
          error={visibleErrorsOf(field)[0]}
          required={field.a11y.required}
          disabled={field.disabled}
          readOnly={field.readOnly}
          mayWrite={field.mayWrite}
          locale={locale}
          options={node.declaration.options}
          constraints={{
            minimum: node.declaration.minimum,
            maximum: node.declaration.maximum,
            step: node.declaration.step,
            units: node.declaration.units,
            accept: node.declaration.accept,
            minBytes: node.declaration.minBytes,
            maxBytes: node.declaration.maxBytes,
            scale: node.declaration.scale,
            currency: node.declaration.currency,
          }}
        />
      ) : (
        <WriteRefusalContext.Provider value={reportWrite}>
          <Entry
            node={node}
            field={field}
            plan={plan}
            id={id}
            refused={shownRefusal !== undefined}
            {...(rowKey === undefined ? {} : { rowKey })}
            {...(describedBy === '' ? {} : { describedBy })}
            translate={translate}
          />
        </WriteRefusalContext.Provider>
      )}
      {node.description === undefined ? null : (
        <p className="ax-hint" id={descriptionId}>
          {node.description}
        </p>
      )}
      {showDeferred ? (
        <p className="ax-hint" id={deferredId} data-deferred-note="">
          {copy.deferredValue()}
        </p>
      ) : null}
      {shownRefusal === undefined ? null : (
        <div className="ax-error" role="alert" id={refusalId} data-write="refused">
          <p>{copy.writeRefused()}</p>
          {shownRefusal.detail === undefined ? null : (
            <p className="ax-hint" data-write-detail="">
              {shownRefusal.detail}
            </p>
          )}
        </div>
      )}
      <Errors id={errorId} field={field} translate={translate} copy={copy} />
    </div>
  );
}

function Entry({
  node,
  field,
  plan,
  id,
  refused,
  rowKey,
  describedBy,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly plan: ControlPlan;
  readonly id: string;
  /** The field is currently stating a refused write, so its control is invalid too. */
  readonly refused: boolean;
  readonly rowKey?: string | number;
  readonly describedBy?: string;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const display = useValueDisplay();
  const { nativeTimeslot } = useHostActions();
  const write = useFieldWrite(field);
  // A writer owns this value. Painting its control would offer a write the session must refuse.
  if (field.computation.kind !== 'none')
    return <ReadOnlyValue field={field} id={id} control={node.control} />;
  // A value the record withholds is delivered as `undefined` on purpose: for a masked binding the
  // host's stand-in (`field.text`) is the only text the page may show, and a stored `write_only`
  // one has no readable text at all. A masked or unfillable stored `write_only` binding paints the
  // static answer, with a note that the value is settled elsewhere. A fillable stored `write_only`
  // binding keeps its control: the reader can replace the value blind without the page ever showing
  // what it replaces.
  if (withheldIsStatic(field))
    return <ReadOnlyValue field={field} id={id} control={node.control} />;
  const shared: SharedProps = {
    className: controlClassName(node.control),
    id,
    'aria-required': field.a11y.required,
    'aria-invalid': field.a11y.invalid || refused,
    'aria-describedby': describedBy,
    'aria-busy': field.a11y.busy ? true : undefined,
    disabled: field.disabled,
    readOnly: field.readOnly,
    onBlur: field.onBlur,
  };
  // For controls that use the shared choice-list branch, an unavailable or undecided offered code
  // is painted as a list that states each answer in place. A held code the domain no longer offers
  // keeps the sentence the select and radio group state beside it, because the list is not the place
  // to describe a value that is not an entry.
  if (choiceListSource(node, field) === 'declared') {
    if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
    const options = node.declaration.options ?? [];
    const heldCode = unmatchedDeclaredCode(options, field.value);
    return (
      <>
        <ChoiceList
          node={node}
          field={field}
          shared={shared}
          entries={declaredChoiceEntries(node, field, translate, copy)}
          multiple={node.declaration.primitive === 'array'}
          allowClear={
            plan.family === 'choice' ||
            plan.family === 'combobox' ||
            (plan.family === 'boolean-choice' && node.control !== 'radio')
          }
        />
        {heldCode === undefined ? null : (
          <p className="ax-hint" data-held-value="">
            {heldCodeSentence(field, translate, copy)}
          </p>
        )}
      </>
    );
  }
  switch (plan.family) {
    case 'buffered':
      return (
        <BufferedEntry
          node={node}
          field={field}
          id={id}
          refused={refused}
          {...(rowKey === undefined ? {} : { rowKey })}
          {...(describedBy === undefined ? {} : { describedBy })}
          format={plan.format}
        />
      );
    case 'text':
      return <TextEntry node={node} field={field} shared={shared} />;
    case 'barcode':
      // Switching bindings retires the old entry's pending scan through its unmount guard while an
      // in-place rename stays mounted.
      return (
        <BarcodeEntry
          key={field.renderKey}
          node={node}
          field={field}
          shared={shared}
          translate={translate}
        />
      );
    case 'boolean':
      // A checkbox has no `readonly` state in HTML: a `readonly` attribute is ignored and the
      // box still toggles, which would hand the session a write it must refuse. A value the
      // access answer leaves read-only is painted as a value instead.
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      return (
        <label className="ax-choice" htmlFor={shared.id} id={`${shared.id}-label`}>
          <input
            {...shared}
            type="checkbox"
            {...(node.control === 'switch' ? { role: 'switch' } : {})}
            checked={field.value === true}
            onChange={(event: ChangeEvent<HTMLInputElement>) => write(event.target.checked)}
          />
          <span>
            <ControlLabel label={node.label} required={field.a11y.required} />
          </span>
        </label>
      );
    case 'boolean-choice':
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      return <BooleanChoice node={node} field={field} shared={shared} translate={translate} />;
    case 'choice': {
      // Nor does a `<select>`: an option is still selectable under a `readonly` attribute, so
      // the same refusal would be thrown out of `onChange`. Paint the read-only answer instead.
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      // An unsourced timeslot takes the configuration refusal in either presentation.
      if (
        node.control === 'timeslot' &&
        (nativeTimeslot !== true || node.declaration.optionSource === undefined)
      ) {
        return (
          <TimeslotEntry
            node={node}
            field={field}
            id={id}
            describedBy={describedBy}
            refused={refused}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      }
      const options = node.declaration.options;
      if (options === undefined && node.declaration.optionSource !== undefined) {
        return (
          <AsyncChoice
            node={node}
            field={field}
            shared={shared}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      }
      if (options === undefined)
        return <ReadOnlyValue field={field} id={id} control={node.control} />;
      // A measured option's record value is not its source code. Match through the runtime's
      // mapping so a selected duration paints its own entry rather than the no-choice entry.
      const selected = options.find((option) =>
        sameWireValue(optionCodeValue(node.declaration, option.code), field.value),
      );
      // A held code no option matches keeps its own disabled entry: the control must not look
      // empty while the record still holds a value, and the sentence beside it says why the
      // entry cannot be chosen again.
      const heldCode = unmatchedDeclaredCode(options, field.value);
      const heldSentence =
        heldCode === undefined ? undefined : heldCodeSentence(field, translate, copy);
      return (
        <>
          <select
            {...shared}
            value={selected === undefined ? codeText(field.value) : String(selected.code)}
            onChange={(event: ChangeEvent<HTMLSelectElement>) => {
              const value = event.target.value;
              // The placeholder is the "no choice" entry: choosing it writes `null`, exactly as
              // emptying a text input does. Reading it as an index would select the first option.
              if (value === '') {
                write(null);
                return;
              }
              const chosen = options.find((option) => String(option.code) === value);
              if (chosen !== undefined) {
                write(optionCodeValue(node.declaration, chosen.code));
              }
            }}
          >
            <option value="">{copy.selectPlaceholder()}</option>
            {heldCode === undefined ? null : (
              <option value={heldCode} disabled>
                {renderValueText(
                  field.value,
                  display,
                  field.descriptor.primitive,
                  field.descriptor.items?.primitive,
                )}
              </option>
            )}
            {options.map((option) => (
              <option key={String(option.code)} value={String(option.code)}>
                {translate(option.labelKey)}
                {option.deprecated === true ? copy.deprecatedSuffix() : null}
              </option>
            ))}
          </select>
          {heldSentence === undefined ? null : (
            <p className="ax-hint" data-held-value="">
              {heldSentence}
            </p>
          )}
          {heldCode === undefined && options.length === 0 ? (
            <p className="ax-hint" role="status" data-empty-options="">
              {copy.emptyOptions()}
            </p>
          ) : null}
        </>
      );
    }
    case 'list':
      return (
        <ListEntry
          node={node}
          field={field}
          shared={shared}
          {...(rowKey === undefined ? {} : { rowKey })}
          translate={translate}
        />
      );
    case 'radio-group':
    case 'rating': {
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      if (node.declaration.options === undefined) {
        if (node.declaration.optionSource?.kind === 'host') {
          return (
            <AsyncChoice
              node={node}
              field={field}
              shared={shared}
              {...(rowKey === undefined ? {} : { rowKey })}
              translate={translate}
            />
          );
        }
        return <ReadOnlyValue field={field} id={id} control={node.control} />;
      }
      const options = node.declaration.options;
      const heldCode = unmatchedDeclaredCode(options, field.value);
      const heldSentence =
        heldCode === undefined ? undefined : heldCodeSentence(field, translate, copy);
      return (
        <ChoiceRadioGroup
          node={node}
          field={field}
          shared={shared}
          entries={declaredChoiceEntries(node, field, translate, copy)}
          variant={plan.family === 'rating' ? 'rating' : 'plain'}
          {...(heldSentence === undefined ? {} : { heldSentence })}
          showEmpty={heldCode === undefined}
        />
      );
    }
    case 'combobox':
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      if (node.declaration.options === undefined) {
        if (node.declaration.optionSource?.kind === 'host') {
          return (
            <AsyncChoice
              node={node}
              field={field}
              shared={shared}
              {...(rowKey === undefined ? {} : { rowKey })}
              translate={translate}
            />
          );
        }
        return <ReadOnlyValue field={field} id={id} control={node.control} />;
      }
      return <ComboboxEntry node={node} field={field} shared={shared} translate={translate} />;
    case 'date':
      return (
        <DateEntry node={node} field={field} id={id} describedBy={describedBy} refused={refused} />
      );
    case 'datetime':
      return (
        <DateTimeEntry
          node={node}
          field={field}
          id={id}
          describedBy={describedBy}
          invalid={field.a11y.invalid || refused}
        />
      );
    case 'time':
      return (
        <TimeEntry
          node={node}
          field={field}
          id={id}
          describedBy={describedBy}
          invalid={field.a11y.invalid || refused}
        />
      );
    case 'duration':
      return <DurationEntry node={node} field={field} shared={shared} />;
    case 'media':
      return (
        <MediaEntry
          key={field.renderKey}
          field={field}
          id={id}
          translate={translate}
          accept={node.declaration.accept}
          minBytes={node.declaration.minBytes}
          maxBytes={node.declaration.maxBytes}
        />
      );
    case 'signature':
      return (
        <SignatureEntry
          key={field.renderKey}
          field={field}
          id={id}
          control={node.control}
          translate={translate}
        />
      );
    case 'quantity':
      return (
        <QuantityEntry
          node={node}
          field={field}
          id={id}
          refused={refused}
          {...(rowKey === undefined ? {} : { rowKey })}
          {...(describedBy === undefined ? {} : { describedBy })}
        />
      );
    case 'slider':
      return (
        <SliderEntry
          node={node}
          field={field}
          shared={shared}
          refused={refused}
          translate={translate}
        />
      );
    case 'address':
      // A read-only address is a value, not six disabled boxes: the static reading states the
      // whole address through the host's display formatter and offers no write at all.
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      return (
        <AddressEditor
          controlId={id}
          legend={<ControlLabel label={node.label} required={field.a11y.required} />}
          label={node.label}
          value={field.value}
          setValue={(value) => write(value)}
          describedBy={describedBy}
          required={field.a11y.required}
          invalid={field.a11y.invalid || refused}
          disabled={field.disabled}
          onBlur={field.onBlur}
        />
      );
    case 'coordinate':
      if (field.readOnly) return <ReadOnlyValue field={field} id={id} control={node.control} />;
      return (
        <CoordinateEditor
          controlId={id}
          fieldId={node.fieldId}
          {...(field.rowKey === undefined ? {} : { rowKey: field.rowKey })}
          legend={<ControlLabel label={node.label} required={field.a11y.required} />}
          label={node.label}
          value={field.value}
          setValue={(value) => write(value).kind === 'accepted'}
          sessionWriter={field.setValue}
          describedBy={describedBy}
          required={field.a11y.required}
          invalid={field.a11y.invalid || refused}
          disabled={field.disabled}
          onBlur={field.onBlur}
        />
      );
    case 'static':
      return <ReadOnlyValue field={field} id={id} control={node.control} />;
    default:
      return assertNeverPlan(plan);
  }
}
