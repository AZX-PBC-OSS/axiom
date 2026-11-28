import { useSyncExternalStore } from 'react';

/**
 * The shell's narrow breakpoint, as a subscription.
 *
 * The 200px tray is a column above 900px and is not rendered below it: the rail needs the whole
 * width there, and a hidden-but-mounted tray is still a region a shell measurement can find. A
 * CSS `display: none` cannot remove the node, so the application asks the same question the media
 * query asks and decides whether the column exists at all.
 *
 * `matchMedia` is absent under jsdom, which is the desktop answer the component tests render.
 */
const COMPACT_QUERY = '(max-width: 900px)';

/** The live query, or `undefined` where the environment has no media queries. */
function compactQuery(): MediaQueryList | undefined {
  return globalThis.matchMedia?.(COMPACT_QUERY);
}

/** Re-render on the breakpoint crossing; nothing to release where media queries are absent. */
function subscribe(onChange: () => void): () => void {
  const query = compactQuery();
  if (query === undefined) return () => {};
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** The current answer, read fresh so a change between renders cannot be missed. */
function snapshot(): boolean {
  return compactQuery()?.matches ?? false;
}

/** Whether the shell is below the three-column breakpoint. */
export function useCompactShell(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
