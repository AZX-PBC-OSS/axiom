import { useId } from 'react';
import type { ReactElement } from 'react';
import { mergeDefined } from '../merge-defined.js';
import type { DefinedPartial } from '../merge-defined.js';
import type { ReferencePickerLabels } from '../reference/ReferencePicker.js';
import { defaultConditionDraft } from './condition.js';
import type { ConditionDraft, RuleContext, ValidationDraft } from './types.js';
import { ValidationEditor } from './ValidationEditor.js';
import type { ValidationEditorLabels } from './ValidationEditor.js';

/** The overridable chrome a condition tree uses. */
export interface ConditionEditorLabels {
  readonly condition: string;
  readonly mode: string;
  readonly predicateMode: string;
  readonly andMode: string;
  readonly orMode: string;
  readonly notMode: string;
  readonly first: string;
  readonly second: string;
  readonly nested: string;
}

/** The English chrome a host starts from and overrides key by key. */
export const DEFAULT_CONDITION_EDITOR_LABELS: ConditionEditorLabels = {
  condition: 'Condition',
  mode: 'Match',
  predicateMode: 'A single condition',
  andMode: 'All of these',
  orMode: 'Any of these',
  notMode: 'Not this condition',
  first: 'First condition',
  second: 'Second condition',
  nested: 'Condition to negate',
};

/** The condition sub-builder's props. */
export interface ConditionEditorProps {
  readonly value: ConditionDraft;
  readonly context: RuleContext;
  readonly onChange: (draft: ConditionDraft) => void;
  readonly labels?: DefinedPartial<ConditionEditorLabels> | undefined;
  readonly validationLabels?: DefinedPartial<ValidationEditorLabels> | undefined;
  readonly referencePickerLabels?: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  /** Guidance for the whole tree, rendered beside its heading and never inside the control. */
  readonly description?: string | undefined;
}

/**
 * A condition tree: a field check, `and`, `or`, or `not`.
 *
 * Switching a node's mode preserves what it meant where it can: `not` wraps the current node,
 * and `and`/`or` keep it as the first operand and add a fresh predicate as the second. A predicate
 * delegates to `ValidationEditor`, so the one operator vocabulary and the one expression builder
 * serve both the validation editor and every condition in a rule.
 */
export function ConditionEditor(props: ConditionEditorProps): ReactElement {
  const labels: ConditionEditorLabels = mergeDefined(DEFAULT_CONDITION_EDITOR_LABELS, props.labels);
  const reactId = useId();
  const baseId = props.id ?? `axb-condition-${reactId}`;
  const mode = props.value.kind;

  const changeMode = (next: 'predicate' | 'and' | 'or' | 'not'): void => {
    if (next === mode) return;
    if (next === 'predicate') {
      props.onChange({
        kind: 'predicate',
        predicate:
          props.value.kind === 'predicate' ? props.value.predicate : defaultPredicate(props.value),
      });
      return;
    }
    if (next === 'not') {
      props.onChange({ kind: 'not', operand: props.value });
      return;
    }
    props.onChange({
      kind: next,
      operands: [props.value, defaultConditionDraft(props.context)],
    });
  };

  return (
    <div
      className={['axb-condition', props.className].filter(Boolean).join(' ')}
      role="group"
      aria-labelledby={`${baseId}-heading`}
      aria-describedby={props.description === undefined ? undefined : `${baseId}-description`}
    >
      <div className="axb-condition__head">
        <div className="axb-condition__intro">
          <span className="axb-condition__label" id={`${baseId}-heading`}>
            {labels.condition}
          </span>
          {props.description === undefined ? null : (
            <p className="axb-hint" id={`${baseId}-description`}>
              {props.description}
            </p>
          )}
        </div>
        <label className="axb-field axb-field--inline" htmlFor={`${baseId}-mode`}>
          <span className="axb-field__label">{labels.mode}</span>
          <select
            id={`${baseId}-mode`}
            className="axb-select"
            value={mode}
            disabled={props.disabled === true}
            onChange={(event) => {
              const next = event.currentTarget.value;
              if (next === 'predicate' || next === 'and' || next === 'or' || next === 'not') {
                changeMode(next);
              }
            }}
          >
            <option value="predicate">{labels.predicateMode}</option>
            <option value="and">{labels.andMode}</option>
            <option value="or">{labels.orMode}</option>
            <option value="not">{labels.notMode}</option>
          </select>
        </label>
      </div>
      {props.value.kind === 'predicate' ? (
        <ValidationEditor
          value={props.value.predicate}
          context={props.context}
          labels={props.validationLabels}
          referencePickerLabels={props.referencePickerLabels}
          disabled={props.disabled}
          showExpression={false}
          onChange={(predicate) => props.onChange({ kind: 'predicate', predicate })}
        />
      ) : null}
      {props.value.kind === 'and' || props.value.kind === 'or' ? (
        <div className="axb-condition__children">
          <ConditionChild
            legend={labels.first}
            value={props.value.operands[0]}
            context={props.context}
            labels={props.labels}
            validationLabels={props.validationLabels}
            referencePickerLabels={props.referencePickerLabels}
            disabled={props.disabled}
            onChange={(first) => {
              if (props.value.kind !== 'and' && props.value.kind !== 'or') return;
              props.onChange({
                kind: props.value.kind,
                operands: [first, props.value.operands[1]],
              });
            }}
          />
          <ConditionChild
            legend={labels.second}
            value={props.value.operands[1]}
            context={props.context}
            labels={props.labels}
            validationLabels={props.validationLabels}
            referencePickerLabels={props.referencePickerLabels}
            disabled={props.disabled}
            onChange={(second) => {
              if (props.value.kind !== 'and' && props.value.kind !== 'or') return;
              props.onChange({
                kind: props.value.kind,
                operands: [props.value.operands[0], second],
              });
            }}
          />
        </div>
      ) : null}
      {props.value.kind === 'not' ? (
        <ConditionChild
          legend={labels.nested}
          value={props.value.operand}
          context={props.context}
          labels={props.labels}
          validationLabels={props.validationLabels}
          referencePickerLabels={props.referencePickerLabels}
          disabled={props.disabled}
          onChange={(operand) => props.onChange({ kind: 'not', operand })}
        />
      ) : null}
    </div>
  );
}

function ConditionChild(props: {
  readonly legend: string;
  readonly value: ConditionDraft;
  readonly context: RuleContext;
  readonly labels: DefinedPartial<ConditionEditorLabels> | undefined;
  readonly validationLabels: DefinedPartial<ValidationEditorLabels> | undefined;
  readonly referencePickerLabels: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled: boolean | undefined;
  readonly onChange: (draft: ConditionDraft) => void;
}): ReactElement {
  return (
    <fieldset className="axb-condition__child">
      <legend>{props.legend}</legend>
      <ConditionEditor
        value={props.value}
        context={props.context}
        labels={props.labels}
        validationLabels={props.validationLabels}
        referencePickerLabels={props.referencePickerLabels}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    </fieldset>
  );
}

function defaultPredicate(value: ConditionDraft): ValidationDraft {
  if (value.kind === 'predicate') return value.predicate;
  if (value.kind === 'not') return defaultPredicate(value.operand);
  return defaultPredicate(value.operands[0]);
}
