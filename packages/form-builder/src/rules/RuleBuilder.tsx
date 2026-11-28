import { useId, useRef } from 'react';
import type { ReactElement } from 'react';
import { ReferencePicker } from '../reference/ReferencePicker.js';
import type { ReferencePickerLabels } from '../reference/ReferencePicker.js';
import { insertReferenceAtCaret } from '../reference/token.js';
import { ConditionEditor } from './ConditionEditor.js';
import type { ConditionEditorLabels } from './ConditionEditor.js';
import { defaultConditionDraft } from './condition.js';
import { rowContext } from './expression.js';
import {
  DEFAULT_RULE_SENTENCE_LABELS,
  deriveRuleSentence,
  renderRuleSentence,
} from './sentence.js';
import type { RuleSentenceLabels } from './sentence.js';
import {
  defaultKeyFieldIds,
  defaultRuleTemplateDraft,
  ruleBuilderBuild,
  ruleTemplateNeedsMessage,
  templatesForContext,
} from './templates.js';
import type {
  EmittedRule,
  RuleBuild,
  RuleProblem,
  RuleTemplateDefinition,
  RuleTemplateDraft,
} from './templates.js';
import type { RuleContext, RuleField } from './types.js';
import { ValidationEditor } from './ValidationEditor.js';
import type { ValidationEditorLabels } from './ValidationEditor.js';

/** The overridable chrome the rule builder uses. */
export interface RuleBuilderLabels {
  readonly template: string;
  readonly ruleId: string;
  readonly messageKey: string;
  readonly field: string;
  /** The numeric question a total is written into; distinct from a condition's question. */
  readonly totalField: string;
  readonly target: string;
  readonly targetField: string;
  readonly targetSection: string;
  readonly show: string;
  readonly hide: string;
  readonly table: string;
  readonly column: string;
  readonly condition: string;
  readonly formula: string;
  readonly addReference: string;
  readonly hard: string;
  readonly preview: string;
  readonly sentence: string;
  readonly expression: string;
  readonly advanced: string;
  readonly commit: string;
  readonly ready: string;
  readonly notReady: string;
  readonly noTables: string;
  readonly keyField: string;
  readonly outputColumn: string;
  readonly chooseTable: string;
  readonly noField: string;
  readonly noColumn: string;
  readonly templateLabel: (template: RuleTemplateDefinition) => string;
  readonly problem: (problem: RuleProblem) => string;
}

const DEFAULT_LABELS: RuleBuilderLabels = {
  template: 'What it does',
  ruleId: 'Check name (optional)',
  messageKey: 'Message name',
  field: 'Question',
  totalField: 'Question to total',
  target: 'Applies to',
  targetField: 'One question',
  targetSection: 'A section',
  show: 'Show',
  hide: 'Hide',
  table: 'Table',
  column: 'Column',
  condition: 'Condition',
  formula: 'Formula',
  addReference: 'Insert a question',
  hard: 'A hard blocker cannot be overridden',
  preview: 'What this check will say',
  sentence: 'This check says',
  expression: 'Condition',
  advanced: 'Advanced',
  commit: 'Add check',
  ready: 'Ready to add.',
  notReady: 'Not ready yet.',
  noTables: 'Add a table question to use this template.',
  keyField: 'Column that identifies a row',
  outputColumn: 'Output column (optional)',
  chooseTable: 'Choose a table',
  noField: 'There is no question to choose.',
  noColumn: 'This table has no columns.',
  templateLabel: (template: RuleTemplateDefinition) => template.label,
  problem: defaultProblem,
};

function defaultProblem(problem: RuleProblem): string {
  switch (problem.code) {
    case 'missing-field':
      return 'Choose a question.';
    case 'missing-table':
      return 'Choose a table.';
    case 'missing-column':
      return 'Choose a column.';
    case 'missing-section':
      return 'Choose a section.';
    case 'table-columns-missing':
      return 'That table has no columns.';
    case 'missing-message-key':
      return 'Give this check a message.';
    case 'missing-source':
      return 'Write the formula this check calculates.';
    case 'key-count':
      return `This table takes ${String(problem.expected)} key field${problem.expected === 1 ? '' : 's'}, not ${String(problem.actual)}.`;
    case 'expression':
      switch (problem.problem.code) {
        case 'missing-operand':
          return 'Choose a value to compare with.';
        case 'empty-list':
          return 'Add at least one value to the list.';
        case 'invalid-literal':
          return problem.problem.detail;
        case 'unprintable':
          return `This condition cannot be shown: ${problem.problem.detail}`;
        case 'missing-field':
          return `There is no question or row field named ${problem.problem.fieldId}.`;
        case 'missing-table':
          return 'That table is no longer in the form.';
        case 'unsupported-primitive':
          return 'This answer cannot be typed here.';
      }
  }
}

