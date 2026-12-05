import { AlertCircle } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { useId } from 'react';
import { Icon } from './Icon.js';
import { cx } from './shared.js';

/**
 * The props a Field hands its control. They are required exactly when the control needs them:
 * the id is always there, `aria-invalid` is a boolean either way, and `aria-describedby` is
 * `undefined` rather than an empty string when nothing describes the field.
 *
 * `aria-labelledby` names the label element itself, because `htmlFor` only associates a label
 * with a labelable element. A contenteditable editor is not one, so it takes this instead of
 * losing its name.
 */
export interface FieldControl {
  readonly id: string;
  readonly required: boolean;
  readonly 'aria-labelledby': string;
  readonly 'aria-describedby': string | undefined;
  readonly 'aria-invalid': boolean;
}

export interface FieldProps {
  readonly label: string;
  /**
   * A fixed id for the control, for a field a host or a test reaches by id.
   *
   * The label and the descriptions follow this id, so a control that keeps the id it has always
   * had keeps its accessible name as well.
   */
  readonly id?: string | undefined;
  readonly help?: string | undefined;
  readonly error?: string | undefined;
  readonly required?: boolean;
  readonly className?: string | undefined;
  readonly children: (control: FieldControl) => ReactNode;
}

/**
 * Label, help, error and both ARIA relationships are generated once here. The render function is
 * the seam that makes wiring impossible to forget: the control cannot be rendered without the ids
 * the label and descriptions point at.
 */

export function Field({
  label,
  id: fixedId,
  help,
  error,
  required = false,
  className,
  children,
}: FieldProps): ReactElement {
  const generatedId = useId();
  const id = fixedId ?? generatedId;
  const labelId = `${id}-label`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [
    help === undefined ? undefined : helpId,
    error === undefined ? undefined : errorId,
  ]
    .filter((value): value is string => value !== undefined)
    .join(' ');

  return (
    <div className={cx('ui-field', className)} data-ui="field">
      <label className="ui-field-label" id={labelId} htmlFor={id}>
        {label}
        {required ? (
          <span className="ui-field-label__required" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      {children({
        id,
        required,
        'aria-labelledby': labelId,
        'aria-describedby': describedBy.length > 0 ? describedBy : undefined,
        'aria-invalid': error !== undefined,
      })}
      {help === undefined ? null : (
        <p className="ui-field-help" id={helpId}>
          {help}
        </p>
      )}
      {error === undefined ? null : (
        <p className="ui-field-error" id={errorId} role="alert">
          <Icon icon={AlertCircle} />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
