/**
 * The capture controls, where this device asks the host to produce a value it cannot type: a
 * signature, a media reference or list, a scanned barcode, and a geographic position.
 *
 * Every one of them is host code on the other side of a boundary, so a synchronous throw and a
 * rejected promise are one failure, an unavailable action paints the localized reason instead of a
 * button that could only fail, and a settlement after the control is gone writes nothing.
 */

import {
  useCaptureRequest,
  useFieldArray,
  useForm,
  useUnaddressedRowKeys,
} from '@azx-pbc/axiom-react';
import type {
  FieldArray,
  FieldProps,
  RenderControlNode,
  RenderTranslate,
  UnaddressedRowKeys,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import {
  AxiomDecimal,
  assertNever,
  canonicalDecimal,
  canonicalizeRestricted,
  isRecord,
  mediaAcceptMatches,
  sameWireValue,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';
import { createHostAbortController } from '../capture.js';
import { useHostCopy } from '../copy.js';
import type { HostCopy } from '../copy.js';
import { parseCoordinateMember } from '../draft-parsers.js';
import { useHostValueDisplay } from '../display.js';
import { useHostActions } from '../host.js';
import type { HostActions, HostPositionResult } from '../host.js';
import { useInputChain } from '../input-chain.js';
import { controlA11yProps } from '../render/native.js';
import type { NativeTheme } from '../theme.js';
import { isWireArray } from '../wire-value.js';
import type { EntryA11y, FieldStyles } from './shared.js';
import { joinTokens, ReadOnlyValue, useFocusableControl } from './shared.js';

/**
 * A captured signature: its value, and the host's sign action when this device has a signer.
 *
 * The binding is read like every other host-domain control: nothing here writes a signature the
 * wire contract did not produce, and the action asks the host to sign the record as it stands.
 * A device with no signer paints the value and the localized unavailability explanation rather
 * than a button that could only fail.
 *
 * The signer is host code on the other side of a boundary, so a synchronous throw and a rejected
 * promise are the same failure, and neither may escape a press handler unhandled. The shared
 * capture request ignores a second press while the signer's sheet is open, so two ceremonies can
 * never race over one attestation, and a settlement after the control is gone writes nothing.
 */
export function SignatureEntry({
  field,
  a11y,
  styles,
  rowKey,
  translate,
}: {
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const { captureSignature } = useHostActions();
  const copy = useHostCopy();
  const focusControlRef = useFocusableControl(field.fieldId, rowKey);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const captureRequest = useCaptureRequest({
    writer: field.setValue,
    retire: () => setFailure(undefined),
    createController: createHostAbortController,
  });
  const { pending } = captureRequest;
  // `maySign` is the runtime's single gate for signature capture: visible, enabled, `read_write`,
  // `signature_ref`, and not writer-owned.
  if (!field.maySign) return <ReadOnlyValue field={field} styles={styles} />;
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  if (captureSignature === undefined) {
    return (
      <>
        <ReadOnlyValue field={field} styles={styles} />
        <Text style={styles.description}>{copy.signatureUnavailable(label)}</Text>
      </>
    );
  }
  const fail = (error: unknown): void => {
    setFailure(
      error instanceof Error && error.message !== '' ? error.message : copy.signerFailed(),
    );
  };
  const capture = (): void => {
    captureRequest.start({
      invoke: (signal) =>
        captureSignature(field.fieldId, {
          label,
          ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
          signal,
        }),
      onStart: () => setFailure(undefined),
      onSuccess: setFailure,
      onError: fail,
      onUnavailable: () => setFailure(copy.signerFailed()),
    });
  };
  return (
    <>
      <ReadOnlyValue field={field} styles={styles} />
      <Pressable
        {...controlA11yProps(a11y.props, a11y)}
        ref={focusControlRef}
        accessibilityRole="button"
        accessibilityLabel={copy.captureSignature(a11y.props.accessibilityLabel)}
        accessibilityState={{ disabled: pending, busy: pending }}
        aria-disabled={pending}
        aria-busy={pending}
        disabled={pending}
        onPress={capture}
        style={styles.option}
      >
        <Text style={styles.body}>{copy.captureSignature(label)}</Text>
      </Pressable>
      {failure === undefined ? null : (
        <View accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.danger}>{copy.captureFailed()}</Text>
          <Text style={styles.danger}>{failure}</Text>
        </View>
      )}
    </>
  );
}

/** Why a captured media reference could not be committed. */
type MediaFailure =
  | { readonly kind: 'constraint'; readonly sentence: string }
  | { readonly kind: 'failed'; readonly sentence: string; readonly detail?: string };

/** Validates a host-returned `media_ref` against declared `accept`/`minBytes`/`maxBytes`. */
function mediaConstraintRefusal(
  reference: WireRecord,
  label: string,
  declaration: CompiledField,
  copy: HostCopy,
): string | undefined {
  const rawBytes = reference['byteSize'];
  const bytes = typeof rawBytes === 'number' && Number.isFinite(rawBytes) ? rawBytes : undefined;
  if (bytes !== undefined && declaration.maxBytes !== undefined && bytes > declaration.maxBytes) {
    return copy.mediaConstraint(label, 'maxBytes', declaration.maxBytes, bytes);
  }
  if (bytes !== undefined && declaration.minBytes !== undefined && bytes < declaration.minBytes) {
    return copy.mediaConstraint(label, 'minBytes', declaration.minBytes, bytes);
  }
  const rawMime = reference['mime'];
  const mime = typeof rawMime === 'string' ? rawMime : '';
  if (
    mime !== '' &&
    declaration.accept !== undefined &&
    declaration.accept.length > 0 &&
    !mediaAcceptMatches(declaration.accept, mime)
  ) {
    return copy.mediaConstraint(label, 'accept', declaration.accept, mime);
  }
  return undefined;
}

/**
 * Human-readable name for one attached `media_ref` item in a list or preview.
 *
 * Uses the host-supplied filename when present, or the display port's friendly type-and-size text.
 * Internal storage `id` values are never surfaced in visible text or accessible labels.
 */
function mediaItemLabel(item: WireValue, index: number, display: ValueDisplay): string {
  if (isRecord(item)) {
    const name = item['name'];
    if (typeof name === 'string' && name !== '') return name;
    const filename = item['filename'];
    if (typeof filename === 'string' && filename !== '') return filename;
    const formatted = display(item, 'media_ref');
    if (formatted !== undefined && formatted !== '') return formatted;
  }
  return `#${String(index + 1)}`;
}

/**
 * A captured reference's preview image, when the host can supply one.
 *
 * The port states a URI for a reference the host already stores; the adapter draws nothing itself
 * and never uploads. Only an image is painted: a document or a recording has no thumbnail, and
 * the text row below already names it. The accessible name is the file's own name, the text the
 * row states beside the picture, because an image with no name is announced as nothing useful and
 * a reader who lands on it needs to know which attachment it belongs to.
 */
function MediaPreview({
  item,
  name,
  mediaSrc,
  styles,
}: {
  readonly item: WireValue | undefined;
  readonly name: string;
  readonly mediaSrc: HostActions['mediaSrc'];
  readonly styles: FieldStyles;
}): ReactElement | null {
  if (mediaSrc === undefined || !isRecord(item)) return null;
  const mime = item['mime'];
  if (typeof mime !== 'string' || !mime.startsWith('image/')) return null;
  const src = mediaSrc(item);
  if (src === undefined) return null;
  return <Image source={{ uri: src }} accessibilityLabel={name} style={styles.preview} />;
}

/**
 * A single captured reference as it reads: its preview, when the host supplies one, and its line.
 */
function MediaValue({
  field,
  mediaSrc,
  styles,
}: {
  readonly field: FieldProps;
  readonly mediaSrc: HostActions['mediaSrc'];
  readonly styles: FieldStyles;
}): ReactElement {
  const display = useHostValueDisplay();
  return (
    <>
      <MediaPreview
        item={field.value}
        name={mediaItemLabel(field.value ?? null, 0, display)}
        mediaSrc={mediaSrc}
        styles={styles}
      />
      <ReadOnlyValue field={field} styles={styles} />
    </>
  );
}

/** Projects a host capture error into a `MediaFailure` without repeating the generic headline. */
function mediaFailureOf(error: unknown, copy: HostCopy): MediaFailure {
  const detail =
    error instanceof Error && error.message !== '' && error.message !== copy.mediaFailed()
      ? error.message
      : undefined;
  return {
    kind: 'failed',
    sentence: copy.mediaFailed(),
    ...(detail === undefined ? {} : { detail }),
  };
}

/**
 * Appends one captured reference through the engine's structural door, outside the handler.
 *
 * The append commits the row the engine holds rather than the list this render can see, so every
 * row already in the list keeps the identity it was keyed with; only the capture takes a new one.
 * A refusal is the engine's own, and it is painted: a structural call throws what no component
 * could catch from a press handler.
 */
function appendMediaRow(
  append: (value: WireValue) => void,
  reference: WireRecord,
  copy: HostCopy,
): MediaFailure | undefined {
  try {
    append(reference);
    return undefined;
  } catch (error) {
    const detail = error instanceof Error && error.message !== '' ? error.message : undefined;
    return {
      kind: 'failed',
      sentence: copy.rowAddFailed(),
      ...(detail === undefined ? {} : { detail }),
    };
  }
}

/**
 * Reads the latest committed media array from the session store to avoid stale closure overwrites.
 *
 * Reading through `form.getField(field.fieldId, field.rowKey)` resolves top-level arrays, members
 * nested inside a `record` container, and repeating-row arrays uniformly against committed state.
 *
 * `undefined` means the committed state withholds the list, or the session could not answer for
 * it at all. Appending a captured reference to an array this device may not read would commit
 * `[reference]`, replacing every item the server holds with the one just taken, so a caller that
 * gets `undefined` must write nothing at all. The render-time `field.value` is not a fallback: it
 * is the copy the caller already holds, and committing an append onto it is exactly the stale
 * overwrite this read exists to prevent.
 */
function latestMediaItems(
  form: ReturnType<typeof useForm>,
  field: FieldProps,
): readonly WireValue[] | undefined {
  if (field.withheld === true) return undefined;
  try {
    const state = form.getField(field.fieldId, field.rowKey);
    if (state.value.kind === 'withheld') return undefined;
    if (state.value.kind === 'value' && isWireArray(state.value.value)) {
      return state.value.value;
    }
    return [];
  } catch {
    return undefined;
  }
}

/**
 * One row per attached reference, keyed by the key the list allocated for it.
 *
 * A media list's rows are the session's own identities (`useFieldArray`) wherever the container
 * has them: two entries may hold the same reference, and only the identity says which of them the
 * reader removed. A key derived from the value cannot, even with an occurrence count: removing the
 * first of two identical rows leaves the second carrying what was the first's key, so React
 * reconciles the surviving row as the row that is gone.
 *
 * A list the engine addresses no rows for (a `media_ref[]` inside a repeating record row) takes
 * its keys from `useUnaddressedRowKeys`, which keeps them across the removals this list performs.
 * The value-derived key below fills in a key `keys` does not carry: the answer such a list has
 * always had when nothing planned its current shape.
 */
function mediaRowKeys(
  items: readonly WireValue[],
  keys: readonly string[],
): readonly { readonly key: string; readonly canonical: string; readonly item: WireValue }[] {
  const occurrences = new Map<string, number>();
  const rows: { key: string; canonical: string; item: WireValue }[] = [];
  for (const [index, item] of items.entries()) {
    const canonical = canonicalizeRestricted(item);
    const occurrence = occurrences.get(canonical) ?? 0;
    occurrences.set(canonical, occurrence + 1);
    // A stated key is the identity alone: a value-derived suffix would move with the occurrence
    // count. The suffix is only the gap filler, for a list that states no key.
    rows.push({ key: keys[index] ?? `${canonical}#${String(occurrence)}`, canonical, item });
  }
  return rows;
}

/** The sentence one refused media-list removal paints, with the engine's own detail. */
interface MediaRemovalRefusal {
  readonly sentence: string;
  readonly detail?: string;
}

/**
 * The rows of one `media_ref[]`, with a remove button where the host offers writes.
 *
 * A row is the session's identity for it, so attaching or removing a file leaves every other row
 * mounted. Removal is the store's identity-addressed operation for the same reason: rewriting the
 * whole list re-reconciles a manifest whose length just changed, which mints a fresh id for every
 * row. A list this binding addresses no rows for keeps the value-based rewrite it has always used,
 * which is the one case where a position is the only thing to match on.
 *
 * A refused removal is painted here, never thrown out of the press handler and never swallowed:
 * the reader pressed a button and nothing changed, so the list says why.
 */
interface MediaRowListProps {
  readonly field: FieldProps;
  readonly items: readonly WireValue[];
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly copy: HostCopy;
  readonly canRemove: boolean;
  /** The keys of an unaddressed list, kept by the binding that appends to it as well as removes. */
  readonly unaddressed: UnaddressedRowKeys;
}

function MediaRowListCore({
  field,
  items,
  write,
  styles,
  copy,
  canRemove,
  unaddressed,
  array,
}: MediaRowListProps & { readonly array?: FieldArray }): ReactElement {
  const form = useForm();
  const { mediaSrc } = useHostActions();
  const display = useHostValueDisplay();
  const [refusal, setRefusal] = useState<MediaRemovalRefusal | undefined>(undefined);
  // The rows are the session's mounted identities where the container has them, so a removal
  // keeps every surviving row's element and an in-place rename does not re-key the list. A
  // row-bound or otherwise unaddressed list has no identity to read, so it keeps the keys it
  // allocated for the list it committed (`useUnaddressedRowKeys`).
  const arrayRows = array?.rows ?? [];
  const keys =
    arrayRows.length === items.length ? arrayRows.map((row) => row.renderKey) : unaddressed.keys;
  const rows = mediaRowKeys(items, keys);
  if (rows.length === 0) return <ReadOnlyValue field={field} styles={styles} />;
  const removeRow = (index: number, canonical: string): void => {
    setRefusal(undefined);
    const identity = arrayRows[index];
    if (array === undefined || identity === undefined) {
      // A list the session cannot answer for is one this removal cannot address: writing the
      // render-time copy instead would delete an item the record holds and this render never saw.
      const current = latestMediaItems(form, field);
      if (current === undefined) return;
      const atExactIndex = current[index];
      const removeAt =
        atExactIndex !== undefined && canonicalizeRestricted(atExactIndex) === canonical
          ? index
          : current.findIndex((entry) => canonicalizeRestricted(entry) === canonical);
      if (removeAt === -1) return;
      // The keys are planned against the list on screen, so a list that already moved is committed
      // without a plan and re-derives its keys rather than naming a row that is not the one removed.
      if (sameWireValue(current, items)) unaddressed.expectRemoval(removeAt);
      write(current.filter((_, at) => at !== removeAt));
      return;
    }
    try {
      array.remove(identity.rowKey);
    } catch (error) {
      const detail = error instanceof Error && error.message !== '' ? error.message : undefined;
      setRefusal({
        sentence: copy.rowRemoveFailed(),
        ...(detail === undefined ? {} : { detail }),
      });
    }
  };
  return (
    <>
      <View style={styles.stack}>
        {rows.map(({ key, canonical, item }, index) => {
          const itemName = mediaItemLabel(item, index, display);
          let removed = false;
          return (
            <View key={key} style={styles.row}>
              <MediaPreview item={item} name={itemName} mediaSrc={mediaSrc} styles={styles} />
              <Text style={styles.body}>{itemName}</Text>
              {canRemove ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.removeMedia(itemName)}
                  onPress={() => {
                    // A second event from this stale press must not remove the row that moves into
                    // its place after the first write.
                    if (removed) return;
                    removed = true;
                    removeRow(index, canonical);
                  }}
                  style={styles.option}
                >
                  <Text style={styles.body}>{copy.removeMedia(itemName)}</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>
      {refusal === undefined ? null : (
        <View accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.danger}>{refusal.sentence}</Text>
          {refusal.detail === undefined ? null : (
            <Text style={styles.danger}>{refusal.detail}</Text>
          )}
        </View>
      )}
    </>
  );
}

/**
 * A captured media reference (or list of references), driven by the host's `captureMedia` port.
 *
 * Without a host capture action, the control paints the stored value read-only rather than
 * offering a button that could only fail. With one, pressing attach passes the field's declared
 * bounds to the host, validates the returned `media_ref` against `accept`/`minBytes`/`maxBytes`,
 * and commits it (or appends it to the latest committed `media_ref[]` array).
 *
 * The host's `mediaSrc` port is what turns a stored reference into a picture: the adapter holds no
 * bytes, so every preview comes from the host, and a reference the host answers no URI for keeps
 * the text row it always had.
 */
interface MediaEntryProps {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}

export function MediaEntry(props: MediaEntryProps): ReactElement {
  // A top-level list is addressed by the engine, so it takes the structural door and the rows it
  // already holds keep their identities. A list declared inside a repeating record row has no row
  // identity of its own, and `useFieldArray` refuses that binding before its values could paint,
  // so each shape binds its own component rather than a hook that may not be called at all.
  if (props.field.rowKey === undefined && props.node.declaration.primitive === 'array') {
    return <AddressedMediaEntry {...props} />;
  }
  return <MediaEntryCore {...props} />;
}

function AddressedMediaEntry(props: MediaEntryProps): ReactElement {
  return <MediaEntryCore {...props} array={useFieldArray(props.field.fieldId)} />;
}

function MediaEntryCore({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  translate,
  array,
}: MediaEntryProps & { readonly array?: FieldArray }): ReactElement {
  const form = useForm();
  const { captureMedia, mediaSrc } = useHostActions();
  const copy = useHostCopy();
  const focusControlRef = useFocusableControl(field.fieldId, rowKey);
  const [failure, setFailure] = useState<MediaFailure | undefined>(undefined);
  const captureRequest = useCaptureRequest({
    writer: field.setValue,
    retire: () => setFailure(undefined),
    createController: createHostAbortController,
  });
  const { pending } = captureRequest;
  // A picker outlives the render that opened it. An outer natural-key rename keeps this control
  // and its writer mounted but moves the row address a call-time read must name.
  const latestField = useRef(field);
  useLayoutEffect(() => {
    latestField.current = field;
  });

  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const isArray = node.declaration.primitive === 'array';
  // A capture is a write, so the trigger is offered exactly where a write would be accepted.
  // `mayWrite` is that one answer, and it admits an empty `write_only` binding. An append needs a
  // list the reader can see: a redacted list would be replaced by `[reference]`, and `withheld` is
  // the whole answer for the rest — false for a blind list the record holds nothing in, which the
  // session's own append delivers, and true for one that already holds rows.
  const canCapture =
    captureMedia !== undefined && field.mayWrite && (!isArray || field.withheld !== true);
  const items: readonly WireValue[] = isArray && isWireArray(field.value) ? field.value : [];
  // A list inside a repeating record row has no engine identity, so its keys are the list's own.
  // The hook is called here rather than in the row list because the append below is this
  // component's, and a second instance would plan keys for a list the rows are not keyed by.
  const unaddressed = useUnaddressedRowKeys(items);
  const hasValue = isArray ? items.length > 0 : field.value !== undefined && field.value !== null;

  if (!canCapture && !isArray)
    return <MediaValue field={field} mediaSrc={mediaSrc} styles={styles} />;

  const capture = (): void => {
    if (captureMedia === undefined) return;
    const { accept, minBytes, maxBytes } = node.declaration;
    captureRequest.start({
      invoke: (signal) =>
        captureMedia(field.fieldId, {
          label,
          ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
          ...(accept === undefined ? {} : { accept }),
          ...(minBytes === undefined ? {} : { minBytes }),
          ...(maxBytes === undefined ? {} : { maxBytes }),
          signal,
        }),
      onStart: () => setFailure(undefined),
      onSuccess: (reference) => {
        if (reference === undefined) return;
        const constraint = mediaConstraintRefusal(reference, label, node.declaration, copy);
        if (constraint !== undefined) {
          setFailure({ kind: 'constraint', sentence: constraint });
          return;
        }
        if (isArray) {
          // A list the session cannot answer for is not the list on screen: appending to the copy
          // this render holds would replace the items the record carries with the one just taken,
          // so nothing is written. The control has already painted its unreadable state, which is
          // the whole answer here. This read is live, not this render's `field`: an access answer
          // can turn while the capture is in flight, and the publish that states it has not
          // necessarily reached the render that started the capture.
          const current = latestMediaItems(form, latestField.current);
          if (current === undefined) return;
          if (array !== undefined) {
            // The engine appends the row it holds, so every row already in the list keeps the
            // identity it was keyed with and only the capture takes a new one; committing
            // `current + reference` instead would re-mint the survivors.
            const refusal = appendMediaRow(array.append, reference, copy);
            if (refusal !== undefined) setFailure(refusal);
            return;
          }
          // The appended row needs a key, and the rows on screen keep theirs only if the list about
          // to be committed is the one they were keyed for.
          if (sameWireValue(current, items)) unaddressed.expectAppend(reference);
          write([...current, reference]);
        } else {
          write(reference);
        }
      },
      onError: (error: unknown) => setFailure(mediaFailureOf(error, copy)),
      onUnavailable: () => setFailure({ kind: 'failed', sentence: copy.mediaFailed() }),
    });
  };

  return (
    <>
      {isArray ? (
        <MediaRowListCore
          field={field}
          items={items}
          write={write}
          styles={styles}
          copy={copy}
          canRemove={canCapture}
          unaddressed={unaddressed}
          {...(array === undefined ? {} : { array })}
        />
      ) : (
        <MediaValue field={field} mediaSrc={mediaSrc} styles={styles} />
      )}
      {canCapture ? (
        <View style={styles.row}>
          <Pressable
            {...controlA11yProps(a11y.props, a11y)}
            ref={focusControlRef}
            accessibilityRole="button"
            accessibilityLabel={`${a11y.props.accessibilityLabel}: ${copy.attachMedia()}`}
            accessibilityState={{ disabled: pending }}
            aria-disabled={pending}
            disabled={pending}
            onPress={capture}
            style={styles.option}
          >
            <Text style={styles.body}>{copy.attachMedia()}</Text>
          </Pressable>
          {!isArray && hasValue ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.removeMedia(label)}
              onPress={() => write(null)}
              style={styles.option}
            >
              <Text style={styles.body}>{copy.removeMedia(label)}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {failure === undefined ? null : failure.kind === 'constraint' ? (
        <Text style={styles.danger} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {failure.sentence}
        </Text>
      ) : (
        <View accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.danger}>{failure.sentence}</Text>
          {failure.detail === undefined ? null : (
            <Text style={styles.danger}>{failure.detail}</Text>
          )}
        </View>
      )}
    </>
  );
}

/**
 * A scan that failed, and the host's own reason when it stated one.
 *
 * An empty object is a stated failure the host gave no reason for, which is not the same as no
 * failure at all.
 */
interface BarcodeFailure {
  readonly detail?: string;
}

/**
 * A barcode entry: the manual code, plus the host's scan action when the host has one.
 *
 * The text entry is the control, not a fallback: a device with no scanner, a denied camera or a
 * damaged label still leaves the reader a way to answer, and a host that supplies no `scanBarcode`
 * gets exactly that entry with no button to press. A host that can scan returns the decoded
 * string, and the adapter writes it through the same path a keystroke uses.
 *
 * The scan is host code on the other side of a boundary, so a synchronous throw and a rejected
 * promise are the same failure, and neither may escape a press handler unhandled. The shared
 * capture request suppresses a second trigger while one scan is in flight, and a settlement after
 * a newer manual edit cannot replace that answer or its recovery.
 */
export function BarcodeEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const { scanBarcode } = useHostActions();
  const copy = useHostCopy();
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
    createController: createHostAbortController,
  });
  const scanning = captureRequest.pending;
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const failureId = `${field.a11y.errorId}-barcode`;
  const failureText =
    failure === undefined ? undefined : joinTokens(copy.barcodeFailed(), failure.detail);
  const mergedHint = joinTokens(a11y.errorHint, failureText);
  const mergedDescribedBy = joinTokens(
    a11y.describedBy,
    failure === undefined ? undefined : failureId,
  );
  const controlA11y = controlA11yProps(a11y.props, {
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    invalid: a11y.invalid === true || failure !== undefined,
  });
  // A scan is a write, so it is offered only where a write would be accepted: not on a computed
  // binding, a read-only or disabled one, or a value the record withholds from replacement.
  const canScan = scanBarcode !== undefined && field.mayWrite;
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
      onSuccess: (scanned) => {
        // A newer manual answer owns the field, so neither this value nor its failure may replace
        // what the reader has since typed.
        if (editVersion !== manualEditVersion.current) return;
        // The host is a runtime boundary too: JavaScript can answer outside the promise's type.
        // Only a string is a decoded code, and in particular `null` must not become the authored
        // empty value; anything else is a failed scan rather than a decode to commit.
        if (typeof scanned !== 'string') {
          if (scanned !== undefined) setFailure({});
          return;
        }
        // A cancel keeps the code the reader already has; only a decode replaces it.
        if (scanned === '') return;
        write(scanned);
        setFailure(undefined);
      },
      onError: (error: unknown) => {
        if (editVersion !== manualEditVersion.current) return;
        const detail = error instanceof Error && error.message !== '' ? error.message : undefined;
        setFailure(detail === undefined ? {} : { detail });
      },
      // A device that cannot cancel a scan must not open one: state the localized refusal.
      onUnavailable: () => setFailure({}),
    });
  };
  return (
    <>
      <View style={styles.row}>
        <TextInput
          {...controlA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          editable={field.mayWrite}
          keyboardType={node.hints.native.keyboardType}
          textContentType={node.hints.native.textContentType}
          // A decoded code is exact text: the platform may neither capitalise nor correct it.
          autoCapitalize="none"
          autoCorrect={false}
          {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
          value={typeof field.value === 'string' ? field.value : ''}
          onChangeText={(text) => {
            manualEditVersion.current += 1;
            // Typing is the manual path the failure sentence points at, so an accepted edit
            // retires it rather than leaving the reader told to do what they just did.
            write(text === '' ? null : text);
            setFailure(undefined);
          }}
          onBlur={field.onBlur}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => focusNext()}
          ref={setInputRef}
        />
        {canScan ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.scanBarcode(label)}
            accessibilityState={{ disabled: scanning, busy: scanning }}
            aria-disabled={scanning}
            aria-busy={scanning}
            disabled={scanning}
            onPress={scan}
            style={styles.option}
          >
            <Text style={styles.body}>{copy.scanBarcode(label)}</Text>
          </Pressable>
        ) : null}
      </View>
      {canScan ? (
        // The node stays mounted so the pending sentence is announced: a live region that
        // arrives together with its text is silent in some readers.
        <Text
          style={styles.description}
          accessibilityLiveRegion="polite"
          testID={`barcode-scanning:${node.fieldId}:${String(rowKey ?? '')}`}
        >
          {scanning ? copy.barcodeScanning() : ''}
        </Text>
      ) : null}
      {failure === undefined ? null : (
        <View
          accessibilityRole="alert"
          // `alert` alone is not a live region on a device: Android and iOS announce an update
          // only from `accessibilityLiveRegion`, so a failed scan would arrive silently.
          accessibilityLiveRegion="assertive"
          nativeID={failureId}
          testID={`barcode-failure:${node.fieldId}:${String(rowKey ?? '')}`}
        >
          <Text style={styles.danger}>{copy.barcodeFailed()}</Text>
          {failure.detail === undefined ? null : (
            <Text style={styles.danger}>{failure.detail}</Text>
          )}
        </View>
      )}
    </>
  );
}