/** The rule builder's props: a draft in, a changed draft out, and a complete rule on commit. */
export interface RuleBuilderProps {
  readonly value: RuleTemplateDraft;
  readonly context: RuleContext;
  readonly onChange: (draft: RuleTemplateDraft) => void;
  readonly onCommit?: ((rule: EmittedRule) => void) | undefined;
  readonly labels?: Partial<RuleBuilderLabels> | undefined;
  readonly validationLabels?: Partial<ValidationEditorLabels> | undefined;
  readonly conditionLabels?: Partial<ConditionEditorLabels> | undefined;
  readonly sentenceLabels?: Partial<RuleSentenceLabels> | undefined;
  readonly referencePickerLabels?: Partial<ReferencePickerLabels> | undefined;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  /**
   * The host's message slot for a template that raises a sentence.
   *
   * A host with its own message control supplies the key the store will mint (or any non-empty
   * placeholder, since the store mints from the rule id) and the builder stops rendering its own
   * key field; an empty string keeps the template incomplete, which is how the host says "no
   * message yet". Absent means the author edits the key here, which is the default.
   */
  readonly messageKey?: string | undefined;
}

/**
 * Sentence templates that compile to rules.
 *
 * The draft is controlled and the expression is built as a tree and printed by the compiler's
 * printer on every change, so the source under the sentence is what will be stored. `onCommit`
 * receives the `EmittedRule` only when the draft is complete and the compiler accepts it; a draft
 * that is not ready still renders its sentence and the reason it is not ready.
 */
