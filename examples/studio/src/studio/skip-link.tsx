import type { ReactElement } from 'react';
import { useStudioCopy } from '../copy.js';

/**
 * The keyboard bypass, and the anchor it lands on.
 *
 * The studio opens on a masthead or a document bar, a settings disclosure and a tab strip before
 * any content, so the first thing a keyboard author reaches is the way past them. The link is an
 * anchor so it works without this handler, and the handler moves focus to the region because a
 * fragment only moves the sequential-focus start point in some engines: the author would land
 * nowhere a screen reader names. Taking the default away also keeps the address bar free of a
 * `#main-content` that outlives the visit.
 */

/** The one id the link's href and the region it lands on both state. */
export const MAIN_CONTENT_ID = 'main-content';

export function SkipLink(): ReactElement {
  const copy = useStudioCopy();
  return (
    <a
      className="studio-skip-link"
      href={`#${MAIN_CONTENT_ID}`}
      onClick={(event) => {
        const target = globalThis.document.getElementById(MAIN_CONTENT_ID);
        if (target === null) return;
        event.preventDefault();
        target.focus();
      }}
    >
      {copy.skipToContent}
    </a>
  );
}
