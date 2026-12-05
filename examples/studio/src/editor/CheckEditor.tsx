import type { AuthoringRule } from '@azx-pbc/axiom-builder';
import { parseExpr } from '@azx-pbc/axiom-compiler';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { useStudioCopy } from '../copy.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { Input } from '../ui/Input.js';
import { Textarea } from '../ui/Textarea.js';

/**
 * One declared check, edited in place.
 *
 * A check's identity, its evidence and every place the document names it survive a correction
 * only if the author edits the declaration instead of deleting and recreating it. The two things
 * an author changes without touching the rest are the sentence readers see and the Expr v1 source
 * the check stores; the compiler's own parser judges the source here, so a mistyped condition is
 * refused in the panel rather than discovered as a build failure somewhere else.
 *
 * The component is mounted per check (the caller keys it by rule id), so its text starts from the
 * declaration it edits and a switch to another check cannot carry the previous one's words over.
 */
export interface CheckEditorProps {
  readonly rule: AuthoringRule;
  /** The sentence the check carries in the page's language, or `''` when it has none yet. */
  readonly message: string;
  readonly onSave: (edit: { readonly source: string; readonly message: string }) => void;
  readonly onCancel: () => void;
}

export function CheckEditor(props: CheckEditorProps): ReactElement {
  const copy = useStudioCopy();
  const [message, setMessage] = useState(props.message);
  const [source, setSource] = useState(props.rule.expr);
  const [sourceInvalid, setSourceInvalid] = useState(false);
  // A sentence people will see is never emptied, but a check whose text is missing in this
  // language is a translation gap the author may still edit the condition of.
  const emptyMessage =
    props.rule.messageKey !== undefined && message.trim() === '' && props.message !== '';
  const save = (): void => {
    const next = source.trim();
    if (!parseExpr(next).ok) {
      setSourceInvalid(true);
      return;
    }
    setSourceInvalid(false);
    props.onSave({ source: next, message: message.trim() });
  };
  return (
    <div className="ax-inline-panel" data-edit-rule="">
      <h4>{copy.rules.editHeading}</h4>
      {props.rule.messageKey === undefined ? (
        <p>{copy.rules.editNoMessage}</p>
      ) : (
        <Field
          id="edit-rule-message"
          label={copy.rules.editMessage}
          error={emptyMessage ? copy.rules.editMessageRequired : undefined}
        >
          {(control) => (
            <Input
              {...control}
              autoFocus
              value={message}
              onChange={(event) => setMessage(event.currentTarget.value)}
            />
          )}
        </Field>
      )}
      <Field
        id="edit-rule-condition"
        label={copy.rules.editCondition}
        help={copy.rules.editConditionHelp}
        error={sourceInvalid ? copy.rules.editConditionInvalid : undefined}
      >
        {(control) => (
          <Textarea
            {...control}
            rows={3}
            className="ui-input--mono"
            autoFocus={props.rule.messageKey === undefined}
            value={source}
            onChange={(event) => {
              setSource(event.currentTarget.value);
              if (sourceInvalid) setSourceInvalid(false);
            }}
          />
        )}
      </Field>
      <div className="ax-actions">
        <Button variant="primary" onClick={save} disabled={emptyMessage}>
          {copy.rules.save}
        </Button>
        <Button variant="ghost" onClick={props.onCancel}>
          {copy.rules.cancel}
        </Button>
      </div>
    </div>
  );
}