/** Converts a granted host position into the canonical closed coordinate record, or `undefined`. */
function canonicalPositionOf(
  reading: Extract<HostPositionResult, { readonly outcome: 'granted' }>,
): WireRecord | undefined {
  if (!Number.isFinite(reading.latitude) || !Number.isFinite(reading.longitude)) return undefined;
  if (reading.latitude < -90 || reading.latitude > 90) return undefined;
  if (reading.longitude < -180 || reading.longitude > 180) return undefined;
  if (
    reading.accuracy !== undefined &&
    (!Number.isFinite(reading.accuracy) || reading.accuracy < 0)
  ) {
    return undefined;
  }
  try {
    const latitude = canonicalDecimal(new AxiomDecimal(reading.latitude));
    const longitude = canonicalDecimal(new AxiomDecimal(reading.longitude));
    const accuracy =
      reading.accuracy === undefined
        ? undefined
        : canonicalDecimal(new AxiomDecimal(reading.accuracy));
    return {
      latitude,
      longitude,
      ...(accuracy === undefined ? {} : { accuracy }),
    };
  } catch {
    return undefined;
  }
}

const LATITUDE_LOW = '-90';
const LATITUDE_HIGH = '90';
const LONGITUDE_LOW = '-180';
const LONGITUDE_HIGH = '180';

