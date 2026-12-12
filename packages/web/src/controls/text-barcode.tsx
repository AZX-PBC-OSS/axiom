import { useCaptureRequest } from '@azx-pbc/axiom-react';
import type { FieldProps, RenderControlNode, RenderTranslate } from '@azx-pbc/axiom-react';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { useRef, useState } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import { browserCaptureController } from '../capture-controller.js';
import { useHostCopy } from '../copy/context.js';
import { useHostActions } from '../host.js';
import { usePendingTriggerFocus } from '../pending-focus.js';
import { useFieldWrite } from './shared.js';
import type { SharedProps } from './shared.js';

/** An ordinary text entry, including the multiline, email/phone/url and password spellings. */
export function TextEntry({
  node,
  field,
  shared,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
}): ReactElement {
  // A refused write leaves the value as it was; the field's refusal region says so beside the
  // control, so the page that snaps back never reads as a dead input.
  const write = useFieldWrite(field);
  const text = typeof field.value === 'string' ? field.value : '';
  if (node.control === 'textarea') {
    return (
      <textarea
        {...shared}
        placeholder={node.placeholder}
        value={text}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
          write(event.target.value === '' ? null : event.target.value)
        }
      />
    );
  }
  return (
    <input
      {...shared}
      // A string field carrying the `checkbox`/`switch` hint is painted as text (a boolean is
      // the only wire value a checkbox can write), so the hint's own `type="checkbox"` would
      // turn the entry into a control that never carries the text the user types.
      type={node.control === 'checkbox' || node.control === 'switch' ? 'text' : node.hints.web.type}
      inputMode={node.hints.web.inputMode}
      autoComplete={node.hints.web.autoComplete}
      // A password entry is never autocorrected or autocapitalised: the platform's suggestion
      // bubble would show fragments of a secret beside the field it belongs to.
      autoCorrect={node.hints.web.autoCorrect}
      autoCapitalize={node.hints.web.autoCapitalize}
      placeholder={node.placeholder}
      value={text}
      onChange={(event: ChangeEvent<HTMLInputElement>) =>
        write(event.target.value === '' ? null : event.target.value)
      }
    />
  );
}

/** A scan the host could not complete, with its own reason when it stated one. */
type BarcodeFailure = { readonly kind: 'scan'; readonly detail?: string };

/**
 * A barcode entry: the manual code, plus the host's scan action when the host has one.
 *
 * The text entry is the control, not a fallback: a host with no scanner, a denied camera or a
 * damaged label still leaves the reader a way to answer, and a host that supplies no
 * `scanBarcode` gets exactly that entry with no button to press. A host that can scan returns
 * the decoded string, and the adapter writes it through the same path a keystroke uses.
 *
 * The scan is host code on the other side of a boundary, so a synchronous throw and a rejected
 * promise are the same failure, and neither may escape an event handler unhandled. The shared
 * capture request suppresses a second trigger while one scan is in flight, and a settlement
 * after a newer manual edit cannot replace that answer or its recovery.
 */
export function BarcodeEntry({
  node,
  field,
  shared,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly shared: SharedProps;
  readonly translate: RenderTranslate;
}): ReactElement {
  const { scanBarcode } = useHostActions();
  const copy = useHostCopy();
  const write = useFieldWrite(field);
  const [failure, setFailure] = useState<BarcodeFailure | undefined>(undefined);
  const manualEditVersion = useRef(0);
  const captureRequest = useCaptureRequest({
    writer: field.setValue,
    retire: () => {
      // A scan that belonged to a replaced binding describes a record that is no longer on
      // screen, so its answer may neither write nor report a failure over the new one.
      manualEditVersion.current += 1;
      setFailure(undefined);
    },
    createController: browserCaptureController,
  });
  const scanning = captureRequest.pending;
  const triggerRef = usePendingTriggerFocus(scanning);
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  // A scan is a write, so it is offered exactly where a write would be accepted: `mayWrite`,
  // which admits an empty `write_only` value that an equality against `read_write` hid.
  const canScan = scanBarcode !== undefined && field.mayWrite;
  const failureId = `${shared.id}-barcode-failure`;
  const described = [shared['aria-describedby'], failure === undefined ? undefined : failureId]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  // A scan that failed leaves the control showing a value the record does not hold, so the
  // failure is stated here; a refused write is the field's own refusal and is reported to the
  // region `Control` paints. An accepted write, by scan or by hand, clears the scan failure.
  const commit = (value: WireValue): void => {
    setFailure(undefined);
    write(value);
  };
  const fail = (error: unknown, editVersion: number): void => {
    if (editVersion !== manualEditVersion.current) return;
    setFailure({
      kind: 'scan',
      ...(error instanceof Error && error.message !== '' ? { detail: error.message } : {}),
    });
  };
  const settle = (scanned: unknown, editVersion: number): void => {
    // The reader's newer manual answer owns the field, so neither this value nor its failure may
    // replace what the reader has since typed.
    if (editVersion !== manualEditVersion.current) return;
    // The host is a runtime boundary too: JavaScript can answer outside the Promise's type. Only
    // a string is a decoded code; in particular, null must not become the authored empty value.
    if (scanned !== undefined && typeof scanned !== 'string') {
      fail(scanned, editVersion);
      return;
    }
    // A cancel keeps the code the reader already has; only a decode replaces it.
    if (scanned === undefined || scanned === '') return;
    commit(scanned);
  };
  const scan = (): void => {
    if (scanBarcode === undefined) return;
    const editVersion = manualEditVersion.current;
    captureRequest.start({
      invoke: (signal) =>
        scanBarcode(field.fieldId, {
          label,
          ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
          signal,
        }),
      onSuccess: (scanned) => settle(scanned, editVersion),
      onError: (error: unknown) => fail(error, editVersion),
      onUnavailable: () => setFailure({ kind: 'scan' }),
    });
  };
  const entry = (
    <input
      {...shared}
      {...(described === '' ? {} : { 'aria-describedby': described })}
      aria-invalid={shared['aria-invalid'] || failure !== undefined}
      type={node.hints.web.type}
      inputMode={node.hints.web.inputMode}
      autoComplete={node.hints.web.autoComplete}
      autoCorrect={node.hints.web.autoCorrect}
      autoCapitalize={node.hints.web.autoCapitalize}
      // A decoded code is an exact string: a suggestion bubble over it would rewrite it.
      spellCheck={false}
      placeholder={node.placeholder}
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        manualEditVersion.current += 1;
        commit(event.target.value === '' ? null : event.target.value);
      }}
    />
  );
  return (
    <>
      {canScan ? (
        <div className="ax-barcode">
          {entry}
          <button
            ref={triggerRef}
            type="button"
            className="ax-button ax-button--secondary"
            onClick={scan}
            disabled={scanning}
            aria-busy={scanning ? true : undefined}
          >
            {copy.scanBarcode(label)}
          </button>
        </div>
      ) : (
        entry
      )}
      {canScan ? (
        // The region stays mounted so the pending sentence is announced: a status node that
        // arrives together with its text is silent in some readers.
        <p className="ax-hint" role="status" data-barcode-status="">
          {scanning ? copy.barcodeScanning() : ''}
        </p>
      ) : null}
      {failure === undefined ? null : (
        <div className="ax-error" role="alert" id={failureId}>
          <p>{copy.barcodeFailed()}</p>
          {failure.detail === undefined ? null : <p className="ax-hint">{failure.detail}</p>}
        </div>
      )}
    </>
  );
}
