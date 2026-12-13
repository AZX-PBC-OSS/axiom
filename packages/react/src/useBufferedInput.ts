import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  bufferParse,
  bufferText,
  editBuffer,
  entryDirty,
  startBuffer,
} from './store/buffer-state.js';
import type { BufferState } from './store/buffer-state.js';
import { formatContractOf, parseEntry } from './store/parse-print.js';
import type {
  BufferedFormat,
  BufferRefusalReason,
  FormatContract,
  NumericSeparators,
} from './store/parse-print.js';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { useField } from './useField.js';

/** What a buffered control renders, and the ways it hands the session a value. */
export interface BufferedInput {
  /** The text on screen: the user's entry, or the committed value printed by the format. */
  readonly text: string;
  /** Whether the text holds an entry the committed value does not state. */
  readonly dirty: boolean;
  readonly parseKind: 'value' | 'partial' | 'invalid';
  /**
   * A stable message key for why the entry cannot be a value, or `undefined` when it can.
   *
   * The layer has no locale, so this is a key a host translates through its own catalogue —
   * never an English sentence. `parseErrorParams` carries the values the message interpolates.
   */
  readonly parseError: BufferRefusalReason | undefined;
  /** The values `parseError` interpolates, when it names any. */
  readonly parseErrorParams: Readonly<Record<string, string | number>> | undefined;
  /** Takes one keystroke: a complete entry writes immediately, and commit reconciles a partial or invalid draft. */
  readonly setText: (text: string) => void;
  /** Writes the entry now if it is a value; a partial or refused one writes nothing. */
  readonly commit: () => void;
  /**
   * Commits the entry and records that the binding was visited.
   *
   * A control binds this to `onBlur` so the host's `onBlur`/`onTouched` display rule can
   * reveal the failure this control already holds. `commit` stays the Enter key's answer: a
   * confirmed entry is written without claiming the user left the field.
   */
  readonly onBlur: () => void;
  /** Forgets the entry and shows the committed value again. */
  readonly reset: () => void;
}

/** The buffer one binding owns, held beside the binding it was started for. */
interface HeldBuffer {
  /** The control the entry was typed in, which an in-place key edit does not move. */
  readonly renderKey: string;
  /** The writer behind that control, which a reset or a re-bind replaces. */
  readonly writer: (value: WireValue) => void;
  readonly state: BufferState;
}

/**
 * The entry one control holds, and the binding it was entered for.
 *
 * The entry is kept outside React state so a binding change can retire it after the commit:
 * render stays read-only, and an entry kept in state would be shown again when the control
 * returned to the binding it was typed for.
 */
interface BufferStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => HeldBuffer | null;
  /**
   * Forgets an entry that names another binding, so leaving a binding abandons the entry typed
   * for it and coming back starts from that binding's committed value.
   */
  readonly retire: (scope: BufferScope) => void;
  /** Keeps an entry for the binding the control currently names. */
  readonly put: (held: HeldBuffer) => void;
}

/** The control one buffer belongs to: its mounted lifetime, and the writer behind it. */
interface BufferScope {
  readonly renderKey: string;
  readonly writer: (value: WireValue) => void;
}

/** Whether a held entry was typed in the control this render names. */
function sameScope(held: HeldBuffer | null, scope: BufferScope): boolean {
  return held !== null && held.renderKey === scope.renderKey && held.writer === scope.writer;
}

function createBufferStore(
  scope: BufferScope,
  value: WireValue | undefined,
  contract: FormatContract,
): BufferStore {
  let held: HeldBuffer | null = { ...scope, state: startBuffer(value, contract) };
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
    snapshot: () => held,
    retire: (nextScope) => {
      // A keystroke may have landed in the new binding before this commit's effect ran; the
      // entry it wrote already names `nextScope` and is the one to keep.
      if (sameScope(held, nextScope)) return;
      if (held === null) return;
      held = null;
      for (const listener of listeners) listener();
    },
    put: (next) => {
      held = next;
      for (const listener of listeners) listener();
    },
  };
}

/** The host's options for one buffered control. */
export interface BufferedInputOptions {
  /**
   * The locale whose decimal and grouping marks the entry uses.
   *
   * It changes only which text a user's keystroke is read as: `125,50` is one hundred and
   * twenty-five and a half under `es` and `de`, while `125.5` is the same amount under `en`.
   * The value written is always the canonical wire spelling. The marks are the layer's own
   * vendored table, not the host's locale database. Omit it for the canonical `.` decimal and
   * `,` group.
   */
  readonly locale?: string | undefined;
  /** The marks to use when the host has a convention the vendored table does not carry. */
  readonly separators?: NumericSeparators | undefined;
}

