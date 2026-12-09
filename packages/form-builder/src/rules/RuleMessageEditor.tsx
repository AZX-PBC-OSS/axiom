import { useId } from 'react';
import type { ReactElement } from 'react';
import { mergeDefined } from '../merge-defined.js';
import type { DefinedPartial } from '../merge-defined.js';
import {
  copyMessageFromDefault,
  messageRows,
  setMessageText,
  translateMessage,
} from './messages.js';
import type { MessageCatalogue } from './messages.js';

/** The overridable chrome a rule message editor uses. */
export interface RuleMessageLabels {
  readonly title: string;
  readonly messageKey: string;
  readonly keyPlaceholder: string;
  readonly keyReadOnly: string;
  readonly keyEmpty: string;
  readonly locale: string;
  readonly text: string;
  readonly missing: string;
  readonly defaultTag: string;
  readonly copyFromDefault: string;
  readonly copyAllMissing: string;
  readonly noDefault: string;
  readonly keyRequired: string;
}

/** The English chrome a host starts from and overrides key by key. */
export const DEFAULT_RULE_MESSAGE_LABELS: RuleMessageLabels = {
  title: 'Message',
  messageKey: 'Message name',
  keyPlaceholder: 'message.name',
  keyReadOnly: 'This message already has a name.',
  keyEmpty: 'No message name yet',
  locale: 'Language',
  text: 'Text',
  missing: 'Missing',
  defaultTag: 'Main language',
  copyFromDefault: 'Copy from the main language',
  copyAllMissing: 'Copy the main text into the languages with no text',
  noDefault: 'The main language has no text for this message.',
  keyRequired: 'Name this message before you edit a language.',
};

/** The rule message editor's props: a catalogue in, the next catalogue out. */
export interface RuleMessageEditorProps {
  readonly messageKey: string;
  readonly catalogue: MessageCatalogue;
  readonly onChange: (catalogue: MessageCatalogue) => void;
  readonly onMessageKeyChange?: ((messageKey: string) => void) | undefined;
  readonly labels?: DefinedPartial<RuleMessageLabels> | undefined;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
}

/**
 * A rule's message key and its text in every declared locale, side by side.
 *
 * Missing locales are flagged rather than filled with an invisible fallback: `translateMessage`
 * states the source of text a renderer would show, and this editor shows what is actually stored.
 * "Copy from the main language" fills only the languages that have no text, so an existing
 * translation is never overwritten.
 */
export function RuleMessageEditor(props: RuleMessageEditorProps): ReactElement {
  const labels: RuleMessageLabels = mergeDefined(DEFAULT_RULE_MESSAGE_LABELS, props.labels);
  const reactId = useId();
  const baseId = props.id ?? `axb-message-${reactId}`;
  const rows = messageRows(props.catalogue, props.messageKey);
  const defaultText = translateMessage(
    props.catalogue,
    props.messageKey,
    props.catalogue.defaultLocale,
  ).text;
  const missingCount = rows.filter((row) => row.missing).length;

  return (
    <div className={['axb-messages', props.className].filter(Boolean).join(' ')}>
      <div className="axb-messages__head">
        <h3 className="axb-messages__title">{labels.title}</h3>
        <div className="axb-field">
          {props.onMessageKeyChange === undefined ? (
            <>
              <span id={`${baseId}-key-label`} className="axb-field__label">
                {labels.messageKey}
              </span>
              <code
                id={`${baseId}-key`}
                className="axb-messages__key"
                title={props.messageKey.length === 0 ? undefined : labels.keyReadOnly}
                aria-labelledby={`${baseId}-key-label`}
              >
                {props.messageKey.length === 0 ? labels.keyEmpty : props.messageKey}
              </code>
            </>
          ) : (
            <>
              <label className="axb-field__label" htmlFor={`${baseId}-key`}>
                {labels.messageKey}
              </label>
              <input
                id={`${baseId}-key`}
                className="axb-input axb-input--mono"
                type="text"
                value={props.messageKey}
                disabled={props.disabled === true}
                placeholder={labels.keyPlaceholder}
                onChange={(event) => props.onMessageKeyChange?.(event.currentTarget.value)}
              />
            </>
          )}
        </div>
      </div>
      {props.messageKey.length === 0 ? (
        <p className="axb-hint">{labels.keyRequired}</p>
      ) : (
        <>
          <div className="axb-messages__toolbar">
            <button
              type="button"
              className="axb-button"
              disabled={props.disabled === true || defaultText === undefined || missingCount === 0}
              onClick={() =>
                props.onChange(copyMessageFromDefault(props.catalogue, props.messageKey))
              }
            >
              {labels.copyAllMissing}
            </button>
            {defaultText === undefined ? (
              <span className="axb-hint">{labels.noDefault}</span>
            ) : null}
          </div>
          <table className="axb-messages__table">
            <thead>
              <tr>
                <th scope="col">{labels.locale}</th>
                <th scope="col">{labels.text}</th>
                <th scope="col">
                  <span className="axb-visually-hidden">{labels.copyFromDefault}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.locale}
                  className={row.missing ? 'axb-messages__row--missing' : undefined}
                >
                  <th scope="row" className="axb-messages__locale">
                    <span>{row.locale}</span>
                    {row.isDefault ? (
                      <span className="axb-messages__default">{labels.defaultTag}</span>
                    ) : null}
                    {row.missing ? (
                      <span className="axb-messages__missing">{labels.missing}</span>
                    ) : null}
                  </th>
                  <td>
                    <label className="axb-visually-hidden" htmlFor={`${baseId}-${row.locale}`}>
                      {`${labels.text} (${row.locale})`}
                    </label>
                    <textarea
                      id={`${baseId}-${row.locale}`}
                      className="axb-textarea"
                      rows={2}
                      value={row.text ?? ''}
                      disabled={props.disabled === true}
                      onChange={(event) =>
                        props.onChange(
                          setMessageText(
                            props.catalogue,
                            props.messageKey,
                            row.locale,
                            event.currentTarget.value,
                          ),
                        )
                      }
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="axb-button axb-button--quiet"
                      disabled={
                        props.disabled === true ||
                        row.isDefault ||
                        defaultText === undefined ||
                        row.text === defaultText
                      }
                      onClick={() =>
                        props.onChange(
                          copyMessageFromDefault(props.catalogue, props.messageKey, row.locale),
                        )
                      }
                    >
                      {labels.copyFromDefault}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