export function RuleBuilder(props: RuleBuilderProps): ReactElement {
  const labels: RuleBuilderLabels = { ...DEFAULT_LABELS, ...props.labels };
  const reactId = useId();
  const baseId = props.id ?? `axb-rule-builder-${reactId}`;
  // The host's key is part of the draft the template builds from, so readiness and the emitted
  // sentence agree with the message the author wrote in the host's control.
  const draft =
    props.messageKey === undefined ? props.value : { ...props.value, messageKey: props.messageKey };
  const build = ruleBuilderBuild(draft, props.context);
  const sentenceRule =
    build.rule === undefined ? undefined : { ...build.rule, ruleId: build.rule.ruleId ?? '' };
  const sentence =
    sentenceRule === undefined
      ? labels.notReady
      : renderRuleSentence(deriveRuleSentence(sentenceRule, props.context), {
          ...DEFAULT_RULE_SENTENCE_LABELS,
          ...props.sentenceLabels,
        });
  const expression = displayExpression(build);
  const templates = templatesForContext(props.context);

  return (
    <div className={['axb-rule-builder', props.className].filter(Boolean).join(' ')}>
      <div className="axb-validation__row">
        <label className="axb-field" htmlFor={`${baseId}-template`}>
          <span className="axb-field__label">{labels.template}</span>
          <select
            id={`${baseId}-template`}
            className="axb-select"
            value={props.value.template}
            disabled={props.disabled === true}
            onChange={(event) => {
              const template = event.currentTarget.value;
              const known = templates.find((definition) => definition.id === template);
              if (known === undefined) return;
              props.onChange(defaultRuleTemplateDraft(known.id, props.context));
            }}
          >
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {labels.templateLabel(template)}
              </option>
            ))}
          </select>
        </label>
        <label className="axb-field" htmlFor={`${baseId}-rule-id`}>
          <span className="axb-field__label">{labels.ruleId}</span>
          <input
            id={`${baseId}-rule-id`}
            className="axb-input axb-input--mono"
            type="text"
            value={props.value.ruleId ?? ''}
            disabled={props.disabled === true}
            onChange={(event) => {
              const value = event.currentTarget.value;
              props.onChange(setRuleId(props.value, value));
            }}
          />
        </label>
      </div>
      <TemplateFields
        draft={props.value}
        context={props.context}
        labels={labels}
        explicitAddReferenceLabel={props.labels?.addReference}
        validationLabels={props.validationLabels}
        conditionLabels={props.conditionLabels}
        referencePickerLabels={props.referencePickerLabels}
        disabled={props.disabled === true}
        baseId={baseId}
        onChange={props.onChange}
      />
      {props.messageKey === undefined && needsMessage(props.value) ? (
        <label className="axb-field">
          <span className="axb-field__label">{labels.messageKey}</span>
          <input
            className="axb-input axb-input--mono"
            type="text"
            value={props.value.messageKey ?? ''}
            disabled={props.disabled === true}
            onChange={(event) => {
              const value = event.currentTarget.value;
              props.onChange(setMessageKey(props.value, value));
            }}
          />
        </label>
      ) : null}
      <div className="axb-rule-preview">
        <p className="axb-rule-preview__sentence">
          <span className="axb-rule-preview__label">{labels.sentence}</span> {sentence}
        </p>
        {expression === undefined ? null : (
          <details className="axb-advanced">
            <summary>{labels.advanced}</summary>
            <p className="axb-rule-preview__expression">
              <span className="axb-rule-preview__label">{labels.expression}</span>{' '}
              <code>{expression}</code>
            </p>
          </details>
        )}
        {build.problems.length === 0 ? null : (
          <ul className="axb-problems" aria-label={labels.notReady}>
            {build.problems.map((problem, index) => (
              <li key={`${problem.code}-${String(index)}`} className="axb-problem">
                {labels.problem(problem)}
              </li>
            ))}
          </ul>
        )}
        {build.diagnostics.length === 0 ? null : (
          <ul className="axb-problems" aria-label={labels.notReady}>
            {build.diagnostics.map((diagnostic) => (
              <li key={`${diagnostic.code}-${String(diagnostic.offset)}`} className="axb-problem">
                <code>{diagnostic.code}</code> {diagnostic.detail}
              </li>
            ))}
          </ul>
        )}
        {/*
          The live region holds the verdict, not the transcript: the sentence and the problem list
          above change on every keystroke, and a polite region around them would re-announce the
          whole preview per character. Readiness flips only when the draft becomes usable.
        */}
        <p className={build.ready ? 'axb-ready' : 'axb-hint'} role="status" aria-live="polite">
          {build.ready ? labels.ready : labels.notReady}
        </p>
      </div>
      {props.onCommit === undefined ? null : (
        <button
          type="button"
          className="axb-button axb-button--primary"
          disabled={props.disabled === true || !build.ready || build.rule === undefined}
          onClick={() => {
            if (build.rule !== undefined) props.onCommit?.(build.rule);
          }}
        >
          {labels.commit}
        </button>
      )}
    </div>
  );
}

