import { useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { OptionPageSizeContext } from './option-page-size-context.js';
import { asyncOptionListOf, resolveOptionPageSize } from './store/option-pages.js';
import type { AsyncOptionList, OptionControls } from './store/option-pages.js';
import { useFormSession } from './useField.js';

/** Pages a picker requests when the host states none; a bounded page, never the whole domain. */
export const DEFAULT_OPTION_PAGE_SIZE = 50;

/**
 * A host-loaded option domain for one field or one row of an array, `[MODEL-3.1.8]`.
 *
 * The pages are keyed by the basis the artifact declares — the source, the current values of
 * its `dependsOn` fields, the session context roots, record date and access version, plus the
 * binding's row identity, so editing one row's dependency loads that row and no sibling, and a
 * reorder loads nothing. A change to any member of the basis starts exactly one load through the same
 * path a manual `reload` takes. The reader's search text is the one key `search` owns: it is
 * published at the edit, drops the pages it narrows, and asks the loader once the text settles.
 *
 * `hasMore` describes the current query's cursor, while `domainComplete` describes the basis's
 * accumulated `offered` evidence. An unfiltered terminal page proves the domain complete;
 * filtered search pages never prove it by inference, and an explicit `domainComplete: true` on
 * a filtered page the host returned whole does. A held value absent from an incomplete domain is
 * unanswered evidence rather than a refusal, so eligibility is not this hook's answer: the
 * selected value's `invalidValue` is derived once by the session from the loaded domain.
 *
 * Staleness has one answer: beginning a request cancels the previous signal, so a response
 * that arrives after a newer request began — or after unmount — commits nothing on either the
 * resolve or the reject arm.
 */
export function useAsyncOptions(
  fieldId: string,
  rowKey?: string | number,
  pageSize?: number,
): AsyncOptionList {
  const { store } = useFormSession('useAsyncOptions');
  const providerPageSize = useContext(OptionPageSizeContext);
  const sourceId = store.optionSourceId(fieldId, rowKey);
  const effectivePageSize = resolveOptionPageSize(
    pageSize,
    providerPageSize,
    sourceId,
    DEFAULT_OPTION_PAGE_SIZE,
  );
  // The controls one list is handed, created once per binding without touching the store:
  // the memo only closes over the binding, so no render assigns into the store and every
  // render reads one identity. The live entry controls resolve when the host calls
  // load-more or reload — before the retain effect runs there is no entry, so those calls
  // no-op through the same guards a held list would answer with.
  const controls = useMemo(
    (): OptionControls => ({
      loadMore: (): void => {
        store.optionControls(fieldId, rowKey).loadMore();
      },
      reload: (): void => {
        store.optionControls(fieldId, rowKey).reload();
      },
      search: (query: string): void => {
        store.searchOptions(fieldId, rowKey, query);
      },
    }),
    [store, fieldId, rowKey],
  );
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => {
      // Every value the page key depends on wakes this consumer, so a dependency change
      // re-renders the picker even when no page has arrived yet. The record date and the
      // access version are in the same key and belong to no binding, so the session states
      // their move separately.
      const releases = store
        .optionDependencyRefs(fieldId, rowKey)
        .map((ref) => store.subscribe(ref.fieldId, ref.rowKey, onStoreChange));
      releases.push(store.subscribeOptionBasis(onStoreChange));
      releases.push(store.subscribeOptionPages(onStoreChange));
      return (): void => {
        for (const release of releases) release();
      };
    },
    [store, fieldId, rowKey],
  );
  // The snapshot reads the basis itself rather than closing over the render's copy: a
  // subscription notification must be able to answer with the basis that moved, and a captured
  // one would return the object it already handed to React and bail out of the re-render.
  const getSnapshot = useCallback((): AsyncOptionList => {
    const basis = store.optionBasis(fieldId, rowKey);
    return asyncOptionListOf(
      store.optionState(fieldId, rowKey),
      controls,
      basis.signature,
      basis.readable,
      basis.dependsOn,
    );
  }, [store, fieldId, rowKey, controls]);
  const list = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => store.retainOptions(fieldId, rowKey), [store, fieldId, rowKey]);
  useEffect(() => {
    // Every committed picker render ensures the current basis. The page machine no-ops while it
    // holds, so page/loading renders do not start another request.
    store.ensureOptions(fieldId, rowKey, effectivePageSize);
  });
  return list;
}
