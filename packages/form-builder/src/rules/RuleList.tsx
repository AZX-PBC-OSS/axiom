import type { ReactElement } from 'react';
import { mergeDefined } from '../merge-defined.js';
import type { DefinedPartial } from '../merge-defined.js';
import { parseSource, sourceOf } from './expression.js';
import {
  DEFAULT_RULE_SENTENCE_LABELS,
  deriveRuleSentence,
  renderRuleSentence,
} from './sentence.js';
import type { RuleSentenceLabels } from './sentence.js';
import type { ReadableRule, RuleContext, RuleSeverity, RuleStatus } from './types.js';

/** The overridable chrome a rule list uses. */
export interface RuleListLabels {
  readonly empty: string;
  readonly expression: string;
  readonly advanced: string;
  readonly message: string;
  readonly edit: (ruleText: string) => string;
  readonly remove: (ruleText: string) => string;
  readonly editText: string;
  readonly removeText: string;
  readonly status: Readonly<Record<RuleStatus, string>>;
  readonly kind: Readonly<Record<ReadableRule['kind'], string>>;
  readonly severity?: Readonly<Record<RuleSeverity, string>> | undefined;
}

/** The English chrome a host starts from and overrides key by key. */
export const DEFAULT_RULE_LIST_LABELS: RuleListLabels = {
  empty: 'No checks yet.',
  expression: 'Condition',
  advanced: 'Advanced',
  message: 'Message',
  edit: (ruleText) => `Edit ${ruleText}`,
  remove: (ruleText) => `Remove ${ruleText}`,
  editText: 'Edit',
  removeText: 'Remove',
  status: {
    pass: 'Passes',
    fail: 'Fails',
    'not-answered': 'Not answered',
  },
  kind: {
    validate: 'Check',
    visible: 'Show or hide',
    required: 'Required',
    enabled: 'Enable or disable',
    compute: 'Calculate',
    defaultCompute: 'Default',
    gate: 'Submit blocker',
    screen: 'Warning screen',
  },
  severity: {
    block: 'Block',
    warn: 'Warning',
    info: 'Info',
  },
};

/** The rule list's props: rules and their latest statuses in, edit/remove commands out. */
export interface RuleListProps {
  readonly rules: readonly ReadableRule[];
  readonly context: RuleContext;
  readonly statuses?: Readonly<Record<string, RuleStatus>> | undefined;
  /**
   * The host's resolved copy, by message key, in the language the list is showing.
   *
   * The document stores keys, not text, so a list that read the document would print
   * `rule.r_quantity` at an author. The host already resolves every key for the panels it renders;
   * this is the same map, and a key the caller omits keeps the key in the developer disclosure.
   */
  readonly messages?: Readonly<Record<string, string>> | undefined;
  readonly onEdit?: ((ruleId: string) => void) | undefined;
  readonly onRemove?: ((ruleId: string) => void) | undefined;
  readonly labels?: DefinedPartial<RuleListLabels> | undefined;
  readonly sentenceLabels?: DefinedPartial<RuleSentenceLabels> | undefined;
  readonly className?: string | undefined;
}

/**
 * Every declared rule as one English sentence, its own expression, and its latest status.
 *
 * The sentence is derived from the rule's shape: a comparison, a uniqueness test, a compute over a
 * comprehension, a gate item. A shape the reader does not recognise is labelled with the
 * catalogue's `advanced` member and shown as the source it already is: a rule list never guesses a
 * meaning for an expression it cannot read.
 */
export function RuleList(props: RuleListProps): ReactElement {
  const labels: RuleListLabels = mergeDefined(DEFAULT_RULE_LIST_LABELS, props.labels);
  const severityLabels = labels.severity ?? DEFAULT_RULE_LIST_LABELS.severity;
  const sentenceLabels: RuleSentenceLabels = mergeDefined(
    DEFAULT_RULE_SENTENCE_LABELS,
    props.sentenceLabels,
  );
  if (props.rules.length === 0) {
    return <p className={props.className}>{labels.empty}</p>;
  }
  return (
    <ul className={['axb-rule-list', props.className].filter(Boolean).join(' ')}>
      {props.rules.map((rule) => {
        const status = props.statuses?.[rule.ruleId] ?? 'not-answered';
        const sentence = deriveRuleSentence(rule, props.context);
        const text = renderRuleSentence(sentence, sentenceLabels);
        const expression = canonicalExpression(rule.expr);
        return (
          <li key={rule.ruleId} className="axb-rule-list__item" data-rule={rule.ruleId}>
            <div className="axb-rule-list__head">
              <p className="axb-rule-list__sentence">{text}</p>
              <div className="axb-rule-list__badges">
                <span className={`axb-badge axb-badge--${status}`} data-rule-status={status}>
                  {labels.status[status]}
                </span>
                {rule.severity === undefined || severityLabels === undefined ? null : (
                  <span
                    className={`axb-badge axb-badge--severity-${rule.severity}`}
                    data-rule-severity={rule.severity}
                  >
                    {severityLabels[rule.severity]}
                  </span>
                )}
              </div>
            </div>
            {rule.messageKey === undefined ||
            (props.messages?.[rule.messageKey] ?? '') === '' ? null : (
              <p className="axb-rule-list__message-text" data-rule-message="">
                {props.messages?.[rule.messageKey]}
              </p>
            )}
            <details className="axb-advanced">
              <summary>{labels.advanced}</summary>
              <p className="axb-rule-list__meta">
                <code>{rule.ruleId}</code>
                <span className="axb-rule-list__kind">{labels.kind[rule.kind]}</span>
                {rule.messageKey === undefined ? null : (
                  <span className="axb-rule-list__message">
                    {labels.message} <code>{rule.messageKey}</code>
                  </span>
                )}
              </p>
              <p className="axb-rule-list__expression">
                <span className="axb-rule-list__label">{labels.expression}</span>{' '}
                <code>{expression}</code>
              </p>
            </details>
            {props.onEdit === undefined && props.onRemove === undefined ? null : (
              <div className="axb-rule-list__actions">
                {props.onEdit === undefined ? null : (
                  <button
                    type="button"
                    className="axb-button axb-button--quiet"
                    aria-label={labels.edit(text)}
                    onClick={() => props.onEdit?.(rule.ruleId)}
                  >
                    {labels.editText}
                  </button>
                )}
                {props.onRemove === undefined ? null : (
                  <button
                    type="button"
                    className="axb-button axb-button--quiet axb-button--danger"
                    aria-label={labels.remove(text)}
                    onClick={() => props.onRemove?.(rule.ruleId)}
                  >
                    {labels.removeText}
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The canonical source of a stored rule expression, or the stored text when it does not parse. */
function canonicalExpression(source: string): string {
  const parsed = parseSource(source);
  if (!parsed.ok) return source;
  return sourceOf(parsed.node) ?? source;
}