function TemplateFields(props: {
  readonly draft: RuleTemplateDraft;
  readonly context: RuleContext;
  readonly labels: RuleBuilderLabels;
  readonly explicitAddReferenceLabel: string | undefined;
  readonly validationLabels: Partial<ValidationEditorLabels> | undefined;
  readonly conditionLabels: Partial<ConditionEditorLabels> | undefined;
  readonly referencePickerLabels: Partial<ReferencePickerLabels> | undefined;
  readonly disabled: boolean;
  readonly baseId: string;
  readonly onChange: (draft: RuleTemplateDraft) => void;
}): ReactElement {
  const draft = props.draft;
  switch (draft.template) {
    case 'require':
      return (
        <div className="axb-template-fields">
          <FieldSelect
            id={`${props.baseId}-require-field`}
            label={props.labels.field}
            emptyText={props.labels.noField}
            fields={props.context.fields.filter((field) => field.primitive !== 'array')}
            value={draft.fieldId}
            disabled={props.disabled}
            onChange={(fieldId) => props.onChange({ ...draft, fieldId })}
          />
          <label className="axb-check">
            <input
              type="checkbox"
              checked={draft.condition !== undefined}
              disabled={props.disabled}
              onChange={(event) => {
                if (event.currentTarget.checked) {
                  props.onChange({
                    ...draft,
                    condition: defaultConditionDraft(props.context),
                  });
                } else {
                  const { condition: _condition, ...rest } = draft;
                  props.onChange(rest);
                }
              }}
            />
            <span>{props.labels.condition}</span>
          </label>
          {draft.condition === undefined ? null : (
            <ConditionEditor
              value={draft.condition}
              context={props.context}
              labels={props.conditionLabels}
              validationLabels={props.validationLabels}
              referencePickerLabels={props.referencePickerLabels}
              disabled={props.disabled}
              onChange={(condition) => props.onChange({ ...draft, condition })}
            />
          )}
        </div>
      );
    case 'show-hide':
      return (
        <div className="axb-template-fields">
          <label className="axb-field">
            <span className="axb-field__label">{props.labels.target}</span>
            <select
              className="axb-select"
              value={draft.target.kind}
              disabled={props.disabled}
              onChange={(event) => {
                const kind = event.currentTarget.value;
                if (kind === 'section') {
                  const section = props.context.sections?.[0];
                  props.onChange({
                    ...draft,
                    target: { kind: 'section', sectionId: section?.sectionId ?? '' },
                  });
                } else {
                  props.onChange({
                    ...draft,
                    target: { kind: 'field', fieldId: firstFieldId(props.context) },
                  });
                }
              }}
            >
              <option value="field">{props.labels.targetField}</option>
              <option value="section">{props.labels.targetSection}</option>
            </select>
          </label>
          {draft.target.kind === 'field' ? (
            <FieldSelect
              id={`${props.baseId}-show-field`}
              label={props.labels.field}
              emptyText={props.labels.noField}
              fields={props.context.fields}
              value={draft.target.fieldId}
              disabled={props.disabled}
              onChange={(fieldId) =>
                props.onChange({ ...draft, target: { kind: 'field', fieldId } })
              }
            />
          ) : (
            <label className="axb-field">
              <span className="axb-field__label">{props.labels.targetSection}</span>
              <select
                className="axb-select"
                value={draft.target.sectionId}
                disabled={props.disabled}
                onChange={(event) =>
                  props.onChange({
                    ...draft,
                    target: { kind: 'section', sectionId: event.currentTarget.value },
                  })
                }
              >
                {(props.context.sections ?? []).map((section) => (
                  <option key={section.sectionId} value={section.sectionId}>
                    {section.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="axb-field">
            <span className="axb-field__label">{props.labels.show}</span>
            <select
              className="axb-select"
              value={draft.mode}
              disabled={props.disabled}
              onChange={(event) => {
                const mode = event.currentTarget.value;
                if (mode === 'show' || mode === 'hide') {
                  props.onChange({ ...draft, mode });
                }
              }}
            >
              <option value="show">{props.labels.show}</option>
              <option value="hide">{props.labels.hide}</option>
            </select>
          </label>
          <ConditionEditor
            value={draft.condition}
            context={props.context}
            labels={props.conditionLabels}
            validationLabels={props.validationLabels}
            referencePickerLabels={props.referencePickerLabels}
            disabled={props.disabled}
            onChange={(condition) => props.onChange({ ...draft, condition })}
          />
        </div>
      );
    case 'calculate-total':
      return (
        <div className="axb-template-fields">
          <FieldSelect
            id={`${props.baseId}-total-target`}
            label={props.labels.totalField}
            emptyText={props.labels.noField}
            fields={targetFields(props.context.fields, 'number')}
            value={draft.fieldId}
            disabled={props.disabled}
            onChange={(fieldId) => props.onChange({ ...draft, fieldId })}
          />
          <TableFieldSelect
            id={`${props.baseId}-total-table`}
            label={props.labels.table}
            fields={props.context.fields}
            value={draft.tableFieldId}
            disabled={props.disabled}
            labels={props.labels}
            onChange={(tableFieldId) => {
              const table = props.context.fields.find((field) => field.fieldId === tableFieldId);
              props.onChange({
                ...draft,
                tableFieldId,
                columnFieldId: table?.columns?.[0]?.fieldId ?? '',
              });
            }}
          />
          <ColumnSelect
            id={`${props.baseId}-total-column`}
            label={props.labels.column}
            emptyText={props.labels.noColumn}
            table={props.context.fields.find((field) => field.fieldId === draft.tableFieldId)}
            value={draft.columnFieldId}
            disabled={props.disabled}
            onChange={(columnFieldId) => props.onChange({ ...draft, columnFieldId })}
          />
        </div>
      );
    case 'calculate-count':
    case 'calculate-any':
    case 'calculate-all': {
      const table = props.context.fields.find((field) => field.fieldId === draft.tableFieldId);
      const row = table === undefined ? props.context : rowContext(table, props.context.tables);
      return (
        <div className="axb-template-fields">
          <FieldSelect
            id={`${props.baseId}-aggregate-target`}
            label={props.labels.field}
            emptyText={props.labels.noField}
            fields={targetFields(
              props.context.fields,
              draft.template === 'calculate-count' ? 'integer' : 'boolean',
            )}
            value={draft.fieldId}
            disabled={props.disabled}
            onChange={(fieldId) => props.onChange({ ...draft, fieldId })}
          />
          <TableFieldSelect
            id={`${props.baseId}-aggregate-table`}
            label={props.labels.table}
            fields={props.context.fields}
            value={draft.tableFieldId}
            disabled={props.disabled}
            labels={props.labels}
            onChange={(tableFieldId) => {
              const next = props.context.fields.find((field) => field.fieldId === tableFieldId);
              const nextRow =
                next === undefined ? props.context : rowContext(next, props.context.tables);
              props.onChange({
                ...draft,
                tableFieldId,
                condition: defaultConditionDraft(nextRow),
              });
            }}
          />
          <ConditionEditor
            value={draft.condition}
            context={row}
            labels={props.conditionLabels}
            validationLabels={props.validationLabels}
            referencePickerLabels={props.referencePickerLabels}
            disabled={props.disabled}
            onChange={(condition) => props.onChange({ ...draft, condition })}
          />
        </div>
      );
    }
    case 'calculate-formula':
      return (
        <div className="axb-template-fields">
          <FieldSelect
            id={`${props.baseId}-formula-target`}
            label={props.labels.field}
            emptyText={props.labels.noField}
            fields={props.context.fields.filter((field) => field.primitive !== 'array')}
            value={draft.fieldId}
            disabled={props.disabled}
            onChange={(fieldId) => props.onChange({ ...draft, fieldId })}
          />
          <FormulaField
            draft={draft}
            context={props.context}
            labels={props.labels}
            explicitAddReferenceLabel={props.explicitAddReferenceLabel}
            referencePickerLabels={props.referencePickerLabels}
            disabled={props.disabled}
            onChange={props.onChange}
          />
        </div>
      );
    case 'check':
      return (
        <ValidationEditor
          value={draft.validation}
          context={props.context}
          labels={props.validationLabels}
          referencePickerLabels={props.referencePickerLabels}
          disabled={props.disabled}
          // The builder's own preview already states the expression, so the embedded editor keeps
          // its controls and does not mount a second live region beside the builder's.
          showExpression={false}
          onChange={(validation) => props.onChange({ ...draft, validation })}
        />
      );
    case 'no-duplicate':
      return (
        <div className="axb-template-fields">
          <TableFieldSelect
            id={`${props.baseId}-unique-table`}
            label={props.labels.table}
            fields={props.context.fields}
            value={draft.tableFieldId}
            disabled={props.disabled}
            labels={props.labels}
            onChange={(tableFieldId) => {
              const table = props.context.fields.find((field) => field.fieldId === tableFieldId);
              props.onChange({
                ...draft,
                tableFieldId,
                columnFieldId: table?.columns?.[0]?.fieldId ?? '',
              });
            }}
          />
          <ColumnSelect
            id={`${props.baseId}-unique-column`}
            label={props.labels.column}
            emptyText={props.labels.noColumn}
            table={props.context.fields.find((field) => field.fieldId === draft.tableFieldId)}
            value={draft.columnFieldId}
            disabled={props.disabled}
            onChange={(columnFieldId) => props.onChange({ ...draft, columnFieldId })}
          />
        </div>
      );
    case 'block-submission':
      return (
        <div className="axb-template-fields">
          <ConditionEditor
            value={draft.condition}
            context={props.context}
            labels={props.conditionLabels}
            validationLabels={props.validationLabels}
            referencePickerLabels={props.referencePickerLabels}
            disabled={props.disabled}
            onChange={(condition) => props.onChange({ ...draft, condition })}
          />
          <label className="axb-check">
            <input
              type="checkbox"
              checked={draft.hard}
              disabled={props.disabled}
              onChange={(event) => props.onChange({ ...draft, hard: event.currentTarget.checked })}
            />
            <span>{props.labels.hard}</span>
          </label>
        </div>
      );
    case 'choose-from-table': {
      const table = props.context.tables?.find((candidate) => candidate.tableId === draft.tableId);
      const keyColumns = table?.columns?.filter((column) => column.role === 'key') ?? [];
      return (
        <div className="axb-template-fields">
          <FieldSelect
            id={`${props.baseId}-choose-target`}
            label={props.labels.field}
            emptyText={props.labels.noField}
            fields={props.context.fields.filter((field) => field.primitive !== 'array')}
            value={draft.fieldId}
            disabled={props.disabled}
            onChange={(fieldId) => props.onChange({ ...draft, fieldId })}
          />
          <label className="axb-field">
            <span className="axb-field__label">{props.labels.table}</span>
            <select
              className="axb-select"
              value={draft.tableId}
              disabled={props.disabled}
              onChange={(event) => {
                const next = props.context.tables?.find(
                  (candidate) => candidate.tableId === event.currentTarget.value,
                );
                props.onChange({
                  ...draft,
                  tableId: event.currentTarget.value,
                  keyFieldIds: defaultKeyFieldIds(next, props.context.fields),
                });
              }}
            >
              {(props.context.tables ?? [])
                .filter((candidate) => candidate.kind === 'decision_table')
                .map((candidate) => (
                  <option key={candidate.tableId} value={candidate.tableId}>
                    {candidate.label}
                  </option>
                ))}
            </select>
          </label>
          {keyColumns.map((column, index) => (
            <FieldSelect
              key={column.columnId}
              id={`${props.baseId}-key-${String(index)}`}
              label={`${props.labels.keyField}: ${column.label}`}
              emptyText={props.labels.noField}
              fields={props.context.fields.filter((field) => field.primitive === column.primitive)}
              value={draft.keyFieldIds[index] ?? ''}
              disabled={props.disabled}
              onChange={(fieldId) => {
                const keys = [...draft.keyFieldIds];
                keys[index] = fieldId;
                props.onChange({ ...draft, keyFieldIds: keys });
              }}
            />
          ))}
          <label className="axb-field">
            <span className="axb-field__label">{props.labels.outputColumn}</span>
            <select
              className="axb-select"
              value={draft.outputColumnId ?? ''}
              disabled={props.disabled}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (value.length === 0) {
                  const { outputColumnId: _output, ...rest } = draft;
                  props.onChange(rest);
                } else {
                  props.onChange({ ...draft, outputColumnId: value });
                }
              }}
            >
              <option value="">—</option>
              {(table?.columns ?? [])
                .filter((column) => column.role === 'output')
                .map((column) => (
                  <option key={column.columnId} value={column.columnId}>
                    {column.label}
                  </option>
                ))}
            </select>
          </label>
        </div>
      );
    }
  }
}

function FormulaField(props: {
  readonly draft: Extract<RuleTemplateDraft, { template: 'calculate-formula' }>;
  readonly context: RuleContext;
  readonly labels: RuleBuilderLabels;
  readonly explicitAddReferenceLabel: string | undefined;
  readonly referencePickerLabels: Partial<ReferencePickerLabels> | undefined;
  readonly disabled: boolean;
  readonly onChange: (draft: RuleTemplateDraft) => void;
}): ReactElement {
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const pickerLabels: Partial<ReferencePickerLabels> = {
    ...props.referencePickerLabels,
    label:
      props.explicitAddReferenceLabel ??
      props.referencePickerLabels?.label ??
      props.labels.addReference,
  };
  return (
    <div className="axb-formula">
      <label className="axb-field">
        <span className="axb-field__label">{props.labels.formula}</span>
        <textarea
          ref={textarea}
          className="axb-textarea axb-input--mono"
          rows={3}
          value={props.draft.source}
          disabled={props.disabled}
          onChange={(event) =>
            props.onChange({ ...props.draft, source: event.currentTarget.value })
          }
        />
      </label>
      <ReferencePicker
        fields={props.context.fields}
        disabled={props.disabled}
        labels={pickerLabels}
        onPick={(reference) => {
          const element = textarea.current;
          const source = props.draft.source;
          const start = element?.selectionStart ?? source.length;
          const end = element?.selectionEnd ?? start;
          const inserted = insertReferenceAtCaret(source, start, end, reference.fieldId);
          props.onChange({ ...props.draft, source: inserted.value });
          // React commits a discrete event's update before the microtask, so the textarea holds
          // the new source when the caret is placed after the inserted id.
          queueMicrotask(() => {
            const element = textarea.current;
            if (element === null) return;
            element.focus();
            element.setSelectionRange(inserted.caret, inserted.caret);
          });
        }}
      />
    </div>
  );
}

function needsMessage(draft: RuleTemplateDraft): boolean {
  return ruleTemplateNeedsMessage(draft.template);
}

function setRuleId(draft: RuleTemplateDraft, value: string): RuleTemplateDraft {
  if (value.length === 0) {
    const { ruleId: _ruleId, ...rest } = draft;
    return rest;
  }
  return { ...draft, ruleId: value };
}

function setMessageKey(draft: RuleTemplateDraft, value: string): RuleTemplateDraft {
  if (value.length === 0) {
    const { messageKey: _messageKey, ...rest } = draft;
    return rest;
  }
  return { ...draft, messageKey: value };
}

function displayExpression(build: RuleBuild): string | undefined {
  const rule = build.rule;
  if (rule === undefined) return build.source;
  if (rule.gate !== undefined) return rule.gate.items[0]?.expr;
  return rule.expr;
}

function firstFieldId(context: RuleContext): string {
  return context.fields.find((field) => field.primitive !== 'array')?.fieldId ?? '';
}

function targetFields(
  fields: readonly RuleField[],
  target: 'number' | 'integer' | 'boolean',
): readonly RuleField[] {
  return fields.filter((field) => {
    switch (target) {
      case 'number':
        return (
          field.primitive === 'integer' ||
          field.primitive === 'decimal' ||
          field.primitive === 'money'
        );
      case 'integer':
        return field.primitive === 'integer';
      case 'boolean':
        return field.primitive === 'boolean';
    }
  });
}

function FieldSelect(props: {
  readonly id: string;
  readonly label: string;
  readonly fields: readonly RuleField[];
  readonly value: string;
  readonly disabled: boolean;
  readonly emptyText: string;
  readonly onChange: (fieldId: string) => void;
}): ReactElement {
  const groups = new Map<string, RuleField[]>();
  for (const field of props.fields) {
    const key = `${field.pageLabel ?? ''}\u0000${field.sectionLabel ?? ''}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [field]);
    else group.push(field);
  }
  if (props.fields.length === 0) {
    return <p className="axb-hint">{props.emptyText}</p>;
  }
  return (
    <label className="axb-field" htmlFor={props.id}>
      <span className="axb-field__label">{props.label}</span>
      <select
        id={props.id}
        className="axb-select"
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {[...groups].map(([key, fields]) => {
          const [first] = fields;
          return (
            <optgroup key={key} label={first?.sectionLabel ?? first?.pageLabel ?? ''}>
              {fields.map((field) => (
                <option key={field.fieldId} value={field.fieldId}>
                  {field.label}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
    </label>
  );
}

function TableFieldSelect(props: {
  readonly id: string;
  readonly label: string;
  readonly fields: readonly RuleField[];
  readonly value: string;
  readonly disabled: boolean;
  readonly labels: RuleBuilderLabels;
  readonly onChange: (fieldId: string) => void;
}): ReactElement {
  const tables = props.fields.filter((field) => field.primitive === 'array');
  if (tables.length === 0) {
    return <p className="axb-hint">{props.labels.noTables}</p>;
  }
  return (
    <label className="axb-field" htmlFor={props.id}>
      <span className="axb-field__label">{props.label}</span>
      <select
        id={props.id}
        className="axb-select"
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {tables.map((field) => (
          <option key={field.fieldId} value={field.fieldId}>
            {field.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function ColumnSelect(props: {
  readonly id: string;
  readonly label: string;
  readonly table: RuleField | undefined;
  readonly value: string;
  readonly disabled: boolean;
  readonly emptyText: string;
  readonly onChange: (columnId: string) => void;
}): ReactElement {
  const columns = props.table?.columns ?? [];
  if (columns.length === 0) return <p className="axb-hint">{props.emptyText}</p>;
  return (
    <label className="axb-field" htmlFor={props.id}>
      <span className="axb-field__label">{props.label}</span>
      <select
        id={props.id}
        className="axb-select"
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {columns.map((column) => (
          <option key={column.fieldId} value={column.fieldId}>
            {column.label}
          </option>
        ))}
      </select>
    </label>
  );
}
