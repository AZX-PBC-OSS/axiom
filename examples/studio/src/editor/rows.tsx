import { tryDecimalString } from '@azx-pbc/axiom-runtime';
import type { DecimalString } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { useStudioCopy } from '../copy.js';
import { Field } from '../ui/Field.js';
import type { FieldControl } from '../ui/Field.js';
import { Input } from '../ui/Input.js';
import { Textarea } from '../ui/Textarea.js';

/**
 * The rail's text rows: one line or one paragraph that commits when the author leaves it.
 *
 * Every text row writes on blur or Enter, not on each keystroke, so one sentence is one history
 * step; Escape restores the value the document holds. The document's text is the source of truth
 * and the row's own state is only the edit in progress, `undefined` when there is none. That is
 * why there is no effect mirroring one into the other: the displayed value is derived
 * (`edit ?? props.value`), so an external change is visible at once, a pending edit is never
 * replaced under the author's hands, and a replacement the store refused shows the value the
 * document still holds.
 *
 * The parent keys each pane by the row it edits, so an edit cannot travel from one question to
 * another.
 */

/** A one-line text row that commits when the author leaves it. */
export function TextRow(props: {
  readonly label: string;
  readonly value: string;
  readonly help?: string | undefined;
  readonly readOnly?: boolean;
  readonly required?: boolean;
  readonly onCommit: (text: string) => void;
}): ReactElement {
  const [edit, setEdit] = useState<string | undefined>(undefined);
  const draft = edit ?? props.value;
  // The element's value is what the author can see; a fill and an Enter can arrive before React
  // re-renders the `edit` closure, so the commit reads the input rather than the state.
  const commit = (element: HTMLInputElement): void => {
    const next = element.value;
    if (next !== props.value) props.onCommit(next);
    setEdit(undefined);
  };
  return (
    <Field label={props.label} help={props.help} required={props.required === true}>
      {(control: FieldControl) => (
        <Input
          {...control}
          value={draft}
          readOnly={props.readOnly === true}
          onChange={(event) => setEdit(event.currentTarget.value)}
          onBlur={(event) => commit(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.currentTarget.blur();
            }
            if (event.key === 'Escape') {
              // Clear the edit without blurring: a blur here would commit the text Escape just
              // discarded, because the handler runs before React renders the restored value.
              setEdit(undefined);
            }
          }}
        />
      )}
    </Field>
  );
}

/** A multiline row that commits when the author leaves it. */
export function TextAreaRow(props: {
  readonly label: string;
  readonly value: string;
  readonly help?: string | undefined;
  readonly rows?: number;
  readonly onCommit: (text: string) => void;
}): ReactElement {
  const [edit, setEdit] = useState<string | undefined>(undefined);
  const draft = edit ?? props.value;
  const commit = (element: HTMLTextAreaElement): void => {
    const next = element.value;
    if (next !== props.value) props.onCommit(next);
    setEdit(undefined);
  };
  return (
    <Field label={props.label} help={props.help}>
      {(control: FieldControl) => (
        <Textarea
          {...control}
          rows={props.rows ?? 3}
          value={draft}
          onChange={(event) => setEdit(event.currentTarget.value)}
          onBlur={(event) => commit(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setEdit(undefined);
          }}
        />
      )}
    </Field>
  );
}

const DECIMAL_INPUT_PATTERN = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))$/u;
const WHOLE_NUMBER_PATTERN = /^-?\d+$/u;

/**
 * Normalizes exact decimal text into canonical decimal text without floating-point coercion.
 *
 * Strips leading integer zeros, trailing fractional zeros, leading `+`, and `-0`, then validates
 * the result against the runtime's canonical decimal budget.
 */
export function canonicalDecimalBound(raw: string): DecimalString | undefined {
  const trimmed = raw.trim();
  const match = DECIMAL_INPUT_PATTERN.exec(trimmed);
  if (match === null) return undefined;
  const sign = match[1] === '-' ? '-' : '';
  const wholeRaw = match[2] ?? '0';
  const fracRaw = match[3] ?? match[4] ?? '';
  const whole = wholeRaw.replace(/^0+(?=\d)/u, '');
  const frac = fracRaw.replace(/0+$/u, '');
  const unsigned = frac === '' ? whole : `${whole}.${frac}`;
  const candidate = unsigned === '0' ? '0' : `${sign}${unsigned}`;
  return tryDecimalString(candidate);
}