/**
 * A text control whose raw keystrokes are not the value, `[MODEL-7.1.1]`.
 *
 * The committed wire value is authoritative. `12.`, `-`, `+` and `2026-0` are entries a
 * control passes through and the wire cannot hold, so they are kept as text and never written
 * as `null` or `0`; a complete entry is parsed and written canonically. An external update
 * resyncs the text when the buffer was clean and leaves a dirty entry exactly as typed.
 *
 * The format is the field's: `money` reads its `(currency, scale)` from the declaration, so a
 * host supplies no per-field format and two currencies cannot share a parser. `options.locale`
 * names the punctuation the control reads; it never changes the value's canonical form.
 *
 * The buffer belongs to the binding, not the component instance: a control reused for another
 * field or row starts from that binding's committed value rather than carrying the previous
 * field's text into it. A complete entry is already written, and an uncommitted partial or
 * invalid draft is abandoned on unmount.
 *
 * It is never the answer for a `masked` binding: there is no value to start from, and every
 * keystroke would be refused. A control renders `field.maskedText` as static text instead.
 */
export function useBufferedInput(
  fieldId: string,
  format: BufferedFormat,
  rowKey?: string | number,
  options?: BufferedInputOptions,
): BufferedInput {
  const field = useField(fieldId, rowKey);
  const contract = formatContractOf(field.descriptor, format, options?.locale, options?.separators);
  // The draft belongs to the mounted control, not to the row's committed address: editing a
  // natural key republishes the binding under a new key on every keystroke, and the digits the
  // user has typed so far are still theirs. A re-bound control (another field or row), a reset
  // and a remove-then-append all mint a fresh `renderKey` or a fresh writer, which retires it.
  const renderKey = field.renderKey;
  const writer = field.setValue;
  const [store] = useState(() => createBufferStore({ renderKey, writer }, field.value, contract));
  const held = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  // The binding itself answers whether the held entry is still the one to show. A changed
  // binding is a fresh start derived during render, so no state is written while rendering.
  const state =
    held !== null && sameScope(held, { renderKey, writer })
      ? held.state
      : startBuffer(field.value, contract);
  // The entry the previous binding owned is retired once the changed binding commits, so
  // returning to it shows its committed value rather than the abandoned entry. The render above
  // already shows the current binding from its committed value; this keeps the stored entry
  // consistent with it.
  useEffect(() => {
    store.retire({ renderKey, writer });
  }, [store, renderKey, writer]);
  // Call-time reads for the callbacks below. A submit handler a host captured on an earlier
  // render acts on the entry and the committed value as they stand when invoked, not on the
  // render that created the callback, so the callbacks read the store and this record
  // instead of closing over the render. The writers ride in the same record, while the
  // control's scope still bounds each callback: one captured for another binding commits nothing.
  const callTime = {
    committed: field.value,
    contract,
    writeValue: field.setValue,
    markVisited: field.onBlur,
  };
  const latest = useRef(callTime);
  useEffect(() => {
    latest.current = callTime;
  });
  const text = bufferText(state, field.value, contract);
  const parsed = bufferParse(state, field.value, contract);
  const commit = useCallback((): void => {
    const current = store.snapshot();
    if (current === null || !sameScope(current, { renderKey, writer })) return;
    const { committed, contract: currentContract, writeValue } = latest.current;
    const currentText = bufferText(current.state, committed, currentContract);
    const entry = parseEntry(currentText, currentContract);
    if (entry.kind !== 'value' || !entryDirty(entry, committed)) return;
    writeValue(entry.value);
    store.put({ renderKey, writer, state: editBuffer(currentText, entry.value, currentContract) });
  }, [store, renderKey, writer]);
  return {
    text,
    dirty: entryDirty(parsed, field.value),
    parseKind: parsed.kind,
    parseError: parsed.kind === 'invalid' ? parsed.reason : undefined,
    parseErrorParams: parsed.kind === 'invalid' ? parsed.params : undefined,
    setText: useCallback(
      (next: string): void => {
        const { committed, contract: currentContract, writeValue } = latest.current;
        const entry = parseEntry(next, currentContract);
        if (entry.kind === 'value') {
          // A refused write throws before the buffer moves, so the control keeps showing the value
          // the record holds and the caller's guard paints the session's reason beside it. Storing
          // the refused entry here would leave the control claiming a value the record does not
          // have, which is the state the refusal exists to prevent.
          if (entryDirty(entry, committed)) writeValue(entry.value);
          // The value the write installed is the buffer's new baseline, so a later external
          // update is a change to a clean buffer and replaces the text rather than being
          // invisible until the next blur writes the stale entry back.
          store.put({ renderKey, writer, state: editBuffer(next, entry.value, currentContract) });
          return;
        }
        store.put({ renderKey, writer, state: editBuffer(next, committed, currentContract) });
      },
      [store, renderKey, writer],
    ),
    commit,
    onBlur: useCallback((): void => {
      // A blur both flushes the entry and records the visit: the second is what the host's
      // `onBlur`/`onTouched` display rule reads, and the field's own handler was replaced by
      // this control's `onBlur`.
      commit();
      latest.current.markVisited();
    }, [commit]),
    reset: useCallback((): void => {
      const { committed, contract: currentContract } = latest.current;
      store.put({ renderKey, writer, state: startBuffer(committed, currentContract) });
    }, [store, renderKey, writer]),
  };
}
