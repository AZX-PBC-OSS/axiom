import type { ReactNode } from 'react';
import type { ReactElement } from 'react';
import { SectionHeader } from '../ui/SectionHeader.js';
import { sectionAnchorId } from '../studio/navigation.js';
import type { StudioSection } from '../studio/navigation.js';

/**
 * One tab's page: the single scroll container for every section that is not the structure editor.
 *
 * The tab strip is the navigation, so a page has no drawer and no second scroller. Its heading is
 * the kit's section header — the same eyebrow, title and description a panel inside it reads — and
 * the page's own anchor is what a diagnostic jump focuses.
 */

export interface PageFrameProps {
  readonly section: StudioSection;
  readonly title: string;
  readonly eyebrow?: string | undefined;
  readonly description?: string | undefined;
  readonly actions?: ReactNode;
  /** A page-level notice, such as the draft refusal, printed above the heading. */
  readonly notice?: ReactNode;
  readonly developer?: boolean;
  readonly children: ReactNode;
}

/** One page in the tab strip. */
export function PageFrame(props: PageFrameProps): ReactElement {
  return (
    <div
      className="studio-page"
      id={sectionAnchorId(props.section)}
      tabIndex={-1}
      data-scroll-container
      data-region="page"
      data-page={props.section}
      aria-labelledby={`${sectionAnchorId(props.section)}-title`}
      {...(props.developer === true ? { 'data-developer-surface': '' } : {})}
    >
      <div className="studio-page__inner">
        {props.notice}
        <SectionHeader
          headingId={`${sectionAnchorId(props.section)}-title`}
          title={props.title}
          {...(props.eyebrow === undefined ? {} : { eyebrow: props.eyebrow })}
          {...(props.description === undefined ? {} : { description: props.description })}
          {...(props.actions === undefined ? {} : { actions: props.actions })}
        />
        {props.children}
      </div>
    </div>
  );
}