interface CoordinateDraft {
  readonly latitude: string;
  readonly longitude: string;
}

interface ScopedCoordinateDraft {
  readonly key: string;
  readonly sessionWriter: FieldProps['setValue'];
  readonly baseValue: WireValue | undefined;
  readonly draft: CoordinateDraft;
  readonly blurred: boolean;
}

const BLANK_COORDINATE: CoordinateDraft = Object.freeze({ latitude: '', longitude: '' });

function coordinateDraftOf(value: WireValue | undefined): CoordinateDraft {
  if (!isRecord(value)) return BLANK_COORDINATE;
  const latitude = value['latitude'];
  const longitude = value['longitude'];
  return {
    latitude: typeof latitude === 'string' ? latitude : '',
    longitude: typeof longitude === 'string' ? longitude : '',
  };
}

/** One manual latitude or longitude input registered with the enclosing form's focus chain. */
function CoordinateMemberInput({
  fieldId,
  rowKey,
  member,
  subOrder,
  memberLabel,
  accessibleLabel,
  rangeHint,
  value,
  refusal,
  refusalId,
  a11y,
  styles,
  activeTheme,
  editable,
  onChange,
  onBlur,
}: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly member: 'latitude' | 'longitude';
  readonly subOrder: number;
  readonly memberLabel: string;
  readonly accessibleLabel: string;
  readonly rangeHint: string;
  readonly value: string;
  readonly refusal: string | undefined;
  readonly refusalId: string;
  readonly a11y: EntryA11y;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly editable: boolean;
  readonly onChange: (text: string) => void;
  readonly onBlur: () => void;
}): ReactElement {
  const { setInputRef, focusNext } = useInputChain(`${fieldId}:${member}`, rowKey, subOrder);
  const mergedHint = joinTokens(a11y.errorHint, refusal);
  const mergedDescribedBy = joinTokens(
    a11y.describedBy,
    refusal === undefined ? undefined : refusalId,
  );
  const inputA11y = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: accessibleLabel,
    },
    {
      ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
      ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
      ...(a11y.invalid === true || refusal !== undefined ? { invalid: true } : {}),
    },
  );
  return (
    <View style={styles.stack}>
      <Text style={styles.label}>{memberLabel}</Text>
      <TextInput
        {...inputA11y}
        style={styles.input}
        placeholderTextColor={activeTheme.color.muted}
        placeholder={rangeHint}
        editable={editable}
        keyboardType="numbers-and-punctuation"
        autoCapitalize="none"
        autoCorrect={false}
        testID={
          rowKey === undefined
            ? `coordinate:${fieldId}:${member}`
            : `coordinate:${fieldId}:${String(rowKey)}:${member}`
        }
        value={value}
        onChangeText={onChange}
        onBlur={onBlur}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => focusNext()}
        ref={setInputRef}
      />
      {refusal === undefined ? null : (
        <Text style={styles.danger} nativeID={refusalId} accessibilityLiveRegion="polite">
          {refusal}
        </Text>
      )}
    </View>
  );
}

