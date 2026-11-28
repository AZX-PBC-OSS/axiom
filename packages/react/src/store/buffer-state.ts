import { sameWireValue } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { contractSignature, parseEntry, printEntry } from './parse-print.js';
import type { FormatContract, ParseOutcome } from './parse-print.js';

/**
 * The text one buffered control holds, the committed value it last edited against, and the
 * contract it was read under.
 *
 * The committed wire value is authoritative. Text exists only while the entry is still being
 * typed or while it differs from the printed value, and the baseline is what makes that
 * decision: a buffer that was clean when the value changed is resynced, and a buffer the user
 * is mid-way through is never clobbered. The contract is carried so a change of locale marks is
 * visible to the buffer: the punctuation a text was typed under is part of its identity.
 */
export interface BufferState {
  readonly text: string;
  /** The committed value the text was entered against. */
  readonly baseline: WireValue | undefined;
  /** The contract the text was read and printed under. */
  readonly contract: FormatContract;
}

/** A fresh buffer showing the committed value. */
export function startBuffer(value: WireValue | undefined, contract: FormatContract): BufferState {
  return { text: printEntry(value, contract), baseline: value, contract };
}

/** The user's entry: the text is kept as typed, beside the value it was typed against. */
export function editBuffer(
  text: string,
  value: WireValue | undefined,
  contract: FormatContract,
): BufferState {
  return { text, baseline: value, contract };
}

/**
 * The text to show: the typed entry, unless the value changed underneath a clean buffer or the
 * control reads another punctuation.
 *
 * A clean buffer is one the committed value already answers — `0.50` typed for `0.5`, or the
 * printed text itself — so an external update replaces it. A buffer that holds an entry the
 * value does not answer is the user's, and the update leaves it alone.
 *
 * A contract change is a different question with the same test: a clean buffer was the printed
 * text under the old marks, so it is re-printed under the new ones (`123.45` becomes `123,45`).
 * A dirty buffer keeps exactly what the user typed, because the value does not answer it and the
 * new marks must not rewrite a half-typed entry.
 */
export function bufferText(
  state: BufferState,
  committed: WireValue | undefined,
  contract: FormatContract,
): string {
  const sameContract = contractSignature(state.contract) === contractSignature(contract);
  if (sameContract && sameBufferValue(state.baseline, committed)) return state.text;
  return bufferClean(state) ? printEntry(committed, contract) : state.text;
}

/** Whether the buffer's text names exactly the value it was entered against. */
function bufferClean(state: BufferState): boolean {
  const parsed = parseEntry(state.text, state.contract);
  return parsed.kind === 'value' && sameBufferValue(parsed.value, state.baseline);
}

/** `empty()` semantics first: the authored `null` and an absent value are one empty state. */
function sameBufferValue(left: WireValue | undefined, right: WireValue | undefined): boolean {
  const emptyLeft = left === undefined || left === null;
  const emptyRight = right === undefined || right === null;
  if (emptyLeft || emptyRight) return emptyLeft && emptyRight;
  return sameWireValue(left, right);
}

/** What the text on screen means, so a commit and a control read one answer. */
export function bufferParse(
  state: BufferState,
  committed: WireValue | undefined,
  contract: FormatContract,
): ParseOutcome {
  return parseEntry(bufferText(state, committed, contract), contract);
}

/** Whether one parse states the committed value: a held or refused entry states none. */
export function entryDirty(parsed: ParseOutcome, committed: WireValue | undefined): boolean {
  return parsed.kind === 'value' ? !sameBufferValue(parsed.value, committed) : true;
}
