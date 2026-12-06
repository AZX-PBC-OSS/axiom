/**
 * The address bar, as the one owner of this page's query state.
 *
 * A view change (a tab, a width) and a navigation (a fixture) both mutate the query that is
 * already there rather than rebuilding it from React props. Props are the values the page
 * mounted with; the query is the live page, including a principal the reader switched to and a
 * receipt the server sealed after mount. A writer that rebuilt the whole string would restore
 * the mount-time values over those facts.
 */

/** The current address with the query updated by `update`, and no empty `?` when it is empty. */
export function queryAddress(update: (query: URLSearchParams) => void): string {
  const query = new URLSearchParams(window.location.search);
  update(query);
  const search = query.toString();
  return search === '' ? window.location.pathname : `${window.location.pathname}?${search}`;
}

/**
 * Writes one page state back to the address bar without adding a history entry.
 *
 * The current history state is preserved: replacing the URL is a new view of the same page, so
 * the entry Back returns to is unchanged.
 */
export function replaceQuery(update: (query: URLSearchParams) => void): void {
  try {
    window.history.replaceState(window.history.state, '', queryAddress(update));
  } catch {
    // Sandboxed origins can refuse history updates; React state remains authoritative.
  }
}
