import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { LayoutNodeView } from '@azx-pbc/axiom-runtime';
import type { LayoutSlice } from './store/layout.js';
import type { MessageFormatter } from './store/messages.js';
import { useFormSession } from './useField.js';

/**
 * The form's layout chrome: visible sections, their resolved titles and summary readouts.
 *
 * The array is identity-stable: an edit that moves no visibility, message or readout returns
 * the object a consumer already rendered, so five unrelated keystrokes do not re-render the
 * chrome around the form. Visibility fails open in the presentation channel, so chrome a
 * record cannot decide stays visible rather than disappearing.
 */
export function useLayout(): readonly LayoutNodeView[] {
  const { store, candidate } = useFormSession('useLayout');
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribeLayout(onStoreChange),
    [store],
  );
  const getSnapshot = useCallback(
    (): readonly LayoutNodeView[] =>
      store.layoutViews(store.isCurrentCandidate(candidate) ? candidate : undefined),
    [store, candidate],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * One layout node's slice: its visibility, the resolved text, its readouts and the error facts
 * a collapsed container needs.
 *
 * `access` is the meet of the member fields' resolved answers, so a section's badge and the
 * controls inside it cannot disagree. The errors are the visible, blocking ones: a failure the
 * host may not show is not one an accordion badge can name.
 *
 * `text` is the artifact's default-locale rendering. A host with another locale, or with the
 * display port a structured argument needs, passes its formatter from `useFormatMessage`; the
 * slice then states the same message `renderLayout`'s `translate` does. `messageKey` and
 * `messageParams` stay on the slice for a host that formats outside the hook.
 */
export function useLayoutNode(nodeId: string, format?: MessageFormatter): LayoutSlice {
  const { store, candidate } = useFormSession('useLayoutNode');
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribeLayout(onStoreChange),
    [store],
  );
  const getSnapshot = useCallback(
    (): LayoutSlice =>
      store.layoutNode(store.isCurrentCandidate(candidate) ? candidate : undefined, nodeId),
    [store, candidate, nodeId],
  );
  return useTranslated(useSyncExternalStore(subscribe, getSnapshot, getSnapshot), format);
}

/** One layout section's slice, by the anchor its `sectionId` states. */
export function useSection(sectionId: string, format?: MessageFormatter): LayoutSlice {
  const { store, candidate } = useFormSession('useSection');
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribeLayout(onStoreChange),
    [store],
  );
  const getSnapshot = useCallback(
    (): LayoutSlice =>
      store.layoutSection(store.isCurrentCandidate(candidate) ? candidate : undefined, sectionId),
    [store, candidate, sectionId],
  );
  return useTranslated(useSyncExternalStore(subscribe, getSnapshot, getSnapshot), format);
}

/**
 * The slice with `text` rendered by the host's formatter, or the slice itself when it already
 * states the same text.
 *
 * The result is memoised on the committed slice and the formatter: a formatter is normally
 * `useFormatMessage`'s stable answer, so an unrelated publish keeps the identity a consumer
 * already rendered.
 */
function useTranslated(slice: LayoutSlice, format: MessageFormatter | undefined): LayoutSlice {
  return useMemo(() => {
    if (format === undefined || slice.messageKey === undefined) return slice;
    const text = format(slice.messageKey, slice.messageParams);
    return text === slice.text ? slice : { ...slice, text };
  }, [slice, format]);
}
