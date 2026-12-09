import { useId, useState } from 'react';
import type { ReactElement } from 'react';
import { assertNever } from '@azx-pbc/axiom-runtime';
import { mergeDefined } from '../merge-defined.js';
import type { DefinedPartial } from '../merge-defined.js';
import { ReferencePicker } from '../reference/ReferencePicker.js';
import type { ReferencePickerLabels } from '../reference/ReferencePicker.js';
import { compileGuardSource, operandNode } from './expression.js';
import {
  operandFieldCompatible,
  operatorsForField,
  validationOperatorDefinition,
} from './operators.js';
import type {
  ExpressionProblem,
  ListOperand,
  RuleContext,
  RuleField,
  ValidationDraft,
  ValidationOperator,
  ValueOperand,
} from './types.js';
import { validationExpression, withValidationField, withValidationOperator } from './validation.js';

/** The overridable chrome a validation editor uses; no document text lives here. */
export interface ValidationEditorLabels {
  readonly field: string;
  readonly operator: string;
  readonly operandMode: string;
  readonly valueMode: string;
  readonly fieldMode: string;
  readonly listMode: string;
  readonly tableMode: string;
  readonly value: string;
  readonly chooseField: string;
  readonly chooseListField: string;
  readonly chooseTable: string;
  readonly addValue: string;
  readonly removeValue: (index: number) => string;
  readonly lower: string;
  readonly upper: string;
  readonly pattern: string;
  readonly patternPlaceholder: string;
  readonly advanced: string;
  readonly expression: string;
  readonly expressionValid: string;
  readonly expressionInvalid: string;
  readonly noFields: string;
  readonly noneNeeded: string;
  readonly emptyList: string;
  readonly chooseValue: string;
  readonly yes: string;
  readonly no: string;
  readonly placeholder: (primitive: RuleField['primitive']) => string | undefined;
  readonly problem: (problem: ExpressionProblem) => string;
  readonly operators: Readonly<Partial<Record<ValidationOperator, string>>>;
}

/** The English chrome a host starts from and overrides key by key. */
export const DEFAULT_VALIDATION_EDITOR_LABELS: ValidationEditorLabels = {
  field: 'Question',
  operator: 'Is',
  operandMode: 'Compare with',
  valueMode: 'A value',
  fieldMode: 'Another field',
  listMode: 'A list of values',
  tableMode: 'A table',
  value: 'Value',
  chooseField: 'Choose the question to compare with',
  chooseListField: 'Choose a list question',
  chooseTable: 'Choose a table',
  addValue: 'Add another value',
  removeValue: (index: number) => `Remove value ${String(index + 1)}`,
  lower: 'From',
  upper: 'To',
  pattern: 'Pattern',
  patternPlaceholder: 'A[0-9]{3}',
  advanced: 'Advanced',
  expression: 'Condition',
  expressionValid: 'Looks right.',
  expressionInvalid: 'Not finished yet.',
  noFields: 'Choose a question to begin.',
  noneNeeded: 'This operator needs no value.',
  emptyList: 'Add at least one value.',
  chooseValue: 'Choose…',
  yes: 'Yes',
  no: 'No',
  placeholder: placeholderFor,
  problem: defaultProblem,
  operators: {},
};

/** One editor's props: a draft in, a changed draft out, and the context it is checked against. */
export interface ValidationEditorProps {
  readonly value: ValidationDraft;
  readonly context: RuleContext;
  readonly onChange: (draft: ValidationDraft) => void;
  readonly labels?: DefinedPartial<ValidationEditorLabels> | undefined;
  readonly referencePickerLabels?: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  /** Hide the expression preview inside a condition tree, where the parent shows one. */
  readonly showExpression?: boolean | undefined;
}

function defaultProblem(problem: ExpressionProblem): string {
  switch (problem.code) {
    case 'missing-field':
      return 'That question is no longer in the form.';
    case 'missing-table':
      return 'That table is no longer in the form.';
    case 'missing-operand':
      return 'Choose a value to compare with.';
    case 'empty-list':
      return 'Add at least one value to the list.';
    case 'invalid-literal':
      return problem.detail;
    case 'unsupported-primitive':
      return 'This answer cannot be typed here.';
    case 'unprintable':
      return `This condition cannot be shown: ${problem.detail}`;
  }
}

