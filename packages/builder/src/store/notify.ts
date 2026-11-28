/**
 * Tells every listener that a committed state moved, then reports the listeners that threw.
 *
 * A commit has already landed when this runs, so stopping at the first throw would leave every
 * later subscriber rendering a stale draft it has no way to notice: the store's whole notification
 * surface is `subscribe`, and a host's render exception is reachable input rather than a reason to
 * starve its siblings. The errors are not swallowed either: one listener's throw is rethrown as
 * itself, several are one `AggregateError`, so the host can report what its own listeners did.
 */
export function notifyAll(listeners: Iterable<() => void>): void {
  const failures: unknown[] = [];
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 0) return;
  throw failures.length === 1
    ? failures[0]
    : new AggregateError(failures, `${String(failures.length)} subscribers threw`);
}