/**
 * A geographic coordinate control with manual latitude/longitude inputs, an optional host GPS
 * capture trigger, and a clear action whenever a coordinate is recorded.
 *
 * Manual latitude and longitude entry is always available on writable fields so a reader on a
 * device without location services or with denied permission can still complete the record.
 */
export function PositionEntry({
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  translate,
}: {
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const { capturePosition } = useHostActions();
  const copy = useHostCopy();
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [scopedDraft, setScopedDraft] = useState<ScopedCoordinateDraft | undefined>(undefined);
  const manualEditVersion = useRef(0);
  const captureRequest = useCaptureRequest({
    writer: field.setValue,
    retire: () => {
      // A fix that belonged to the replaced session describes a point the reader has not edited,
      // so it may neither write nor announce a capture over the fresh record.
      manualEditVersion.current += 1;
      setFailure(undefined);
      setScopedDraft(undefined);
    },
    createController: createHostAbortController,
  });
  const { pending } = captureRequest;
  const label = translate(field.descriptor.labelKey ?? field.fieldId);

  if (!field.mayWrite) return <ReadOnlyValue field={field} styles={styles} />;

  const published = coordinateDraftOf(field.value);
  const activeDraft =
    scopedDraft !== undefined &&
    scopedDraft.key === field.renderKey &&
    scopedDraft.sessionWriter === field.setValue &&
    sameWireValue(scopedDraft.baseValue, field.value)
      ? scopedDraft
      : undefined;
  const shown = activeDraft?.draft ?? published;
  const blurred = activeDraft?.blurred === true;
  const latLabel = copy.coordinateLatitude();
  const lngLabel = copy.coordinateLongitude();
  const latParse = parseCoordinateMember(shown.latitude, LATITUDE_LOW, LATITUDE_HIGH);
  const lngParse = parseCoordinateMember(shown.longitude, LONGITUDE_LOW, LONGITUDE_HIGH);
  const latRefusal =
    latParse.kind === 'range'
      ? copy.coordinateOutOfRange(latLabel, LATITUDE_LOW, LATITUDE_HIGH)
      : latParse.kind === 'invalid' || (latParse.kind === 'partial' && blurred)
        ? copy.coordinateNotDecimal(latLabel)
        : undefined;
  const lngRefusal =
    lngParse.kind === 'range'
      ? copy.coordinateOutOfRange(lngLabel, LONGITUDE_LOW, LONGITUDE_HIGH)
      : lngParse.kind === 'invalid' || (lngParse.kind === 'partial' && blurred)
        ? copy.coordinateNotDecimal(lngLabel)
        : undefined;
  const hasRecordedValue =
    isRecord(field.value) &&
    typeof field.value['latitude'] === 'string' &&
    typeof field.value['longitude'] === 'string';

  const changeMember = (member: 'latitude' | 'longitude', text: string): void => {
    manualEditVersion.current += 1;
    const next: CoordinateDraft = { ...shown, [member]: text };
    const nextLat = parseCoordinateMember(next.latitude, LATITUDE_LOW, LATITUDE_HIGH);
    const nextLng = parseCoordinateMember(next.longitude, LONGITUDE_LOW, LONGITUDE_HIGH);
    if (nextLat.kind === 'value' && nextLng.kind === 'value') {
      const record: WireRecord = { latitude: nextLat.value, longitude: nextLng.value };
      setFailure(undefined);
      setScopedDraft({
        key: field.renderKey,
        sessionWriter: field.setValue,
        baseValue: record,
        draft: next,
        blurred: false,
      });
      if (!sameWireValue(record, field.value)) write(record);
      return;
    }
    if (nextLat.kind === 'empty' && nextLng.kind === 'empty') {
      setScopedDraft(undefined);
      if (hasRecordedValue) write(null);
      return;
    }
    if (hasRecordedValue) {
      // Clear a previously complete coordinate when either member becomes incomplete so the
      // committed record and the inputs on screen stay in agreement, matching AddressEntry.
      setScopedDraft({
        key: field.renderKey,
        sessionWriter: field.setValue,
        baseValue: null,
        draft: next,
        blurred: false,
      });
      write(null);
      return;
    }
    setScopedDraft({
      key: field.renderKey,
      sessionWriter: field.setValue,
      baseValue: field.value,
      draft: next,
      blurred: false,
    });
  };

  const blurMember = (): void => {
    if (latParse.kind === 'value' && lngParse.kind === 'value') {
      setScopedDraft(undefined);
    } else if (activeDraft !== undefined) {
      setScopedDraft({ ...activeDraft, blurred: true });
    }
    field.onBlur();
  };

  const clearPosition = (): void => {
    manualEditVersion.current += 1;
    setFailure(undefined);
    setScopedDraft(undefined);
    write(null);
  };

  const fail = (sentence: string, editVersion: number): void => {
    if (editVersion !== manualEditVersion.current) return;
    setFailure(sentence);
  };
  const settle = (result: HostPositionResult, editVersion: number): void => {
    if (editVersion !== manualEditVersion.current) return;
    switch (result.outcome) {
      case 'granted': {
        const record = canonicalPositionOf(result);
        if (record === undefined) {
          setFailure(copy.positionInvalidReading());
          return;
        }
        setFailure(undefined);
        setScopedDraft(undefined);
        write(record);
        return;
      }
      case 'denied':
        setFailure(copy.positionDenied());
        return;
      case 'unavailable':
        setFailure(copy.positionUnavailable());
        return;
      case 'timed-out':
        setFailure(copy.positionTimedOut());
        return;
      default:
        return assertNever(result);
    }
  };

  const capture = (): void => {
    if (capturePosition === undefined) return;
    const editVersion = manualEditVersion.current;
    captureRequest.start({
      invoke: (signal) =>
        capturePosition(field.fieldId, {
          label,
          ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
          signal,
        }),
      onStart: () => setFailure(undefined),
      onSuccess: (result) => settle(result, editVersion),
      onError: () => fail(copy.positionFailed(), editVersion),
      // A device that cannot cancel a position request must not open one.
      onUnavailable: () => setFailure(copy.positionFailed()),
    });
  };

  const memberAccessibleLabel = (memberName: string): string =>
    field.a11y.required
      ? `${label}: ${memberName} (${copy.requiredMarker()})`
      : `${label}: ${memberName}`;

  return (
    <View style={styles.stack}>
      {hasRecordedValue ? <ReadOnlyValue field={field} styles={styles} /> : null}
      <Text style={styles.description}>
        {capturePosition === undefined ? copy.positionManualHint() : copy.positionIdleHint()}
      </Text>
      <CoordinateMemberInput
        fieldId={field.fieldId}
        {...(rowKey === undefined ? {} : { rowKey })}
        member="latitude"
        subOrder={0}
        memberLabel={latLabel}
        accessibleLabel={memberAccessibleLabel(latLabel)}
        rangeHint={copy.coordinateRange(LATITUDE_LOW, LATITUDE_HIGH)}
        value={shown.latitude}
        refusal={latRefusal}
        refusalId={`${field.a11y.errorId}-latitude`}
        a11y={a11y}
        styles={styles}
        activeTheme={activeTheme}
        editable={field.mayWrite}
        onChange={(text) => changeMember('latitude', text)}
        onBlur={blurMember}
      />
      <CoordinateMemberInput
        fieldId={field.fieldId}
        {...(rowKey === undefined ? {} : { rowKey })}
        member="longitude"
        subOrder={1}
        memberLabel={lngLabel}
        accessibleLabel={memberAccessibleLabel(lngLabel)}
        rangeHint={copy.coordinateRange(LONGITUDE_LOW, LONGITUDE_HIGH)}
        value={shown.longitude}
        refusal={lngRefusal}
        refusalId={`${field.a11y.errorId}-longitude`}
        a11y={a11y}
        styles={styles}
        activeTheme={activeTheme}
        editable={field.mayWrite}
        onChange={(text) => changeMember('longitude', text)}
        onBlur={blurMember}
      />
      {capturePosition !== undefined || hasRecordedValue ? (
        <View style={styles.row}>
          {capturePosition === undefined ? null : (
            <Pressable
              {...controlA11yProps(a11y.props, a11y)}
              accessibilityRole="button"
              accessibilityLabel={copy.positionCapture(a11y.props.accessibilityLabel)}
              accessibilityState={{ disabled: pending, busy: pending }}
              aria-disabled={pending}
              aria-busy={pending}
              disabled={pending}
              onPress={capture}
              style={styles.option}
            >
              <Text style={styles.body}>
                {pending ? copy.positionRequesting() : copy.positionCapture(label)}
              </Text>
            </Pressable>
          )}
          {hasRecordedValue ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.positionClear(label)}
              onPress={clearPosition}
              style={styles.option}
            >
              <Text style={styles.body}>{copy.positionClear(label)}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {failure === undefined ? null : (
        <Text style={styles.danger} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {failure}
        </Text>
      )}
    </View>
  );
}
