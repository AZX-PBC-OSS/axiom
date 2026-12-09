import { useId, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { mergeDefined } from '../merge-defined.js';
import type { DefinedPartial } from '../merge-defined.js';
import { ReferencePicker } from '../reference/ReferencePicker.js';
import type { ReferencePickerLabels } from '../reference/ReferencePicker.js';
import { insertReferenceAtCaret } from '../reference/token.js';
import { ConditionEditor } from './ConditionEditor.js';
import type { ConditionEditorLabels } from './ConditionEditor.js';
import { defaultConditionDraft } from './condition.js';
import { rowContext } from './expression.js';
import { HOST_MESSAGE_KEY } from './host-message.js';
import {
  DEFAULT_RULE_SENTENCE_LABELS,
  deriveRuleSentence,
  renderRuleSentence,
} from './sentence.js';
import type { RuleSentenceLabels } from './sentence.js';
import {
  RULE_TEMPLATES,
  defaultKeyFieldIds,
  defaultRuleTemplateDraft,
  ruleBuilderBuild,
  ruleTemplateMessageRequirement,
  templatesForContext,
} from './templates.js';
import type {
  EmittedRule,
  RuleBuild,
  RuleMessageRequirement,
  RuleProblem,
  RuleTemplateDefinition,
  RuleTemplateDraft,
  RuleTemplateId,
} from './templates.js';
import type { RuleContext, RuleField, RuleSeverity } from './types.js';
import { ValidationEditor } from './ValidationEditor.js';
import type { ValidationEditorLabels } from './ValidationEditor.js';

/** The overridable chrome the rule builder uses. */
export interface RuleBuilderLabels {
  readonly template: string;
  readonly ruleId: string;
  readonly ruleIdHelp: string;
  readonly ruleIdPlaceholder: string;
  readonly messageKey: string;
  readonly message: string;
  readonly messagePlaceholder: string;
  readonly messageHelp: string;
  readonly messageRequiredError: string;
  readonly messagePreview: string;
  readonly noMessageYet: string;
  readonly field: string;
  /** The numeric question a total is written into; distinct from a condition's question. */
  readonly totalField: string;
  readonly target: string;
  readonly targetField: string;
  readonly targetSection: string;
  readonly visibility: string;
  readonly show: string;
  readonly hide: string;
  readonly table: string;
  readonly column: string;
  readonly noOutputColumn: string;
  readonly condition: string;
  readonly formula: string;
  readonly addReference: string;
  readonly hard: string;
  readonly hardHelp: string;
  readonly preview: string;
  readonly sentence: string;
  readonly expression: string;
  readonly advanced: string;
  readonly commit: string;
  readonly ready: string;
  readonly notReady: string;
  readonly problemsLabel: string;
  readonly diagnosticsLabel: string;
  readonly noTables: string;
  readonly keyField: string;
  readonly outputColumn: string;
  readonly chooseTable: string;
  readonly noField: string;
  readonly noColumn: string;
  readonly severity?: string | undefined;
  readonly severityBlock?: string | undefined;
  readonly severityWarn?: string | undefined;
  readonly severityInfo?: string | undefined;
  readonly overrideField?: string | undefined;
  readonly noOverrideField?: string | undefined;
  readonly templateLabel: (template: RuleTemplateDefinition) => string;
  /** The sentence under the template select, describing what the chosen template does. */
  readonly templateDescription: (template: RuleTemplateDefinition) => string;
  /** Guidance under a condition tree, by the template whose draft carries it. */
  readonly conditionHelp: Readonly<Partial<Record<RuleTemplateId, string>>>;
  readonly problem: (problem: RuleProblem) => string;
}

/** The English chrome a host starts from and overrides key by key. */
export const DEFAULT_RULE_BUILDER_LABELS: RuleBuilderLabels = {
  template: 'What it does',
  ruleId: 'Check name (optional)',
  ruleIdHelp: 'A short name you can use to find this check again.',
  ruleIdPlaceholder: 'ambient_co_limit',
  messageKey: 'Message name',
  message: 'Message',
  messagePlaceholder: 'Enter the message people will see.',
  messageHelp: 'The words people will see when this check applies.',
  messageRequiredError: 'Enter the message people will see.',
  messagePreview: 'Message people will see',
  noMessageYet: 'No message yet',
  field: 'Question',
  totalField: 'Question to total',
  target: 'Applies to',
  targetField: 'One question',
  targetSection: 'A section',
  visibility: 'Action',
  show: 'Show',
  hide: 'Hide',
  table: 'Table',
  column: 'Column',
  noOutputColumn: 'No output column',
  condition: 'Condition',
  formula: 'Formula',
  addReference: 'Insert a question',
  hard: 'A hard blocker cannot be overridden',
  hardHelp: 'People cannot submit while this condition is false.',
  preview: 'What this check will say',
  sentence: 'This check says',
  expression: 'Condition',
  advanced: 'Advanced',
  commit: 'Add check',
  ready: 'Ready to add.',
  notReady: 'Not ready yet.',
  problemsLabel: 'Why this check is not ready',
  diagnosticsLabel: 'Problems with this condition',
  noTables: 'Add a table question to use this template.',
  keyField: 'Column that identifies a row',
  outputColumn: 'Output column (optional)',
  chooseTable: 'Choose a table',
  noField: 'There is no question to choose.',
  noColumn: 'This table has no columns.',
  severity: 'Severity',
  severityBlock: 'Block submission',
  severityWarn: 'Warn',
  severityInfo: 'Info',
  overrideField: 'Override question (optional)',
  noOverrideField: 'None (always calculated)',
  templateLabel: (template: RuleTemplateDefinition) => template.label,
  templateDescription: (template: RuleTemplateDefinition) => template.description,
  conditionHelp: {
    require: 'The question is required only while this condition is true.',
    'show-hide': 'The question is shown or hidden while this condition is true.',
    'calculate-count': 'Only rows that match this condition are counted.',
    'calculate-any': 'At least one row must match this condition.',
    'calculate-all': 'Every row must match this condition.',
    'block-submission':
      'Submission is allowed only when this condition is true. Submission is blocked while it is false.',
  },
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

/**
 * A host-owned message slot: the text and its setter together, or neither.
 *
 * A host that owns the message text supplies both; a host that lets the builder ask for a
 * catalogue key supplies neither. Half the pair cannot be honoured, so the union refuses it
 * at compile time instead of leaving a control that never updates.
 */
type HostMessageProps =
  | { readonly messageValue?: undefined; readonly onMessageChange?: undefined }
  | { readonly messageValue: string; readonly onMessageChange: (message: string) => void };

interface MessageTouchState {
  readonly template: RuleTemplateId;
  readonly touched: boolean;
}

interface RuleBuilderBaseProps {
  readonly value: RuleTemplateDraft;
  readonly context: RuleContext;
  readonly onChange: (draft: RuleTemplateDraft) => void;
  readonly onCommit?: ((rule: EmittedRule) => void) | undefined;
  readonly labels?: DefinedPartial<RuleBuilderLabels> | undefined;
  readonly validationLabels?: DefinedPartial<ValidationEditorLabels> | undefined;
  readonly conditionLabels?: DefinedPartial<ConditionEditorLabels> | undefined;
  readonly sentenceLabels?: DefinedPartial<RuleSentenceLabels> | undefined;
  readonly referencePickerLabels?: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  /**
   * A message key the host already holds, for hosts that predate the message slot.
   *
   * A defined value (including an empty string) suppresses the builder's own key field, and the
   * draft is built with that key. An empty string keeps a template that requires a message
   * incomplete, which is how such a host says "no message yet".
   */
  readonly messageKey?: string | undefined;
}

/** The rule builder's props: a draft in, a changed draft out, and a complete rule on commit. */
export type RuleBuilderProps = RuleBuilderBaseProps & HostMessageProps;

/**
 * Sentence templates that compile to rules.
 *
 * The draft is controlled and the expression is built as a tree and printed by the compiler's
 * printer on every change, so the source under the sentence is what will be stored. `onCommit`
 * receives the `EmittedRule` only when the draft is complete and the compiler accepts it; a draft
 * that is not ready still renders its sentence and the reason it is not ready.
 */
export function RuleBuilder(props: RuleBuilderProps): ReactElement {
  const labels: RuleBuilderLabels = mergeDefined(DEFAULT_RULE_BUILDER_LABELS, props.labels);
  const reactId = useId();
  const baseId = props.id ?? `axb-rule-builder-${reactId}`;
  const requirement = ruleTemplateMessageRequirement(props.value.template);
  const hostManaged = props.onMessageChange !== undefined;
  // The host's message is the draft's message, so readiness and the emitted rule agree with the
  // text the author wrote. The host's own draft object is never mutated.
  const draft = effectiveDraft(props, requirement);
  const build = ruleBuilderBuild(draft, props.context);
  const sentenceRule =
    build.rule === undefined ? undefined : { ...build.rule, ruleId: build.rule.ruleId ?? '' };
  const sentence =
    sentenceRule === undefined
      ? labels.notReady
      : renderRuleSentence(
          deriveRuleSentence(sentenceRule, props.context),
          mergeDefined(DEFAULT_RULE_SENTENCE_LABELS, props.sentenceLabels),
        );
  const expression = displayExpression(build);
  const templates = templatesForContext(props.context);
  const activeTemplate = RULE_TEMPLATES.find(
    (definition) => definition.id === props.value.template,
  );
  // Keep the touch record with the template it belongs to. A host-driven switch resets during
  // render, before a returning draft can paint its old error; an effect would repair it a frame late.
  const [messageTouch, setMessageTouch] = useState<MessageTouchState>({
    template: props.value.template,
    touched: false,
  });
  if (messageTouch.template !== props.value.template) {
    setMessageTouch({ template: props.value.template, touched: false });
  }
  const messageTouched = messageTouch.template === props.value.template && messageTouch.touched;
  // Nested editors own their blur records. A template switch or commit gets a fresh subtree so
  // none of those records crosses into the next draft.
  const [fieldsResetVersion, setFieldsResetVersion] = useState(0);
  const hostMessage = hostManaged ? props.messageValue : '';
  const hostMessageInvalid = hostManaged && requirement === 'required' && hostMessage.trim() === '';
  const keyMessage = props.value.messageKey ?? '';
  const standaloneKey =
    !hostManaged && props.messageKey === undefined && requirement === 'required';
  const keyMessageInvalid = standaloneKey && keyMessage.trim() === '';
  const messageRequired = requirement === 'required';
  const hostMessagePreview = hostMessage.trim() === '' ? labels.noMessageYet : hostMessage.trim();

  const markMessageTouched = (): void => {
    setMessageTouch({ template: props.value.template, touched: true });
  };
  const resetMessageTouched = (): void => {
    setMessageTouch({ template: props.value.template, touched: false });
  };

  return (
    <div className={['axb-rule-builder', props.className].filter(Boolean).join(' ')}>
      <div className="axb-validation__row">
        <div className="axb-field">
          <label className="axb-field__label" htmlFor={`${baseId}-template`}>
            {labels.template}
          </label>
          <select
            id={`${baseId}-template`}
            className="axb-select"
            value={props.value.template}
            disabled={props.disabled === true}
            aria-describedby={
              activeTemplate === undefined ? undefined : `${baseId}-template-description`
            }
            onChange={(event) => {
              const template = event.currentTarget.value;
              const known = templates.find((definition) => definition.id === template);
              if (known === undefined) return;
              resetMessageTouched();
              props.onChange(
                withIdentity(defaultRuleTemplateDraft(known.id, props.context), props.value),
              );
            }}
          >
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {labels.templateLabel(template)}
              </option>
            ))}
          </select>
          {activeTemplate === undefined ? null : (
            <p id={`${baseId}-template-description`} className="axb-hint">
              {labels.templateDescription(activeTemplate)}
            </p>
          )}
        </div>
        <div className="axb-field">
          <label className="axb-field__label" htmlFor={`${baseId}-rule-id`}>
            {labels.ruleId}
          </label>
          <input
            id={`${baseId}-rule-id`}
            className="axb-input axb-input--mono"
            type="text"
            value={props.value.ruleId ?? ''}
            placeholder={labels.ruleIdPlaceholder}
            disabled={props.disabled === true}
            aria-describedby={`${baseId}-rule-id-help`}
            onChange={(event) => {
              const value = event.currentTarget.value;
              props.onChange(setRuleId(props.value, value));
            }}
          />
          <p id={`${baseId}-rule-id-help`} className="axb-hint">
            {labels.ruleIdHelp}
          </p>
        </div>
      </div>
      <TemplateFields
        key={`${props.value.template}-${String(fieldsResetVersion)}`}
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
      {hostManaged && requirement !== 'none' ? (
        <div className={`axb-field${messageRequired ? ' axb-field--required' : ''}`}>
          <label className="axb-field__label" htmlFor={`${baseId}-message`}>
            {labels.message}
          </label>
          <input
            id={`${baseId}-message`}
            className="axb-input"
            type="text"
            value={props.messageValue}
            placeholder={labels.messagePlaceholder}
            disabled={props.disabled === true}
            aria-required={messageRequired ? true : undefined}
            aria-invalid={hostMessageInvalid && messageTouched ? true : undefined}
            aria-describedby={describedBy(
              `${baseId}-message-help`,
              hostMessageInvalid && messageTouched ? `${baseId}-message-error` : undefined,
            )}
            onBlur={markMessageTouched}
            onChange={(event) => {
              props.onMessageChange?.(event.currentTarget.value);
            }}
          />
          <p id={`${baseId}-message-help`} className="axb-hint">
            {labels.messageHelp}
          </p>
          {hostMessageInvalid && messageTouched ? (
            <p id={`${baseId}-message-error`} className="axb-field__error">
              {labels.messageRequiredError}
            </p>
          ) : null}
        </div>
      ) : null}
      {standaloneKey ? (
        <div className="axb-field axb-field--required">
          <label className="axb-field__label" htmlFor={`${baseId}-message-key`}>
            {labels.messageKey}
          </label>
          <input
            id={`${baseId}-message-key`}
            className="axb-input axb-input--mono"
            type="text"
            value={keyMessage}
            disabled={props.disabled === true}
            aria-required={true}
            aria-invalid={keyMessageInvalid && messageTouched ? true : undefined}
            aria-describedby={
              keyMessageInvalid && messageTouched ? `${baseId}-message-key-error` : undefined
            }
            onBlur={markMessageTouched}
            onChange={(event) => {
              const value = event.currentTarget.value;
              props.onChange(setMessageKey(props.value, value));
            }}
          />
          {keyMessageInvalid && messageTouched ? (
            <p id={`${baseId}-message-key-error`} className="axb-field__error">
              {labels.problem({ code: 'missing-message-key' })}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="axb-rule-preview">
        <p className="axb-rule-preview__label">{labels.sentence}</p>
        <p className="axb-rule-preview__sentence">{sentence}</p>
        {hostManaged && requirement !== 'none' ? (
          <>
            <p className="axb-rule-preview__label">{labels.messagePreview}</p>
            <p className="axb-rule-preview__message">{hostMessagePreview}</p>
          </>
        ) : null}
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
          <ul className="axb-problems" id={`${baseId}-problems`} aria-label={labels.problemsLabel}>
            {build.problems.map((problem, index) => (
              <li key={`${problem.code}-${String(index)}`} className="axb-problem">
                {labels.problem(problem)}
              </li>
            ))}
          </ul>
        )}
        {build.diagnostics.length === 0 ? null : (
          <ul className="axb-problems" aria-label={labels.diagnosticsLabel}>
            {build.diagnostics.map((diagnostic) => (
              <li key={`${diagnostic.code}-${String(diagnostic.offset)}`} className="axb-problem">
                <code>{diagnostic.code}</code> {diagnostic.detail}
              </li>
            ))}
          </ul>
        )}
      </div>
      {/*
        The live region holds the verdict, not the transcript: the sentence and the problem list
        above change on every keystroke, and a polite region around them would re-announce the
        whole preview per character. Readiness flips only when the draft becomes usable.
      */}
      <div className="axb-rule-builder__footer">
        <p className={build.ready ? 'axb-ready' : 'axb-hint'} role="status" aria-live="polite">
          {build.ready ? labels.ready : labels.notReady}
        </p>
        {props.onCommit === undefined ? null : (
          <button
            type="button"
            className="axb-button axb-button--primary"
            disabled={props.disabled === true || !build.ready || build.rule === undefined}
            aria-describedby={build.problems.length === 0 ? undefined : `${baseId}-problems`}
            onClick={() => {
              if (build.rule !== undefined) {
                resetMessageTouched();
                setFieldsResetVersion((current) => current + 1);
                props.onCommit?.(build.rule);
              }
            }}
          >
            {labels.commit}
          </button>
        )}
      </div>
    </div>
  );
}

/** The draft the builder reads, with the host's message applied as its key. */
function effectiveDraft(
  props: RuleBuilderProps,
  requirement: RuleMessageRequirement,
): RuleTemplateDraft {
  if (props.onMessageChange === undefined) {
    if (props.messageKey !== undefined) {
      // The legacy fixed prop follows the same visibility rule as a key typed into the standalone
      // editor: an optional-message template has no key field, so it emits no invisible slot.
      return withMessageKey(props.value, requirement === 'required' ? props.messageKey : undefined);
    }
    if (requirement === 'required' && props.value.messageKey?.trim() === '') {
      // The standalone field treats whitespace as no key, so readiness must reach the same
      // missing-key problem its blur verdict reports. The legacy prop above stays unchanged.
      return withMessageKey(props.value, undefined);
    }
    return props.value;
  }
  const written = props.messageValue.trim() !== '';
  return withMessageKey(
    props.value,
    written && requirement !== 'none' ? HOST_MESSAGE_KEY : undefined,
  );
}

/** A copy of the draft carrying `messageKey`, or one with the member genuinely absent. */
function withMessageKey(
  draft: RuleTemplateDraft,
  messageKey: string | undefined,
): RuleTemplateDraft {
  if (draft.messageKey === messageKey) return draft;
  if (messageKey === undefined) {
    const { messageKey: _previous, ...rest } = draft;
    return rest;
  }
  return { ...draft, messageKey };
}

/** A fresh draft of a new template that keeps the identity the author already typed. */
function withIdentity(next: RuleTemplateDraft, previous: RuleTemplateDraft): RuleTemplateDraft {
  const previousKey = previous.messageKey;
  return {
    ...next,
    ...(previous.ruleId === undefined ? {} : { ruleId: previous.ruleId }),
    // The key editor belongs to a message-requiring template. Carrying the key into a template
    // whose editor is not rendered would persist a slot no field names, so the switch drops it.
    ...(previousKey === undefined || ruleTemplateMessageRequirement(next.template) !== 'required'
      ? {}
      : { messageKey: previousKey }),
  };
}

function describedBy(...ids: readonly (string | undefined)[]): string | undefined {
  const present = ids.filter((id): id is string => id !== undefined);
  return present.length === 0 ? undefined : present.join(' ');
}

interface TemplateFieldsProps {
  readonly draft: RuleTemplateDraft;
  readonly context: RuleContext;
  readonly labels: RuleBuilderLabels;
  readonly explicitAddReferenceLabel: string | undefined;
  readonly validationLabels: DefinedPartial<ValidationEditorLabels> | undefined;
  readonly conditionLabels: DefinedPartial<ConditionEditorLabels> | undefined;
  readonly referencePickerLabels: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled: boolean;
  readonly baseId: string;
  readonly onChange: (draft: RuleTemplateDraft) => void;
}

function TemplateFields(props: TemplateFieldsProps): ReactElement {
  const draft = props.draft;
  const conditionDescription = props.labels.conditionHelp[draft.template];
  const targetableFields = props.context.fields.filter((field) => field.deprecated !== true);
  switch (draft.template) {
    case 'require':
      return (
        <div className="axb-template-fields">
          <FieldSelect
            id={`${props.baseId}-require-field`}
            label={props.labels.field}
            emptyText={props.labels.noField}
            fields={targetableFields.filter((field) => field.primitive !== 'array')}
            value={draft.fieldId}
            disabled={props.disabled}
            onChange={(fieldId) => props.onChange({ ...draft, fieldId })}
          />
          <div className="axb-check">
            <input
              id={`${props.baseId}-require-condition`}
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
            <label className="axb-check__label" htmlFor={`${props.baseId}-require-condition`}>
              {props.labels.condition}
            </label>
          </div>
          {draft.condition === undefined ? null : (
            <ConditionEditor
              value={draft.condition}
              context={props.context}
              labels={props.conditionLabels}
              validationLabels={props.validationLabels}
              referencePickerLabels={props.referencePickerLabels}
              description={conditionDescription}
              disabled={props.disabled}
              onChange={(condition) => props.onChange({ ...draft, condition })}
            />
          )}
        </div>
      );
    case 'show-hide':
      return (
        <div className="axb-template-fields">
          <div className="axb-field">
            <label className="axb-field__label" htmlFor={`${props.baseId}-show-target`}>
              {props.labels.target}
            </label>
            <select
              id={`${props.baseId}-show-target`}
              className="axb-select"
              value={draft.target.kind}
              disabled={props.disabled}
              onChange={(event) => {
                const kind = event.currentTarget.value;
                if (kind === 'section') {
                  const section =
                    props.context.sections?.find((candidate) => candidate.fieldIds.length > 0) ??
                    props.context.sections?.[0];
                  props.onChange({
                    ...draft,
                    target: { kind: 'section', sectionId: section?.sectionId ?? '' },
                  });
                } else {
                  props.onChange({
                    ...draft,
                    target: { kind: 'field', fieldId: firstFieldId(targetableFields) },
                  });
                }
              }}
            >
              <option value="field">{props.labels.targetField}</option>
              <option value="section">{props.labels.targetSection}</option>
            </select>
          </div>
          {draft.target.kind === 'field' ? (
            <FieldSelect
              id={`${props.baseId}-show-field`}
              label={props.labels.field}
              emptyText={props.labels.noField}
              fields={targetableFields}
              value={draft.target.fieldId}
              disabled={props.disabled}
              onChange={(fieldId) =>
                props.onChange({ ...draft, target: { kind: 'field', fieldId } })
              }
            />
          ) : (
            <SectionSelect
              id={`${props.baseId}-show-section`}
              label={props.labels.targetSection}
              sections={props.context.sections ?? []}
              value={draft.target.sectionId}
              disabled={props.disabled}
              onChange={(sectionId) =>
                props.onChange({ ...draft, target: { kind: 'section', sectionId } })
              }
            />
          )}
          <div className="axb-field">
            <label className="axb-field__label" htmlFor={`${props.baseId}-show-action`}>
              {props.labels.visibility}
            </label>
            <select
              id={`${props.baseId}-show-action`}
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
          </div>
          <ConditionEditor
            value={draft.condition}
            context={props.context}
            labels={props.conditionLabels}
            validationLabels={props.validationLabels}
            referencePickerLabels={props.referencePickerLabels}
            description={conditionDescription}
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
            fields={targetFields(targetableFields, 'number')}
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
              targetableFields,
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
            description={conditionDescription}
            disabled={props.disabled}
            onChange={(condition) => props.onChange({ ...draft, condition })}
          />
        </div>
      );
    }
    case 'calculate-formula': {
      const overrideCandidates = targetableFields.filter(
        (field) => field.primitive !== 'array' && field.fieldId !== draft.fieldId,
      );
      const overrideValue = draft.overrideFieldId ?? '';
      const overrideStale =
        overrideValue !== '' &&
        !overrideCandidates.some((field) => field.fieldId === overrideValue);
      return (
        <div className="axb-template-fields">
          <FieldSelect
            id={`${props.baseId}-formula-target`}
            label={props.labels.field}
            emptyText={props.labels.noField}
            fields={targetableFields.filter((field) => field.primitive !== 'array')}
            value={draft.fieldId}
            disabled={props.disabled}
            onChange={(fieldId) => {
              if (draft.overrideFieldId === fieldId) {
                const { overrideFieldId: _cleared, ...rest } = draft;
                props.onChange({ ...rest, fieldId });
              } else {
                props.onChange({ ...draft, fieldId });
              }
            }}
          />
          <div className="axb-field">
            <label className="axb-field__label" htmlFor={`${props.baseId}-formula-override`}>
              {props.labels.overrideField ??
                DEFAULT_RULE_BUILDER_LABELS.overrideField ??
                'Override question (optional)'}
            </label>
            <select
              id={`${props.baseId}-formula-override`}
              className="axb-select"
              value={overrideValue}
              disabled={props.disabled}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (value.length === 0) {
                  const { overrideFieldId: _cleared, ...rest } = draft;
                  props.onChange(rest);
                } else {
                  props.onChange({ ...draft, overrideFieldId: value });
                }
              }}
            >
              {overrideStale ? (
                <option value={overrideValue} disabled>
                  {'\u2014'}
                </option>
              ) : null}
              <option value="">
                {props.labels.noOverrideField ??
                  DEFAULT_RULE_BUILDER_LABELS.noOverrideField ??
                  'None (always calculated)'}
              </option>
              {overrideCandidates.map((field) => (
                <option key={field.fieldId} value={field.fieldId}>
                  {field.label}
                </option>
              ))}
            </select>
          </div>
          <FormulaField
            id={`${props.baseId}-formula`}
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
    }
    case 'check':
      return (
        <div className="axb-template-fields">
          <ValidationEditor
            value={draft.validation}
            context={{ ...props.context, fields: targetableFields }}
            labels={props.validationLabels}
            referencePickerLabels={props.referencePickerLabels}
            disabled={props.disabled}
            // The builder's own preview already states the expression, so the embedded editor keeps
            // its controls and does not mount a second live region beside the builder's.
            showExpression={false}
            onChange={(validation) => props.onChange({ ...draft, validation })}
          />
          <SeveritySelect
            id={`${props.baseId}-check-severity`}
            value={draft.severity ?? 'block'}
            disabled={props.disabled}
            labels={props.labels}
            onChange={(severity) => props.onChange({ ...draft, severity })}
          />
        </div>
      );
    case 'no-duplicate':
      return (
        <div className="axb-template-fields">
          <TableFieldSelect
            id={`${props.baseId}-unique-table`}
            label={props.labels.table}
            fields={targetableFields}
            value={draft.tableFieldId}
            disabled={props.disabled}
            labels={props.labels}
            onChange={(tableFieldId) => {
              const table = targetableFields.find((field) => field.fieldId === tableFieldId);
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
          <SeveritySelect
            id={`${props.baseId}-unique-severity`}
            value={draft.severity ?? 'block'}
            disabled={props.disabled}
            labels={props.labels}
            onChange={(severity) => props.onChange({ ...draft, severity })}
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
            description={conditionDescription}
            disabled={props.disabled}
            onChange={(condition) => props.onChange({ ...draft, condition })}
          />
          <div className="axb-check">
            <input
              id={`${props.baseId}-hard`}
              type="checkbox"
              checked={draft.hard}
              disabled={props.disabled}
              aria-describedby={`${props.baseId}-hard-help`}
              onChange={(event) => props.onChange({ ...draft, hard: event.currentTarget.checked })}
            />
            <label className="axb-check__label" htmlFor={`${props.baseId}-hard`}>
              {props.labels.hard}
            </label>
            <p id={`${props.baseId}-hard-help`} className="axb-hint">
              {props.labels.hardHelp}
            </p>
          </div>
        </div>
      );
    case 'choose-from-table': {
      const table = props.context.tables?.find((candidate) => candidate.tableId === draft.tableId);
      const keyColumns = table?.columns?.filter((column) => column.role === 'key') ?? [];
      const outputColumns = (table?.columns ?? []).filter((column) => column.role === 'output');
      const outputValue = draft.outputColumnId ?? '';
      const outputStale =
        outputValue !== '' && !outputColumns.some((column) => column.columnId === outputValue);
      return (
        <div className="axb-template-fields">
          <FieldSelect
            id={`${props.baseId}-choose-target`}
            label={props.labels.field}
            emptyText={props.labels.noField}
            fields={targetableFields.filter((field) => field.primitive !== 'array')}
            value={draft.fieldId}
            disabled={props.disabled}
            onChange={(fieldId) => props.onChange({ ...draft, fieldId })}
          />
          <DecisionTableSelect
            id={`${props.baseId}-choose-table`}
            label={props.labels.table}
            tables={props.context.tables ?? []}
            value={draft.tableId}
            disabled={props.disabled}
            onChange={(tableId) => {
              const next = props.context.tables?.find((candidate) => candidate.tableId === tableId);
              props.onChange({
                ...draft,
                tableId,
                keyFieldIds: defaultKeyFieldIds(next, props.context.fields),
              });
            }}
          />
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
          <div className="axb-field">
            <label className="axb-field__label" htmlFor={`${props.baseId}-choose-output`}>
              {props.labels.outputColumn}
            </label>
            <select
              id={`${props.baseId}-choose-output`}
              className="axb-select"
              value={outputValue}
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
              {outputStale ? (
                <option value={outputValue} disabled>
                  {'\u2014'}
                </option>
              ) : null}
              <option value="">{props.labels.noOutputColumn}</option>
              {outputColumns.map((column) => (
                <option key={column.columnId} value={column.columnId}>
                  {column.label}
                </option>
              ))}
            </select>
          </div>
          <SeveritySelect
            id={`${props.baseId}-choose-severity`}
            value={draft.severity ?? 'block'}
            disabled={props.disabled}
            labels={props.labels}
            onChange={(severity) => props.onChange({ ...draft, severity })}
          />
        </div>
      );
    }
  }
}

function SeveritySelect(props: {
  readonly id: string;
  readonly value: RuleSeverity;
  readonly disabled: boolean;
  readonly labels: RuleBuilderLabels;
  readonly onChange: (severity: RuleSeverity) => void;
}): ReactElement {
  return (
    <div className="axb-field">
      <label className="axb-field__label" htmlFor={props.id}>
        {props.labels.severity ?? DEFAULT_RULE_BUILDER_LABELS.severity ?? 'Severity'}
      </label>
      <select
        id={props.id}
        className="axb-select"
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => {
          const severity = event.currentTarget.value;
          if (severity === 'block' || severity === 'warn' || severity === 'info') {
            props.onChange(severity);
          }
        }}
      >
        <option value="block">
          {props.labels.severityBlock ??
            DEFAULT_RULE_BUILDER_LABELS.severityBlock ??
            'Block submission'}
        </option>
        <option value="warn">
          {props.labels.severityWarn ?? DEFAULT_RULE_BUILDER_LABELS.severityWarn ?? 'Warn'}
        </option>
        <option value="info">
          {props.labels.severityInfo ?? DEFAULT_RULE_BUILDER_LABELS.severityInfo ?? 'Info'}
        </option>
      </select>
    </div>
  );
}

