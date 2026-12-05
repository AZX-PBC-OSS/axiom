import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import type { AsyncOptionList } from '@azx-pbc/axiom-react';

/**
 * The action that asks a paginated domain for its next page.
 *
 * A page list is bounded and cancellable, so the consumer advances it: the reader asks, the
 * machine loads one more page and the control re-reads the merged domain, including the
 * availability answers the new page carries. The action stays painted while a page is in flight,
 * so the keyboard rests on it across the load, and a press while one is loading is the machine's
 * to refuse rather than a second request.
 *
 * `label` is the caller's sentence: a choice list and a schedule ask in their own words while the
 * paging contract, including the keyboard hand-off, stays one implementation.
 *
 * `controlId` is the id of whichever affordance the domain is painted through. A press that
 * finishes the domain removes the action it was pressed on, and the reader's keyboard has to land
 * on that control rather than on `<body>`.
 */
export function OptionsMore({
  pages,
  controlId,
  label,
  onLeave,
}: {
  readonly pages: AsyncOptionList;
  readonly controlId: string;
  readonly label: string;
  /** Moves focus from the paging action, naming where it went. */
  readonly onLeave?: (destination: EventTarget | null) => void;
}): ReactElement | null {
  const [asked, setAsked] = useState(false);
  const complete = !pages.loading && !pages.hasMore;
  useEffect(() => {
    if (!asked || !complete) return;
    // The action that was pressed is gone, and the domain may have published an availability
    // answer that replaces the affordance in a later commit, so the keyboard is handed over once
    // both have settled. A reader who moved on during the load keeps where they went.
    const handoff = setTimeout(() => {
      setAsked(false);
      if (document.activeElement === null || document.activeElement === document.body) {
        document.getElementById(controlId)?.focus();
      }
    }, 0);
    return () => {
      clearTimeout(handoff);
    };
  }, [asked, complete, controlId]);
  if (!pages.readable || !pages.hasMore || pages.error !== undefined) return null;
  return (
    <div
      className="ax-actions"
      data-options-more={controlId}
      onBlur={(event) => onLeave?.(event.relatedTarget)}
    >
      <button
        type="button"
        className="ax-button ax-button--secondary"
        aria-busy={pages.loading ? true : undefined}
        onClick={() => {
          setAsked(true);
          pages.loadMore();
        }}
      >
        {label}
      </button>
    </div>
  );
}