function operatorLabel(labels: ValidationEditorLabels, operator: ValidationOperator): string {
  return labels.operators[operator] ?? validationOperatorDefinition(operator).label;
}

/**
 * One field's validation, with an operand editor shaped by the operator.
 *
 * The draft is controlled: every edit calls `onChange` with a complete next draft, and the
 * operator/field combination is kept valid by falling back to an operator the field supports.
 * The expression preview is the printer's canonical source and, when the draft is complete, the
 * compiler's verdict on it. `ReferencePicker` is how an author names another field by its label
 * rather than typing `f_total_area_sqm`.
 */
export function ValidationEditor(props: ValidationEditorProps): ReactElement {
  const labels: ValidationEditorLabels = mergeDefined(
    DEFAULT_VALIDATION_EDITOR_LABELS,
    props.labels,
  );
  const reactId = useId();
  const baseId = props.id ?? `axb-validation-${reactId}`;
  const field = props.context.fields.find((candidate) => candidate.fieldId === props.value.fieldId);
  const build = validationExpression(props.value, props.context);
  const check = build.ok ? compileGuardSource(build.source, props.context) : undefined;
  // A freshly mounted draft is not red. A control becomes invalid only after the author has
  // left it with the problem still present, so the summary below explains why commit is
  // unavailable before any control accuses the author of a mistake.
  const [touched, setTouched] = useState<readonly string[]>([]);
  const markTouched = (control: string): void => {
    setTouched((current) => (current.includes(control) ? current : [...current, control]));
  };
  const problem = build.ok ? undefined : build.problem;
  const listInvalid = touched.includes('list') && problem?.code === 'empty-list';
  const fieldInvalid =
    touched.includes('field') &&
    problem?.code === 'missing-field' &&
    problem.fieldId === props.value.fieldId;
  const changeValidation = (next: ValidationDraft): void => {
    const previous = props.value;
    if (
      next.operator !== previous.operator ||
      operandModeSignature(next) !== operandModeSignature(previous)
    ) {
      // A new operator or operand mode starts a new draft, so no blur record from the old arity
      // or mode belongs to the controls it mounts.
      setTouched([]);
      props.onChange(next);
      return;
    }
    if (
      (previous.operator === 'one_of' || previous.operator === 'not_one_of') &&
      previous.operand.kind === 'list' &&
      (next.operator === 'one_of' || next.operator === 'not_one_of') &&
      next.operand.kind === 'list' &&
      next.operand.items.length < previous.operand.items.length
    ) {
      // Positions are not item identity. Removal starts a fresh touch cycle rather than accusing
      // the item that moved into a touched position it never occupied before.
      setTouched((current) => current.filter((control) => !control.startsWith('item-')));
    }
    props.onChange(next);
  };

  return (
    <div className={['axb-validation', props.className].filter(Boolean).join(' ')}>
      <div className="axb-validation__row">
        <label className="axb-field" htmlFor={`${baseId}-field`}>
          <span className="axb-field__label">{labels.field}</span>
          <GroupedFieldSelect
            id={`${baseId}-field`}
            fields={props.context.fields}
            value={props.value.fieldId}
            disabled={props.disabled === true}
            invalid={fieldInvalid}
            labels={labels}
            onBlur={() => markTouched('field')}
            onChange={(fieldId) => {
              const next = props.context.fields.find((candidate) => candidate.fieldId === fieldId);
              if (next === undefined) return;
              changeValidation(withValidationField(props.value, next));
            }}
          />
        </label>
        <label className="axb-field" htmlFor={`${baseId}-operator`}>
          <span className="axb-field__label">{labels.operator}</span>
          <select
            id={`${baseId}-operator`}
            className="axb-select"
            value={props.value.operator}
            disabled={props.disabled === true || field === undefined}
            onChange={(event) => {
              const operator = event.currentTarget.value as ValidationOperator;
              changeValidation(withValidationOperator(props.value, operator));
            }}
          >
            {operatorsFor(field, props.value.operator).map((operator) => (
              <option key={operator} value={operator}>
                {operatorLabel(labels, operator)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="axb-validation__operand">
        <OperandEditor
          value={props.value}
          context={props.context}
          labels={labels}
          explicitLabels={props.labels}
          referencePickerLabels={props.referencePickerLabels}
          disabled={props.disabled === true}
          baseId={baseId}
          touched={touched}
          listInvalid={listInvalid}
          onTouched={markTouched}
          onChange={changeValidation}
        />
      </div>
      {props.showExpression === false ? null : (
        <div className="axb-expression">
          {build.ok ? (
            <details className="axb-advanced">
              <summary>{labels.advanced}</summary>
              <span className="axb-expression__label">{labels.expression}</span>{' '}
              <code className="axb-expression__code">{build.source}</code>
            </details>
          ) : (
            <span className="axb-problem">{labels.problem(build.problem)}</span>
          )}
          {/*
            The region announces the verdict only. The expression above and the diagnostic list
            below are rewritten per keystroke; putting them inside the polite region would make a
            screen reader read the whole block again for every character typed.
          */}
          <p
            className={build.ok && check?.ok === true ? 'axb-expression__ok' : 'axb-problem'}
            role="status"
            aria-live="polite"
          >
            {build.ok && check?.ok === true ? labels.expressionValid : labels.expressionInvalid}
          </p>
          {build.ok && check !== undefined && !check.ok ? (
            <ul className="axb-problems" aria-label={labels.expressionInvalid}>
              {check.diagnostics.map((diagnostic) => (
                <li key={`${diagnostic.code}-${String(diagnostic.offset)}`} className="axb-problem">
                  <code>{diagnostic.code}</code> {diagnostic.detail}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
}

function operatorsFor(
  field: RuleField | undefined,
  current: ValidationOperator,
): readonly ValidationOperator[] {
  if (field === undefined) return [current];
  const available = operatorsForField(field);
  return available.includes(current) ? available : [current, ...available];
}

interface OperandEditorProps {
  readonly value: ValidationDraft;
  readonly context: RuleContext;
  readonly labels: ValidationEditorLabels;
  readonly explicitLabels: DefinedPartial<ValidationEditorLabels> | undefined;
  readonly referencePickerLabels: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled: boolean;
  readonly baseId: string;
  readonly touched: readonly string[];
  readonly listInvalid: boolean;
  readonly onTouched: (control: string) => void;
  readonly onChange: (draft: ValidationDraft) => void;
}

function OperandEditor(props: OperandEditorProps): ReactElement {
  const draft = props.value;
  const field = props.context.fields.find((candidate) => candidate.fieldId === draft.fieldId);
  switch (draft.operator) {
    case 'is_empty':
    case 'is_not_empty':
      return <p className="axb-hint">{props.labels.noneNeeded}</p>;
    case 'equals':
    case 'not_equals':
    case 'greater_than':
    case 'less_than':
    case 'greater_or_equal':
    case 'less_or_equal':
    case 'contains':
    case 'starts_with':
    case 'ends_with':
      return (
        <div className="axb-operand axb-operand__row">
          <ModeSelect
            id={`${props.baseId}-mode`}
            value={draft.operand.kind}
            labels={props.labels}
            modes={['value', 'field']}
            disabled={props.disabled}
            onChange={(mode) => {
              if (mode !== 'value' && mode !== 'field') return;
              props.onChange(
                setOperand(
                  draft,
                  operandForMode(mode, draft.operand, draft.operator, field, props.context.fields),
                ),
              );
            }}
          />
          <SingleOperand
            valueId={`${props.baseId}-value`}
            operand={draft.operand}
            field={field}
            operator={draft.operator}
            context={props.context}
            labels={props.labels}
            explicitChooseFieldLabel={props.explicitLabels?.chooseField}
            referencePickerLabels={props.referencePickerLabels}
            disabled={props.disabled}
            invalid={operandInvalid('value', draft.operand, field, props.context, props.touched)}
            onBlur={() => props.onTouched('value')}
            onChange={(operand) => props.onChange(setOperand(draft, operand))}
          />
        </div>
      );
    case 'one_of':
    case 'not_one_of':
      return (
        <ListOperandEditor
          operand={draft.operand}
          field={field}
          operator={draft.operator}
          context={props.context}
          labels={props.labels}
          explicitChooseListFieldLabel={props.explicitLabels?.chooseListField}
          referencePickerLabels={props.referencePickerLabels}
          disabled={props.disabled}
          baseId={props.baseId}
          touched={props.touched}
          listInvalid={props.listInvalid}
          onTouched={props.onTouched}
          onChange={(operand) => props.onChange(setListOperand(draft, operand))}
        />
      );
    case 'between':
      return (
        <div className="axb-between">
          <div className="axb-operand axb-operand__row">
            <ModeSelect
              id={`${props.baseId}-lower-mode`}
              value={draft.lower.kind}
              labels={props.labels}
              modes={['value', 'field']}
              disabled={props.disabled}
              onChange={(mode) => {
                if (mode !== 'value' && mode !== 'field') return;
                props.onChange({
                  ...draft,
                  lower: operandForMode(mode, draft.lower, 'between', field, props.context.fields),
                });
              }}
            />
            <SingleOperand
              valueId={`${props.baseId}-lower-value`}
              operand={draft.lower}
              field={field}
              operator={draft.operator}
              context={props.context}
              labels={{ ...props.labels, value: props.labels.lower }}
              explicitChooseFieldLabel={props.explicitLabels?.chooseField}
              referencePickerLabels={props.referencePickerLabels}
              disabled={props.disabled}
              invalid={operandInvalid('lower', draft.lower, field, props.context, props.touched)}
              onBlur={() => props.onTouched('lower')}
              onChange={(lower) => props.onChange({ ...draft, lower })}
            />
          </div>
          <div className="axb-operand axb-operand__row">
            <ModeSelect
              id={`${props.baseId}-upper-mode`}
              value={draft.upper.kind}
              labels={props.labels}
              modes={['value', 'field']}
              disabled={props.disabled}
              onChange={(mode) => {
                if (mode !== 'value' && mode !== 'field') return;
                props.onChange({
                  ...draft,
                  upper: operandForMode(mode, draft.upper, 'between', field, props.context.fields),
                });
              }}
            />
            <SingleOperand
              valueId={`${props.baseId}-upper-value`}
              operand={draft.upper}
              field={field}
              operator={draft.operator}
              context={props.context}
              labels={{ ...props.labels, value: props.labels.upper }}
              explicitChooseFieldLabel={props.explicitLabels?.chooseField}
              referencePickerLabels={props.referencePickerLabels}
              disabled={props.disabled}
              invalid={operandInvalid('upper', draft.upper, field, props.context, props.touched)}
              onBlur={() => props.onTouched('upper')}
              onChange={(upper) => props.onChange({ ...draft, upper })}
            />
          </div>
        </div>
      );
    case 'matches_pattern':
      return (
        <div className="axb-field">
          <label className="axb-field__label" htmlFor={`${props.baseId}-pattern`}>
            {props.labels.pattern}
          </label>
          <input
            id={`${props.baseId}-pattern`}
            className="axb-input axb-input--mono"
            type="text"
            value={draft.pattern}
            disabled={props.disabled}
            placeholder={props.labels.patternPlaceholder}
            onChange={(event) => props.onChange({ ...draft, pattern: event.currentTarget.value })}
          />
        </div>
      );
  }
}

function ModeSelect(props: {
  readonly id: string;
  readonly value: string;
  readonly labels: ValidationEditorLabels;
  readonly modes: readonly ('value' | 'field' | 'list' | 'table')[];
  readonly disabled: boolean;
  readonly onChange: (mode: 'value' | 'field' | 'list' | 'table') => void;
}): ReactElement {
  const label = (mode: 'value' | 'field' | 'list' | 'table'): string => {
    switch (mode) {
      case 'value':
        return props.labels.valueMode;
      case 'field':
        return props.labels.fieldMode;
      case 'list':
        return props.labels.listMode;
      case 'table':
        return props.labels.tableMode;
    }
  };
  return (
    <label className="axb-field axb-field--inline" htmlFor={props.id}>
      <span className="axb-field__label">{props.labels.operandMode}</span>
      <select
        id={props.id}
        className="axb-select"
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => {
          const mode = event.currentTarget.value;
          if (mode === 'value' || mode === 'field' || mode === 'list' || mode === 'table') {
            props.onChange(mode);
          }
        }}
      >
        {props.modes.map((mode) => (
          <option key={mode} value={mode}>
            {label(mode)}
          </option>
        ))}
      </select>
    </label>
  );
}

function SingleOperand(props: {
  readonly valueId: string;
  readonly operand: ValueOperand;
  readonly field: RuleField | undefined;
  readonly operator: ValidationOperator;
  readonly context: RuleContext;
  readonly labels: ValidationEditorLabels;
  readonly explicitChooseFieldLabel: string | undefined;
  readonly referencePickerLabels: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled: boolean;
  readonly invalid: boolean;
  readonly onBlur: () => void;
  readonly onChange: (operand: ValueOperand) => void;
}): ReactElement {
  const operand = props.operand;
  if (operand.kind === 'field') {
    const chosen = props.context.fields.find((field) => field.fieldId === operand.fieldId);
    const pickerLabels: DefinedPartial<ReferencePickerLabels> = {
      ...props.referencePickerLabels,
      label:
        props.explicitChooseFieldLabel ??
        props.referencePickerLabels?.label ??
        props.labels.chooseField,
    };
    return (
      <div className="axb-operand__field">
        {chosen === undefined ? null : (
          <p className="axb-operand__chosen">
            <span>{chosen.label}</span>
          </p>
        )}
        <ReferencePicker
          fields={fieldsForOperand(props.operator, props.field, props.context.fields)}
          tokenFields={props.context.fields}
          disabled={props.disabled}
          invalid={props.invalid}
          labels={pickerLabels}
          onBlur={props.onBlur}
          onPick={(reference) => props.onChange({ kind: 'field', fieldId: reference.fieldId })}
        />
      </div>
    );
  }
  return (
    <ValueTextInput
      id={props.valueId}
      field={props.field}
      value={operand.text}
      disabled={props.disabled}
      label={props.labels.value}
      labels={props.labels}
      invalid={props.invalid}
      onBlur={props.onBlur}
      onChange={(text) => props.onChange({ kind: 'value', text })}
    />
  );
}

function ValueTextInput(props: {
  readonly id: string;
  readonly field: RuleField | undefined;
  readonly value: string;
  readonly disabled: boolean;
  readonly label: string;
  readonly labels: ValidationEditorLabels;
  readonly invalid: boolean;
  readonly onBlur: () => void;
  readonly onChange: (text: string) => void;
}): ReactElement {
  const primitive = props.field?.primitive ?? 'string';
  if (primitive === 'boolean') {
    return (
      <div className="axb-field">
        <label className="axb-field__label" htmlFor={props.id}>
          {props.label}
        </label>
        <select
          id={props.id}
          className="axb-select"
          value={props.value}
          disabled={props.disabled}
          aria-invalid={props.invalid ? true : undefined}
          onBlur={props.onBlur}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        >
          <option value="">{props.labels.chooseValue}</option>
          <option value="true">{props.labels.yes}</option>
          <option value="false">{props.labels.no}</option>
        </select>
      </div>
    );
  }
  const inputMode: 'decimal' | undefined =
    primitive === 'integer' || primitive === 'decimal' || primitive === 'money'
      ? 'decimal'
      : undefined;
  return (
    <div className="axb-field">
      <label className="axb-field__label" htmlFor={props.id}>
        {props.label}
      </label>
      <input
        id={props.id}
        className="axb-input"
        type={primitive === 'date' ? 'date' : 'text'}
        inputMode={inputMode}
        value={props.value}
        disabled={props.disabled}
        aria-invalid={props.invalid ? true : undefined}
        placeholder={props.labels.placeholder(primitive)}
        onBlur={props.onBlur}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      />
    </div>
  );
}

function placeholderFor(primitive: RuleField['primitive']): string | undefined {
  switch (primitive) {
    case 'integer':
      return '42';
    case 'decimal':
      return '12.5';
    case 'money':
      return '10.50';
    case 'date':
      return '2026-01-31';
    case 'instant':
      return '2026-01-31T09:00:00.000Z';
    default:
      return undefined;
  }
}

function ListOperandEditor(props: {
  readonly operand: ListOperand;
  readonly field: RuleField | undefined;
  readonly operator: 'one_of' | 'not_one_of';
  readonly context: RuleContext;
  readonly labels: ValidationEditorLabels;
  readonly explicitChooseListFieldLabel: string | undefined;
  readonly referencePickerLabels: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled: boolean;
  readonly baseId: string;
  readonly touched: readonly string[];
  readonly listInvalid: boolean;
  readonly onTouched: (control: string) => void;
  readonly onChange: (operand: ListOperand) => void;
}): ReactElement {
  const hasFieldCandidate =
    fieldsForOperand(props.operator, props.field, props.context.fields).length > 0;
  const setTables = (props.context.tables ?? []).filter((table) => table.kind === 'set');
  const modes: ('list' | 'field' | 'table')[] = ['list'];
  if (hasFieldCandidate) modes.push('field');
  if (setTables.length > 0) modes.push('table');
  return (
    <div className="axb-list-operand">
      <ModeSelect
        id={`${props.baseId}-list-mode`}
        value={props.operand.kind}
        labels={props.labels}
        modes={modes}
        disabled={props.disabled}
        onChange={(mode) => {
          if (mode === 'list') props.onChange({ kind: 'list', items: [] });
          if (mode === 'field') {
            props.onChange({
              kind: 'field',
              fieldId:
                fieldsForOperand(props.operator, props.field, props.context.fields)[0]?.fieldId ??
                '',
            });
          }
          if (mode === 'table') {
            props.onChange({ kind: 'table', tableId: setTables[0]?.tableId ?? '' });
          }
        }}
      />
      {props.operand.kind === 'list' ? (
        props.field === undefined ? null : (
          <div className="axb-list-editor">
            {props.operand.items.map((item, index) => (
              <div key={String(index)} className="axb-list-editor__row">
                <ValueTextInput
                  id={`${props.baseId}-item-${String(index)}`}
                  field={props.field}
                  value={item}
                  disabled={props.disabled}
                  label={`${props.labels.value} ${String(index + 1)}`}
                  labels={props.labels}
                  invalid={operandInvalid(
                    `item-${String(index)}`,
                    { kind: 'value', text: item },
                    props.field,
                    props.context,
                    props.touched,
                  )}
                  onBlur={() => props.onTouched(`item-${String(index)}`)}
                  onChange={(text) => {
                    const items = props.operand.kind === 'list' ? [...props.operand.items] : [];
                    items[index] = text;
                    props.onChange({ kind: 'list', items });
                  }}
                />
                <button
                  type="button"
                  className="axb-button axb-button--quiet"
                  disabled={props.disabled}
                  aria-label={props.labels.removeValue(index)}
                  onClick={() => {
                    const items = props.operand.kind === 'list' ? [...props.operand.items] : [];
                    props.onChange({
                      kind: 'list',
                      items: items.filter((_, position) => position !== index),
                    });
                  }}
                >
                  ×
                </button>
              </div>
            ))}
            {/*
              The add button is the control whose blur records the touch and whose action fills
              the list, so it carries the description that turns an empty list from a hint into
              a perceivable error the screen reader announces with the control.
            */}
            <button
              type="button"
              className="axb-button"
              disabled={props.disabled}
              aria-describedby={
                props.operand.items.length === 0 ? `${props.baseId}-list-error` : undefined
              }
              onBlur={() => props.onTouched('list')}
              onClick={() => {
                const items = props.operand.kind === 'list' ? [...props.operand.items] : [];
                props.onChange({ kind: 'list', items: [...items, ''] });
              }}
            >
              {props.labels.addValue}
            </button>
            {props.operand.items.length === 0 ? (
              <p
                id={`${props.baseId}-list-error`}
                className={props.listInvalid ? 'axb-field__error' : 'axb-hint'}
              >
                {props.labels.emptyList}
              </p>
            ) : null}
          </div>
        )
      ) : null}
      {props.operand.kind === 'field' ? (
        <ReferencePicker
          fields={fieldsForOperand(props.operator, props.field, props.context.fields)}
          tokenFields={props.context.fields}
          disabled={props.disabled}
          invalid={operandInvalid(
            'list-field',
            props.operand,
            props.field,
            props.context,
            props.touched,
          )}
          onBlur={() => props.onTouched('list-field')}
          labels={{
            ...props.referencePickerLabels,
            label:
              props.explicitChooseListFieldLabel ??
              props.referencePickerLabels?.label ??
              props.labels.chooseListField,
          }}
          onPick={(reference) => props.onChange({ kind: 'field', fieldId: reference.fieldId })}
        />
      ) : null}
      {props.operand.kind === 'table' ? (
        <div className="axb-field">
          <label className="axb-field__label" htmlFor={`${props.baseId}-table`}>
            {props.labels.chooseTable}
          </label>
          <select
            id={`${props.baseId}-table`}
            className="axb-select"
            value={props.operand.tableId}
            disabled={props.disabled}
            onChange={(event) =>
              props.onChange({ kind: 'table', tableId: event.currentTarget.value })
            }
          >
            {setTables.map((table) => (
              <option key={table.tableId} value={table.tableId}>
                {table.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  );
}

/** The operand kinds whose replacement starts a fresh touched-state lifetime. */
function operandModeSignature(draft: ValidationDraft): string {
  switch (draft.operator) {
    case 'equals':
    case 'not_equals':
    case 'greater_than':
    case 'less_than':
    case 'greater_or_equal':
    case 'less_or_equal':
    case 'contains':
    case 'starts_with':
    case 'ends_with':
    case 'one_of':
    case 'not_one_of':
      return draft.operand.kind;
    case 'between':
      return `${draft.lower.kind}:${draft.upper.kind}`;
    case 'is_empty':
    case 'is_not_empty':
    case 'matches_pattern':
      return '';
  }
}

/** Whether this operand is itself invalid and the author has left that control. */
function operandInvalid(
  control: string,
  operand: ValueOperand,
  field: RuleField | undefined,
  context: RuleContext,
  touched: readonly string[],
): boolean {
  if (!touched.includes(control) || field === undefined) return false;
  const built = operandNode(operand, field, context);
  if (built.ok) return false;
  switch (built.problem.code) {
    case 'missing-field':
    case 'invalid-literal':
    case 'missing-operand':
    case 'unsupported-primitive':
      return true;
    case 'missing-table':
    case 'empty-list':
    case 'unprintable':
      // The list's own emptiness and a table or printer problem are reported by the summary,
      // not by the single-value control the author just left.
      return false;
    default:
      return assertNever(built.problem);
  }
}

function fieldsForOperand(
  operator: ValidationOperator,
  field: RuleField | undefined,
  fields: readonly RuleField[],
): readonly RuleField[] {
  const primitive = field?.primitive;
  if (primitive === undefined) return [];
  return fields.filter((candidate) => operandFieldCompatible(operator, primitive, candidate));
}

function firstCompatibleField(
  operator: ValidationOperator,
  field: RuleField | undefined,
  fields: readonly RuleField[],
): RuleField | undefined {
  return fieldsForOperand(operator, field, fields)[0];
}

function operandForMode(
  mode: 'value' | 'field',
  current: ValueOperand,
  operator: ValidationOperator,
  field: RuleField | undefined,
  fields: readonly RuleField[],
): ValueOperand {
  if (mode === 'field') {
    return {
      kind: 'field',
      fieldId: firstCompatibleField(operator, field, fields)?.fieldId ?? '',
    };
  }
  return { kind: 'value', text: current.kind === 'value' ? current.text : '' };
}

function setOperand(draft: ValidationDraft, operand: ValueOperand): ValidationDraft {
  switch (draft.operator) {
    case 'equals':
    case 'not_equals':
    case 'greater_than':
    case 'less_than':
    case 'greater_or_equal':
    case 'less_or_equal':
    case 'contains':
    case 'starts_with':
    case 'ends_with':
      return { ...draft, operand };
    default:
      return draft;
  }
}

function setListOperand(draft: ValidationDraft, operand: ListOperand): ValidationDraft {
  if (draft.operator === 'one_of' || draft.operator === 'not_one_of') {
    return { ...draft, operand };
  }
  return draft;
}

/** A grouped field selector for the subject field, which needs no search at normal form sizes. */
function GroupedFieldSelect(props: {
  readonly id: string;
  readonly fields: readonly RuleField[];
  readonly value: string;
  readonly disabled: boolean;
  readonly invalid: boolean;
  readonly labels: ValidationEditorLabels;
  readonly onBlur: () => void;
  readonly onChange: (fieldId: string) => void;
}): ReactElement {
  if (props.fields.length === 0) {
    return <span className="axb-hint">{props.labels.noFields}</span>;
  }
  const groups = new Map<string, RuleField[]>();
  for (const field of props.fields) {
    const key = `${field.pageLabel ?? ''}\u0000${field.sectionLabel ?? ''}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [field]);
    else group.push(field);
  }
  return (
    <select
      id={props.id}
      className="axb-select"
      value={props.value}
      disabled={props.disabled}
      aria-invalid={props.invalid ? true : undefined}
      onBlur={props.onBlur}
      onChange={(event) => props.onChange(event.currentTarget.value)}
    >
      <option value="">{props.labels.chooseValue}</option>
      {[...groups].map(([key, fields]) => {
        const [first] = fields;
        const page = first?.pageLabel;
        const section = first?.sectionLabel;
        const label = section ?? page ?? '';
        return (
          <optgroup key={key} label={label}>
            {fields.map((field) => (
              <option key={field.fieldId} value={field.fieldId}>
                {field.label}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}