/**
 * A whole-number row. Clearing an existing value calls `onClear` when supplied; invalid text
 * surfaces an inline error instead of snapping back silently.
 */
export function NumberRow(props: {
  readonly label: string;
  readonly value: number | undefined;
  readonly min?: number;
  readonly max?: number;
  /** The unit or the sentence that says what the number counts. */
  readonly help?: string | undefined;
  /** The empty state, stated rather than left as a blank box. */
  readonly placeholder?: string | undefined;
  readonly onCommit: (value: number) => void;
  readonly onClear?: (() => void) | undefined;
}): ReactElement {
  const copy = useStudioCopy();
  const shown = props.value === undefined ? '' : String(props.value);
  const [edit, setEdit] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const draft = edit ?? shown;
  const commit = (element: HTMLInputElement): void => {
    const trimmed = element.value.trim();
    if (trimmed === '') {
      setEdit(undefined);
      setError(undefined);
      if (props.value !== undefined) props.onClear?.();
      return;
    }
    const next = WHOLE_NUMBER_PATTERN.test(trimmed) ? Number(trimmed) : Number.NaN;
    if (!Number.isSafeInteger(next)) {
      setError(copy.rail.invalidWholeNumber);
      return;
    }
    const withinMin = props.min === undefined || next >= props.min;
    const withinMax = props.max === undefined || next <= props.max;
    if (!withinMin || !withinMax) {
      setError(copy.rail.wholeNumberOutOfRange(props.min, props.max));
      return;
    }
    setEdit(undefined);
    setError(undefined);
    if (next !== props.value) props.onCommit(next);
  };
  return (
    <Field label={props.label} help={props.help} error={error}>
      {(control: FieldControl) => (
        <Input
          {...control}
          type="number"
          inputMode="numeric"
          min={props.min}
          max={props.max}
          placeholder={props.placeholder}
          value={draft}
          onChange={(event) => {
            setEdit(event.currentTarget.value);
            setError(undefined);
          }}
          onBlur={(event) => commit(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') {
              setEdit(undefined);
              setError(undefined);
            }
          }}
        />
      )}
    </Field>
  );
}

/**
 * A decimal bound row that preserves exact canonical decimal text without integer truncation or
 * floating-point coercion. Clearing calls `onClear` when supplied; invalid text surfaces an inline
 * error instead of snapping back silently.
 */
export function DecimalRow(props: {
  readonly label: string;
  readonly value: number | string | undefined;
  /** When true, zero and negative values are refused with an inline error. */
  readonly positiveOnly?: boolean;
  /** The unit or the sentence that says what the number measures. */
  readonly help?: string | undefined;
  /** The empty state, stated rather than left as a blank box. */
  readonly placeholder?: string | undefined;
  readonly onCommit: (value: DecimalString) => void;
  readonly onClear?: (() => void) | undefined;
}): ReactElement {
  const copy = useStudioCopy();
  const shown = props.value === undefined ? '' : String(props.value);
  const [edit, setEdit] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const draft = edit ?? shown;
  const commit = (element: HTMLInputElement): void => {
    const trimmed = element.value.trim();
    if (trimmed === '') {
      setEdit(undefined);
      setError(undefined);
      if (props.value !== undefined) props.onClear?.();
      return;
    }
    const next = canonicalDecimalBound(trimmed);
    if (next === undefined) {
      setError(copy.rail.invalidDecimal);
      return;
    }
    if (props.positiveOnly === true && (next.startsWith('-') || next === '0')) {
      setError(copy.rail.invalidPositiveDecimal);
      return;
    }
    setEdit(undefined);
    setError(undefined);
    const current = props.value === undefined ? undefined : (canonicalDecimalBound(shown) ?? shown);
    if (next !== current) props.onCommit(next);
  };
  return (
    <Field label={props.label} help={props.help} error={error}>
      {(control: FieldControl) => (
        <Input
          {...control}
          type="text"
          inputMode="decimal"
          placeholder={props.placeholder}
          value={draft}
          onChange={(event) => {
            setEdit(event.currentTarget.value);
            setError(undefined);
          }}
          onBlur={(event) => commit(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') {
              setEdit(undefined);
              setError(undefined);
            }
          }}
        />
      )}
    </Field>
  );
}