function FormulaField(props: {
  readonly id: string;
  readonly draft: Extract<RuleTemplateDraft, { template: 'calculate-formula' }>;
  readonly context: RuleContext;
  readonly labels: RuleBuilderLabels;
  readonly explicitAddReferenceLabel: string | undefined;
  readonly referencePickerLabels: DefinedPartial<ReferencePickerLabels> | undefined;
  readonly disabled: boolean;
  readonly onChange: (draft: RuleTemplateDraft) => void;
}): ReactElement {
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const pickerLabels: DefinedPartial<ReferencePickerLabels> = {
    ...props.referencePickerLabels,
    label:
      props.explicitAddReferenceLabel ??
      props.referencePickerLabels?.label ??
      props.labels.addReference,
  };
  return (
    <div className="axb-formula">
      <div className="axb-field">
        <label className="axb-field__label" htmlFor={props.id}>
          {props.labels.formula}
        </label>
        <textarea
          id={props.id}
          ref={textarea}
          className="axb-textarea axb-input--mono"
          rows={3}
          value={props.draft.source}
          disabled={props.disabled}
          onChange={(event) =>
            props.onChange({ ...props.draft, source: event.currentTarget.value })
          }
        />
      </div>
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

function firstFieldId(fields: readonly RuleField[]): string {
  return fields.find((field) => field.primitive !== 'array')?.fieldId ?? '';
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
  const hasMatch = props.fields.some((field) => field.fieldId === props.value);
  return (
    <div className="axb-field">
      <label className="axb-field__label" htmlFor={props.id}>
        {props.label}
      </label>
      <select
        id={props.id}
        className="axb-select"
        value={hasMatch ? props.value : ''}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {hasMatch ? null : (
          <option value="" disabled>
            {'\u2014'}
          </option>
        )}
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
    </div>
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
  const hasMatch = tables.some((field) => field.fieldId === props.value);
  return (
    <div className="axb-field">
      <label className="axb-field__label" htmlFor={props.id}>
        {props.label}
      </label>
      <select
        id={props.id}
        className="axb-select"
        value={hasMatch ? props.value : ''}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {hasMatch ? null : (
          <option value="" disabled>
            {'\u2014'}
          </option>
        )}
        {tables.map((field) => (
          <option key={field.fieldId} value={field.fieldId}>
            {field.label}
          </option>
        ))}
      </select>
    </div>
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
  const hasMatch = columns.some((column) => column.fieldId === props.value);
  return (
    <div className="axb-field">
      <label className="axb-field__label" htmlFor={props.id}>
        {props.label}
      </label>
      <select
        id={props.id}
        className="axb-select"
        value={hasMatch ? props.value : ''}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {hasMatch ? null : (
          <option value="" disabled>
            {'\u2014'}
          </option>
        )}
        {columns.map((column) => (
          <option key={column.fieldId} value={column.fieldId}>
            {column.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function SectionSelect(props: {
  readonly id: string;
  readonly label: string;
  readonly sections: readonly NonNullable<RuleContext['sections']>[number][];
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (sectionId: string) => void;
}): ReactElement {
  const hasMatch = props.sections.some((section) => section.sectionId === props.value);
  return (
    <div className="axb-field">
      <label className="axb-field__label" htmlFor={props.id}>
        {props.label}
      </label>
      <select
        id={props.id}
        className="axb-select"
        value={hasMatch ? props.value : ''}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {hasMatch ? null : (
          <option value="" disabled>
            {'\u2014'}
          </option>
        )}
        {props.sections.map((section) => (
          <option key={section.sectionId} value={section.sectionId}>
            {section.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function DecisionTableSelect(props: {
  readonly id: string;
  readonly label: string;
  readonly tables: readonly NonNullable<RuleContext['tables']>[number][];
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (tableId: string) => void;
}): ReactElement {
  const decisionTables = props.tables.filter((candidate) => candidate.kind === 'decision_table');
  const hasMatch = decisionTables.some((candidate) => candidate.tableId === props.value);
  return (
    <div className="axb-field">
      <label className="axb-field__label" htmlFor={props.id}>
        {props.label}
      </label>
      <select
        id={props.id}
        className="axb-select"
        value={hasMatch ? props.value : ''}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {hasMatch ? null : (
          <option value="" disabled>
            {'\u2014'}
          </option>
        )}
        {decisionTables.map((candidate) => (
          <option key={candidate.tableId} value={candidate.tableId}>
            {candidate.label}
          </option>
        ))}
      </select>
    </div>
  );
}
