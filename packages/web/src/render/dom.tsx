import {
  deriveIssueItems,
  fieldDomId,
  FormErrorBoundary,
  freeNaturalKey,
  renderDisplayText,
  renderErrorDetail,
  renderErrorSummary,
  renderFieldText,
  renderLayout,
  renderRowName,
  renderValueText,
  useClaimVerdictAnnouncement,
  useField,
  useFieldStepMap,
  useFieldVisible,
  useFormFields,
  useHasHostRenderError,
  useIdPrefix,
  useFieldArray,
  useFormState,
  useLayout,
  useLayoutNode,
  useRevealCoordinator,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  RenderErrorInput,
  RenderErrorItem,
  RenderHeadingLevel,
  RenderNode,
  RenderRecordNode,
  RenderRecordsNode,
  RenderTranslate,
  RowRef,
  ValueDisplay,
  WizardStep,
} from '@azx-pbc/axiom-react';
import { directionOf, fieldKey } from '@azx-pbc/axiom-runtime';
import type { CompiledField, FormBlocker, WireValue } from '@azx-pbc/axiom-runtime';
import type { FocusEvent, ReactElement, ReactNode, Ref } from 'react';
import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Control, ControlComponentsContext } from '../controls.js';
import type { ControlComponents } from '../controls.js';
import { useHostCopy } from '../copy.js';
import type { HostCopy } from '../copy.js';
import { valueDirection } from '../direction.js';
import { isTimeslotListValue, useValueDisplay } from '../display.js';
import { LocaleContext, useLocale } from '../host.js';
import { focusResolvedTarget } from './focus.js';
import { holdInvalidMarks, releaseInvalidMarks } from './invalid-marks.js';
import { LayoutComponentsContext, useLayoutComponents } from './layout.js';
import type { LayoutComponents } from './layout.js';
import { WizardCheckpoints } from '../wizard-checkpoints.js';

/**
 * The DOM adapter: one node kind, one piece of semantic markup.
 *
 * A section and a group are landmark containers with a heading at the depth the tree states, a
 * control is a label bound to its input, a failure is text the input is described by, and the
 * summary of every blocking reason is an alert that takes focus after a refused submit. What is
 * painted is exactly the tree `renderLayout` produced; nothing here asks which document it is in.
 *
 * Every element carries an `.ax-*` hook, and every element id is prefixed with the session's own
 * prefix, so two forms over one artifact on one page cannot collide on a heading, a section body
 * or a records container. The hooks are documented in `theme/README.md`; the sheet that styles
 * them is `theme/base.css`.
 */

/** The suffix the summary's element id carries, after the session's own prefix. */
export const ERROR_SUMMARY_SUFFIX = 'error-summary';

/** Bubbling event that asks any collapsed ancestor section to expand and focus `targetId`. */
const REVEAL_TARGET_EVENT = 'ax-reveal-target';

interface RevealTargetDetail {
  readonly targetId: string;
  expanded: boolean;
}

function isRevealTargetDetail(value: unknown): value is RevealTargetDetail {
  return (
    typeof value === 'object' &&
    value !== null &&
    'targetId' in value &&
    typeof value.targetId === 'string' &&
    'expanded' in value &&
    typeof value.expanded === 'boolean'
  );
}

/**
 * Expands any collapsed ancestor sections around `targetId` and focuses it once visible.
 *
 * Returns `true` when the reveal was carried out: either a collapsed section expanded and owns the
 * focus that follows its own commit, or `targetId` itself took focus (directly, or through the
 * first focusable element inside a wrapper a host painted).
 */
function revealAndFocusTarget(targetId: string): boolean {
  const element = document.getElementById(targetId);
  if (element === null) return false;
  const detail: RevealTargetDetail = { targetId, expanded: false };
  element.dispatchEvent(new CustomEvent(REVEAL_TARGET_EVENT, { bubbles: true, detail }));
  if (detail.expanded) return true;
  return focusResolvedTarget(element);
}

/** Whether a wizard step may be navigated to directly from an error summary or reveal helper. */
function isReachableWizardStep(steps: readonly WizardStep[], targetStepId: string): boolean {
  const target = steps.find((step) => step.stepId === targetStepId);
  if (target === undefined) return false;
  if (target.status !== 'unvisited') return true;
  return steps.slice(0, target.index).every((step) => step.problemCount === 0);
}

/**
 * Reveals and focuses one form control by issue item or DOM element id, expanding collapsed
 * ancestor sections and navigating to reachable wizard steps when needed. Returns `true` when the
 * target was focused or a cross-step reveal was scheduled, and `false` otherwise.
 */
export type RevealTarget = (target: RenderErrorInput | string, stepId?: string) => boolean;

/**
 * Returns a session-scoped `RevealTarget` callback coordinated through `useRevealCoordinator()`.
 *
 * Handles same-step focus, collapsed section expansion, and cross-step wizard navigation across
 * both sibling mount orders (`<ErrorSummary /><RenderedForm />` and `<RenderedForm /><ErrorSummary />`)
 * as well as custom `LayoutComponents.step` implementations that do not mount the default
 * `StepView`. Clears its own pending request on unmount so teardown never leaves stale state.
 */
export function useRevealTarget(fields?: readonly CompiledField[]): RevealTarget {
  const idPrefix = useIdPrefix();
  const wizard = useWizard();
  const reveal = useRevealCoordinator();
  const stepByField = useFieldStepMap(fields);
  const requestedSequence = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (requestedSequence.current !== undefined) {
        reveal.clear(requestedSequence.current);
      }
    };
  }, [reveal]);

  useEffect(() => {
    if (wizard.stepId === undefined) return;
    const pending = reveal.peek(wizard.stepId);
    if (pending === undefined || pending.phase !== 'pending') return;
    if (revealAndFocusTarget(pending.targetId)) {
      // Mark handled rather than claiming so a sibling `StepView` whose effect runs later in the
      // same commit still sees the entry and suppresses its default step-heading focus.
      reveal.markHandled(wizard.stepId);
    }
  }, [wizard.stepId, reveal]);

  return useCallback(
    (target: RenderErrorInput | string, explicitStepId?: string): boolean => {
      const targetId =
        typeof target === 'string'
          ? target
          : (target.targetId ??
            (target.fieldId === undefined ? undefined : fieldDomId(idPrefix, target.fieldId)));
      if (targetId === undefined) return false;
      if (revealAndFocusTarget(targetId)) return true;
      const targetStepId =
        explicitStepId ??
        (typeof target === 'string'
          ? undefined
          : (target.stepId ??
            (target.fieldId === undefined ? undefined : stepByField.get(target.fieldId))));
      if (
        targetStepId !== undefined &&
        targetStepId !== wizard.stepId &&
        isReachableWizardStep(wizard.steps, targetStepId)
      ) {
        requestedSequence.current = reveal.request(targetStepId, targetId);
        wizard.setStepId(targetStepId);
        return true;
      }
      return false;
    },
    [idPrefix, stepByField, wizard, reveal],
  );
}

/** The heading level a container slot receives: the node's own when stated, else the enclosing level. */
function slotLevelOf(
  node: Exclude<RenderNode, { readonly kind: 'field' }>,
  enclosingLevel: RenderHeadingLevel,
): RenderHeadingLevel {
  switch (node.kind) {
    case 'section':
    case 'group':
    case 'step':
    case 'heading':
    case 'sop_block':
    case 'summary_card':
      return node.level;
    case 'wizard':
      return node.children[0]?.level ?? enclosingLevel;
    case 'record':
    case 'records':
    case 'callout':
    case 'divider':
    case 'error_summary':
      return enclosingLevel;
    default:
      return assertNeverNode(node);
  }
}

/** One structural element id, namespaced by the form session and the layout node that owns it. */
function structuralId(idPrefix: string, nodeId: string, suffix: string): string {
  return `${idPrefix}-${nodeId}${suffix}`;
}

/** The title a container announces, or `undefined` when it has nothing to announce. */
function titledOf(title: string | undefined): string | undefined {
  return title === undefined || title.trim() === '' ? undefined : title;
}

function heading(
  level: RenderHeadingLevel,
  id: string,
  children: ReactNode,
  focusRef?: Ref<HTMLHeadingElement>,
): ReactElement {
  // A step heading is focusable (`tabIndex -1`) so arriving at a step can move focus to its
  // title without putting every heading in the tab order.
  return createElement(
    `h${String(level)}`,
    focusRef === undefined ? { id } : { id, ref: focusRef, tabIndex: -1 },
    children,
  );
}

/** One render tree, painted. */
/** The width a form asks its container for. A number is rem; the three names are the scale. */
export type FormWidth = 'measure' | 'fill' | 'narrow' | number;

/** The `data-width` value and the one inline size a numeric width needs. */
function formWidthOf(width: FormWidth | undefined): {
  readonly dataWidth: string;
  readonly style: { readonly maxInlineSize: string } | undefined;
} {
  if (width === undefined) return { dataWidth: 'measure', style: undefined };
  if (typeof width === 'number') {
    return { dataWidth: 'custom', style: { maxInlineSize: `${String(width)}rem` } };
  }
  return { dataWidth: width, style: undefined };
}

export function LayoutTree({
  nodes,
  translate,
  width,
  components,
  layout,
  lang,
  direction,
}: {
  readonly nodes: readonly RenderNode[];
  readonly translate: RenderTranslate;
  /** The language the form's words are written in. */
  readonly lang?: string | undefined;
  /** The direction the form paints; a host outside `FormProvider` states it itself. */
  readonly direction?: 'ltr' | 'rtl' | undefined;
  /** The container width contract; `measure` when the host states none. */
  readonly width?: FormWidth | undefined;
  /** Host controls that replace a default entry; absent means every default. */
  readonly components?: ControlComponents | undefined;
  /** Host containers that replace a rendered container; absent means every default. */
  readonly layout?: LayoutComponents | undefined;
}): ReactElement {
  const sizing = formWidthOf(width);
  return (
    <ControlComponentsContext.Provider value={components}>
      <LayoutComponentsContext.Provider value={layout}>
        <div
          data-render-tree=""
          className="ax-form"
          data-width={sizing.dataWidth}
          // The form states the language and direction its words are written in; a nested
          // value's own run is isolated separately, so a Latin identifier inside an Arabic
          // sentence cannot reorder the sentence around it.
          {...(lang === undefined ? {} : { lang })}
          {...(direction === undefined ? {} : { dir: direction })}
          {...(sizing.style === undefined ? {} : { style: sizing.style })}
        >
          {nodes.map((node) => (
            <NodeView key={node.nodeId} node={node} translate={translate} enclosingLevel={2} />
          ))}
        </div>
      </LayoutComponentsContext.Provider>
    </ControlComponentsContext.Provider>
  );
}

function NodeView({
  node,
  translate,
  enclosingLevel,
}: {
  readonly node: RenderNode;
  readonly translate: RenderTranslate;
  /** The nearest enclosing heading level, used only by container slots whose node states none. */
  readonly enclosingLevel: RenderHeadingLevel;
}): ReactElement {
  const layoutComponents = useLayoutComponents();
  const idPrefix = useIdPrefix();
  if (node.kind !== 'field') {
    const Custom = layoutComponents?.[node.kind];
    if (Custom !== undefined) {
      // The default tree is the slot's `children`: a host returns it to keep the adapter's
      // markup, wraps it to add its own chrome, or ignores it to paint the node itself.
      return (
        <Custom node={node} translate={translate} level={slotLevelOf(node, enclosingLevel)}>
          {defaultNodeView(node, translate, idPrefix)}
        </Custom>
      );
    }
  }
  return defaultNodeView(node, translate, idPrefix);
}

/** The adapter's own markup for one node, before a host container slot gets a say. */
function defaultNodeView(
  node: RenderNode,
  translate: RenderTranslate,
  idPrefix: string,
): ReactElement {
  switch (node.kind) {
    case 'error_summary':
      return (
        <ErrorSummaryView
          items={node.items}
          failed={node.items.length > 0}
          summaryId={structuralId(idPrefix, ERROR_SUMMARY_SUFFIX, '')}
        />
      );
    case 'section':
    case 'group':
      return <SectionView node={node} translate={translate} />;
    case 'wizard':
      return <WizardView node={node} translate={translate} />;
    case 'step':
      return <StepView node={node} translate={translate} />;
    case 'field':
      return <Control node={node} translate={translate} />;
    case 'record':
      return <RecordView node={node} translate={translate} />;
    case 'records':
      return <RecordsView node={node} translate={translate} />;
    case 'heading':
      return (
        <header>
          {heading(node.level, structuralId(idPrefix, node.nodeId, '.title'), node.title)}
          {node.body === undefined ? null : <p>{node.body}</p>}
        </header>
      );
    case 'callout':
      return (
        <aside className="ax-callout" role="note" data-tone={node.tone}>
          {node.title === undefined ? null : <p>{node.title}</p>}
          <p>{node.body}</p>
        </aside>
      );
    case 'divider':
      return <hr />;
    case 'sop_block':
      return (
        <section className="ax-sop" aria-labelledby={structuralId(idPrefix, node.nodeId, '.title')}>
          {heading(node.level, structuralId(idPrefix, node.nodeId, '.title'), node.title)}
          {node.body === undefined ? null : <p>{node.body}</p>}
        </section>
      );
    case 'summary_card':
      return <SummaryView node={node} />;
    default:
      return assertNeverNode(node);
  }
}

/** A union arm the compiler proves unreachable. */
function assertNeverNode(value: never): never {
  throw new Error(`unreachable render node: ${JSON.stringify(value)}`);
}

function Children({
  nodes,
  translate,
  enclosingLevel,
}: {
  readonly nodes: readonly RenderNode[];
  readonly translate: RenderTranslate;
  /** The enclosing container's heading level, forwarded to non-heading container slots. */
  readonly enclosingLevel: RenderHeadingLevel;
}): ReactElement {
  return (
    <>
      {nodes.map((child) => (
        <div key={child.nodeId} className="axiom-grid-item" style={{ gridColumn: spanOf(child) }}>
          <NodeView node={child} translate={translate} enclosingLevel={enclosingLevel} />
        </div>
      ))}
    </>
  );
}

/**
 * How many of its parent's columns one node occupies.
 *
 * A control, a record group and a record list state their own `colSpan`; every other node is
 * chrome that spans the row, because a callout or a divider squeezed into one column of a
 * two-column section would read as part of the field beside it.
 */
function spanOf(node: RenderNode): string {
  switch (node.kind) {
    case 'field':
    case 'record':
    case 'records':
      return `span ${String(node.colSpan)}`;
    default:
      return '1 / -1';
  }
}

/**
 * A section or a group: a heading, an optional collapsed state with the failure count it hides,
 * and its children. The count is read by the toggle itself, so a failure appearing inside the
 * container repaints the toggle and not the controls it holds.
 *
 * A group may state no title at all, and a translated title may be empty. Neither is announced:
 * a heading with no name reads as a heading and says nothing, and a region labelled by one is an
 * unnamed landmark. The container is then a plain box, and the toggle names only its action.
 */
function SectionView({
  node,
  translate,
}: {
  readonly node: Extract<RenderNode, { kind: 'section' | 'group' }>;
  readonly translate: RenderTranslate;
}): ReactElement {
  const idPrefix = useIdPrefix();
  const [expanded, setExpanded] = useState(node.defaultExpanded ?? true);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const pendingReveal = useRef<string | undefined>(undefined);
  const bodyId = structuralId(idPrefix, node.nodeId, '.children');
  const titleId = structuralId(idPrefix, node.nodeId, '.title');
  const title = titledOf(node.title);
  const className = node.kind === 'section' ? 'ax-section' : 'ax-group';
  // Attach in layout phase so a collapsed section on a newly entered wizard step receives
  // `REVEAL_TARGET_EVENT` even when an earlier sibling's `useRevealTarget` effect runs first.
  useLayoutEffect(() => {
    if (!node.collapsible) return;
    const body = bodyRef.current;
    if (body === null) return;
    const onReveal = (event: Event): void => {
      if (!(event instanceof CustomEvent) || !isRevealTargetDetail(event.detail)) return;
      if (!body.hidden) return;
      event.detail.expanded = true;
      pendingReveal.current = event.detail.targetId;
      setExpanded(true);
    };
    body.addEventListener(REVEAL_TARGET_EVENT, onReveal);
    return () => {
      body.removeEventListener(REVEAL_TARGET_EVENT, onReveal);
    };
  }, [node.collapsible]);
  useEffect(() => {
    if (!expanded || pendingReveal.current === undefined) return;
    const targetId = pendingReveal.current;
    pendingReveal.current = undefined;
    const target = document.getElementById(targetId);
    if (target !== null && focusResolvedTarget(target)) return;
    // Expansion has already been reported as handled, so an empty target needs the same
    // announcement fallback here that the synchronous refusal path uses.
    document.getElementById(structuralId(idPrefix, ERROR_SUMMARY_SUFFIX, ''))?.focus();
  }, [expanded, idPrefix]);
  // `hidden` alone does not collapse this: the UA rule `[hidden] { display: none }` is a
  // presentational hint, and the inline `display` below outranks it. The two have to agree, or a
  // toggle that reports `aria-expanded="false"` leaves its section on screen.
  const collapsed = node.collapsible && !expanded;
  const body = (
    <div
      ref={bodyRef}
      id={bodyId}
      className="ax-grid"
      hidden={collapsed}
      style={{
        display: collapsed ? 'none' : 'grid',
        gridTemplateColumns: `repeat(${String(node.columns)}, minmax(0, 1fr))`,
      }}
    >
      <Children nodes={node.children} translate={translate} enclosingLevel={node.level} />
    </div>
  );
  const toggle = node.collapsible ? (
    <SectionToggle
      nodeId={node.nodeId}
      bodyId={bodyId}
      title={title}
      expanded={expanded}
      onToggle={() => setExpanded((open) => !open)}
    />
  ) : null;
  const contents = (
    <>
      {title === undefined ? null : heading(node.level, titleId, title)}
      {node.description === undefined ? null : <p className="ax-hint">{node.description}</p>}
      {toggle}
      {body}
    </>
  );
  return title === undefined ? (
    <div className={className} data-node={node.nodeId}>
      {contents}
    </div>
  ) : (
    <section className={className} aria-labelledby={titleId} data-node={node.nodeId}>
      {contents}
    </section>
  );
}

/**
 * The collapse toggle and the failure count it hides.
 *
 * It is the subscription, and it is a leaf: a failure appearing in the section repaints the
 * count and leaves the controls inside the section alone.
 */
function SectionToggle({
  nodeId,
  bodyId,
  title,
  expanded,
  onToggle,
}: {
  readonly nodeId: string;
  readonly bodyId: string;
  readonly title: string | undefined;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}): ReactElement {
  const slice = useLayoutNode(nodeId);
  const copy = useHostCopy();
  return (
    <button type="button" aria-expanded={expanded} aria-controls={bodyId} onClick={onToggle}>
      {copy.sectionToggle(title, expanded)}
      {slice.errorCount === 0 ? '' : ` (${String(slice.errorCount)})`}
    </button>
  );
}

/**
 * One wizard page at a time.
 *
 * The cursor is the session's, read through `useWizard`, so the renderer, the checkpoint bar
 * and any host footer share one step without a prop carrying it through the tree. A host that
 * gates its own navigation calls the same hook and reads the same cursor.
 */
function WizardView({
  node,
  translate,
}: {
  readonly node: Extract<RenderNode, { kind: 'wizard' }>;
  readonly translate: RenderTranslate;
}): ReactElement {
  const wizard = useWizard();
  const copy = useHostCopy();
  const current = node.children.find((step) => step.stepId === wizard.stepId) ?? node.children[0];
  const position =
    current === undefined ? -1 : node.children.findIndex((step) => step.stepId === current.stepId);
  const titles = new Map(node.children.map((step) => [step.stepId, step.title] as const));
  // The page announces a step change itself: the library moves a host-owned cursor and states
  // nothing in the live region, so without this a screen reader never learns the page moved.
  const announcement =
    current === undefined || position < 0
      ? ''
      : copy.stepAnnouncement(position + 1, node.children.length, current.title);
  return (
    <div className="ax-wizard" data-wizard="">
      <WizardCheckpoints wizard={wizard} titles={titles} />
      <p role="status" data-step-status="">
        {announcement}
      </p>
      {current === undefined ? null : (
        <NodeView node={current} translate={translate} enclosingLevel={current.level} />
      )}
    </div>
  );
}

function StepView({
  node,
  translate,
}: {
  readonly node: Extract<RenderNode, { kind: 'step' }>;
  readonly translate: RenderTranslate;
}): ReactElement {
  const idPrefix = useIdPrefix();
  const reveal = useRevealCoordinator();
  const titleId = structuralId(idPrefix, node.nodeId, '.title');
  const title = useRef<HTMLHeadingElement | null>(null);
  // The step this instance last showed. Arriving at another step moves focus to its heading, so
  // the next Tab starts inside the page the reader just moved to; the first paint keeps the
  // focus the host (or the fixture button) already set.
  const shown = useRef(node.stepId);
  useEffect(() => {
    const moved = shown.current !== node.stepId;
    shown.current = node.stepId;
    const pending = reveal.claim(node.stepId);
    if (pending !== undefined) {
      if (pending.phase === 'handled') return;
      if (revealAndFocusTarget(pending.targetId)) return;
    }
    if (moved) {
      title.current?.focus();
    }
  }, [node.stepId, reveal]);
  return (
    <section className="ax-step" aria-labelledby={titleId} data-step={node.stepId}>
      {heading(node.level, titleId, node.title, title)}
      {node.description === undefined ? null : <p className="ax-hint">{node.description}</p>}
      <div
        className="ax-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${String(node.columns)}, minmax(0, 1fr))`,
        }}
      >
        <Children nodes={node.children} translate={translate} enclosingLevel={node.level} />
      </div>
    </section>
  );
}

/** A decided readout's text; a value the engine left undecided is a dash, never a blank cell. */
function readoutTextOf(value: WireValue | undefined, display: ValueDisplay): string {
  return renderDisplayText(renderValueText(value, display));
}

/** A summary card: decided readouts, then the declared fields it lists, read live. */
function SummaryView({
  node,
}: {
  readonly node: Extract<RenderNode, { kind: 'summary_card' }>;
}): ReactElement {
  const display = useValueDisplay();
  const idPrefix = useIdPrefix();
  const titleId = structuralId(idPrefix, node.nodeId, '.title');
  return (
    <section className="ax-readout" aria-labelledby={titleId} data-summary="">
      {heading(node.level, titleId, node.title)}
      {node.body === undefined ? null : <p>{node.body}</p>}
      <dl>
        {node.readouts.map((readout, index) => (
          <div key={`${String(index)}:${readout.label}`}>
            <dt>{readout.label}</dt>
            <dd>
              <bdi {...(valueDirection(readout.value) === undefined ? {} : { dir: 'ltr' })}>
                {readoutTextOf(readout.value, display)}
              </bdi>
            </dd>
          </div>
        ))}
        {node.fields.map((field) => (
          <SummaryField key={field.fieldId} fieldId={field.fieldId} label={field.label} />
        ))}
      </dl>
    </section>
  );
}

function SummaryField({
  fieldId,
  label,
}: {
  readonly fieldId: string;
  readonly label: string;
}): ReactElement {
  const field = useField(fieldId);
  const display = useValueDisplay();
  const fieldValue = field.computation.kind === 'value' ? field.computation.value : field.value;
  // A computed total the engine cannot decide (a row was just added with no quantity) has no
  // text. A blank readout reads as "this total does not exist"; the dash says the same thing
  // without the empty cell, and the label above it still names the total. Timeslots, media
  // references, and signature references resolve through the renderer's display port even when
  // the provider was given no `valueDisplay`, so a stored media or signature reference states its
  // localized summary and never its storage id. An array of timeslots resolves through the same
  // display port unless the field declares repeating record rows (`fields`).
  const isTimeslotList = field.descriptor.fields === undefined && isTimeslotListValue(fieldValue);
  const text =
    field.descriptor.primitive === 'timeslot' ||
    isTimeslotList ||
    field.descriptor.primitive === 'media_ref' ||
    field.descriptor.items?.primitive === 'media_ref' ||
    field.descriptor.primitive === 'signature_ref'
      ? renderDisplayText(renderFieldText(field, display))
      : renderDisplayText(field.text);
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <bdi
          {...(valueDirection(field.value, field.descriptor.primitive) === undefined
            ? {}
            : { dir: 'ltr' })}
        >
          {text}
        </bdi>
      </dd>
    </div>
  );
}

/** Where focus goes once the row list has committed a structural change. */
type RowFocusTarget =
  | { readonly kind: 'remove'; readonly rowKey: string | number }
  | { readonly kind: 'move'; readonly action: 'up' | 'down'; readonly rowKey: string | number }
  | { readonly kind: 'add' }
  | { readonly kind: 'appended' }
  | {
      /**
       * The control the reader was using in a row that survives the removal.
       *
       * Deleting a different row must not take the reader out of the row they are editing. The
       * binding is the member's stable id; the render key addresses which row still holds it, so
       * a row renamed since the reader focused it is still found.
       */
      readonly kind: 'control';
      readonly renderKey: string;
      readonly binding: string;
    };

/** A structural refusal as text; an engine refusal is expected, and the control paints it. */
function rowRefusalText(error: unknown, copy: HostCopy): string {
  return error instanceof Error ? error.message : copy.rowRefused();
}

/**
 * The name a row's group announces.
 *
 * The position is part of the name so two rows of one record can never share it, and the row's
 * own name follows when it holds one: a reader hears "Row 2: kitchen" and knows both where they
 * are and which row they are in.
 */
function rowLabelOf(rowName: string | undefined, index: number, copy: HostCopy): string {
  return copy.rowHeading(index + 1, rowName ?? '');
}

/**
 * A single, non-repeating record: one group whose members are controls.
 *
 * A record has exactly one value, so there is no row list, no add button and no row key: each
 * member binds by its own identifier and reads or writes its cell inside the container's value.
 * The `<fieldset>`/`<legend>` pair is the group the record is, and the `<legend>` is the place
 * its heading comes from — the declaration's own label, beneath the section or group heading
 * the layout already placed it in.
 */
function RecordView({
  node,
  translate,
  rowKey,
}: {
  readonly node: RenderRecordNode;
  readonly translate: RenderTranslate;
  /** The row this record sits inside, when it is a member of a repeating record. */
  readonly rowKey?: string | number;
}): ReactElement {
  const idPrefix = useIdPrefix();
  const binding = rowKey === undefined ? node.fieldId : fieldKey({ fieldId: node.fieldId, rowKey });
  return (
    <fieldset
      id={fieldDomId(idPrefix, binding)}
      data-record={node.fieldId}
      // A summary item about the record as a whole links at this element, so it has to be a
      // focus destination: `-1` is programmatic focus without a new tab stop.
      tabIndex={-1}
    >
      <legend>{node.label}</legend>
      {node.description === undefined ? null : <p className="ax-hint">{node.description}</p>}
      {node.members.map((member) => (
        <MemberView
          key={member.nodeId}
          member={member}
          translate={translate}
          {...(rowKey === undefined ? {} : { rowKey })}
        />
      ))}
    </fieldset>
  );
}

/** A member node: a control, a nested record, or a nested repeating record. */
type MemberNode = RenderRecordNode['members'][number];

/** Localized refusal painted where a repeating row declares a nested repeating array. */
function NestedRecordsRefusal({ fieldId }: { readonly fieldId: string }): ReactElement {
  const copy = useHostCopy();
  return (
    <p className="ax-hint" data-nested-records={fieldId}>
      {copy.nestedListRefused()}
    </p>
  );
}

/** One record member: a control, a nested record, or a nested repeating record. */
function MemberView({
  member,
  translate,
  rowKey,
}: {
  readonly member: MemberNode;
  readonly translate: RenderTranslate;
  readonly rowKey?: string | number;
}): ReactElement | null {
  if (member.kind === 'field') {
    return (
      <Control node={member} translate={translate} {...(rowKey === undefined ? {} : { rowKey })} />
    );
  }
  return (
    <VisibleContainerMemberView
      member={member}
      translate={translate}
      {...(rowKey === undefined ? {} : { rowKey })}
    />
  );
}

/** A nested record or repeating-record member, omitted when its binding is not visible. */
function VisibleContainerMemberView({
  member,
  translate,
  rowKey,
}: {
  readonly member: Exclude<MemberNode, { readonly kind: 'field' }>;
  readonly translate: RenderTranslate;
  readonly rowKey?: string | number;
}): ReactElement | null {
  const visible = useFieldVisible(member.fieldId, rowKey);
  if (!visible) return null;
  switch (member.kind) {
    case 'record':
      return (
        <RecordView
          node={member}
          translate={translate}
          {...(rowKey === undefined ? {} : { rowKey })}
        />
      );
    case 'records':
      if (rowKey !== undefined) {
        // v1 addresses no row for an array nested inside another array's row: the engine refuses
        // the binding (`IDENTITY_UNSUPPORTED`), so there is no list a host could paint here. Say
        // so in a sentence instead of throwing the form away.
        return <NestedRecordsRefusal fieldId={member.fieldId} />;
      }
      return <RecordsView node={member} translate={translate} />;
  }
}

/**
 * A repeating record: one row per committed identity, each member bound by its row key.
 *
 * The rows are the session's own identities, so an edit in one row re-renders that row and the
 * list does not move. A row the container permits removing gets a button that names the row's
 * own key, because a position is not an identity once a row has been removed. A structural
 * refusal is painted rather than thrown out of the handler, and a successful removal moves focus
 * to the next row's control and announces how many remain, so focus never falls to the body.
 */
function RecordsView({
  node,
  translate,
}: {
  readonly node: RenderRecordsNode;
  readonly translate: RenderTranslate;
}): ReactElement {
  const array = useFieldArray(node.fieldId);
  const idPrefix = useIdPrefix();
  const copy = useHostCopy();
  const [refusal, setRefusal] = useState<
    { readonly sentence: string; readonly detail?: string } | undefined
  >(undefined);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [focusTarget, setFocusTarget] = useState<RowFocusTarget | undefined>(undefined);
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const moveButtons = useRef(new Map<string, HTMLButtonElement>());
  const addButton = useRef<HTMLButtonElement | null>(null);
  const rowsList = useRef<HTMLUListElement | null>(null);
  // Each painted row's element under the identity a rename does not move, plus the reverse answer
  // a focus event needs: the row element the reader landed in states which identity that is. The
  // reverse map is weak because a removed row's element goes with it; the forward map is swept by
  // the ref callback that registered it.
  const rowElements = useRef(new Map<string, HTMLLIElement>());
  const renderKeyByRow = useRef(new WeakMap<HTMLElement, string>());
  // The row and control the reader was editing. A Remove button is a control the pointer uses,
  // not the row being edited, so focus entering one does not move this place. The row is named
  // by its render key rather than its committed key: renaming the row the reader is in moves the
  // latter on every keystroke, and the place to come back to is the row, not the keys it held.
  const lastEdited = useRef<{ readonly renderKey: string; readonly binding: string } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (focusTarget === undefined) return;
    if (focusTarget.kind === 'add') {
      addButton.current?.focus();
      return;
    }
    if (focusTarget.kind === 'move') {
      const key = String(focusTarget.rowKey);
      const wanted = moveButtons.current.get(`${focusTarget.action}:${key}`);
      const alternate = moveButtons.current.get(
        `${focusTarget.action === 'up' ? 'down' : 'up'}:${key}`,
      );
      const target = [wanted, alternate].find((button) => button !== undefined && !button.disabled);
      target?.focus();
      return;
    }
    if (focusTarget.kind === 'control') {
      const row = rowElements.current.get(focusTarget.renderKey);
      const binding = row?.querySelector<HTMLElement>(`[data-binding="${focusTarget.binding}"]`);
      const control = binding?.querySelector<HTMLElement>(
        'input:not([disabled]), textarea:not([disabled]), select:not([disabled])',
      );
      if (control !== undefined && control !== null) {
        control.focus({ preventScroll: true });
        return;
      }
      // The row survived but its control cannot take focus — or the row the reader was in was
      // replaced, so the identity they were in names no element any more; leave them on a control
      // that is still in this list rather than on the body.
      const fallback = rowsList.current?.querySelector<HTMLButtonElement>(
        '.ax-actions button:not(:disabled)',
      );
      (fallback ?? addButton.current)?.focus();
      return;
    }
    if (focusTarget.kind === 'appended') {
      // The appended row is the last one painted. Reading the DOM instead of the captured
      // `array.rows` is what makes this the row the append produced, not the list before it.
      const rows = rowsList.current?.querySelectorAll<HTMLElement>('[data-row]');
      const last = rows === undefined ? undefined : rows[rows.length - 1];
      // The announcement is a fact about the list after the commit, so the count is read from
      // the same place the reader's eye is: the rows on screen.
      if (last !== undefined && rows !== undefined) {
        setStatus(copy.rowAdded(rows.length, rows.length));
        // `scrollIntoView` is a browser behaviour; a DOM without layout (jsdom) has none.
        last.scrollIntoView?.({ block: 'nearest' });
      }
      const control = last?.querySelector<HTMLElement>(
        'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button',
      );
      control?.focus({ preventScroll: true });
      return;
    }
    const target = removeButtons.current.get(String(focusTarget.rowKey));
    if (target !== undefined) target.focus();
  }, [focusTarget, copy]);
  const removeRow = (row: RowRef, index: number): void => {
    const next = array.rows[index + 1] ?? array.rows[index - 1];
    const editing = lastEdited.current;
    setRefusal(undefined);
    try {
      array.remove(row.rowKey);
    } catch (error) {
      setRefusal({
        sentence: copy.rowRemoveFailed(),
        detail: rowRefusalText(error, copy),
      });
      return;
    }
    setStatus(copy.rowRemoved(array.rows.length - 1));
    if (editing !== undefined && editing.renderKey !== row.renderKey) {
      // A different row was removed: the reader keeps their place in the row they were using.
      setFocusTarget({ kind: 'control', renderKey: editing.renderKey, binding: editing.binding });
      return;
    }
    // The removed row is the one they were editing, so its own control is gone; the next row's
    // control (or Add row) is the sensible place.
    if (editing !== undefined) lastEdited.current = undefined;
    setFocusTarget(next === undefined ? { kind: 'add' } : { kind: 'remove', rowKey: next.rowKey });
  };
  const registerMoveButton = (
    action: 'up' | 'down',
    rowKey: string | number,
    element: HTMLButtonElement | null,
  ): void => {
    const token = `${action}:${String(rowKey)}`;
    if (element === null) moveButtons.current.delete(token);
    else moveButtons.current.set(token, element);
  };
  const moveRow = (
    rowKey: string | number,
    authoredName: string | undefined,
    index: number,
    delta: -1 | 1,
  ): void => {
    const target = index + delta;
    if (target < 0 || target >= array.rows.length) return;
    setRefusal(undefined);
    try {
      array.moveRow(rowKey, target);
    } catch (error) {
      setRefusal({
        sentence: copy.rowRefused(),
        detail: rowRefusalText(error, copy),
      });
      return;
    }
    // Resolve the name at the post-move index so positional rows announce the same label the
    // focused button carries after the reorder rather than the old position.
    const movedName = renderRowName(node.label, authoredName, target);
    setStatus(copy.rankMoved(movedName, target + 1, array.rows.length));
    setFocusTarget({ kind: 'move', action: delta === -1 ? 'up' : 'down', rowKey });
  };
  /** Remember the editable control the reader is using, so a removal elsewhere can restore it. */
  const rememberRowFocus = (event: FocusEvent<HTMLUListElement>): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (!target.matches('input, textarea, select')) return;
    const row = target.closest<HTMLElement>('[data-row]');
    const binding = target.closest<HTMLElement>('[data-binding]')?.getAttribute('data-binding');
    if (row === null || binding === null || binding === undefined) return;
    const renderKey = renderKeyByRow.current.get(row);
    if (renderKey === undefined) return;
    lastEdited.current = { renderKey, binding };
  };
  /** Register one painted row element, and forget it when it leaves. */
  const registerRow = (renderKey: string, element: HTMLLIElement | null): void => {
    if (element === null) {
      rowElements.current.delete(renderKey);
      return;
    }
    rowElements.current.set(renderKey, element);
    renderKeyByRow.current.set(element, renderKey);
  };
  const appendRow = (): void => {
    setRefusal(undefined);
    // The conditional is hoisted out of the `try`: React Compiler refuses a value block inside
    // a `try`/`catch`, and this payload is an ordinary value the engine may refuse.
    const payload =
      node.naturalKey === undefined ? {} : { [node.naturalKey]: freeNaturalKey(array.rows) };
    try {
      array.append(payload);
    } catch (error) {
      setRefusal({
        sentence: copy.rowAddFailed(),
        detail: rowRefusalText(error, copy),
      });
      return;
    }
    // Moving into the row, scrolling it into view and announcing the new count are one act:
    // a row that appears below the fold with focus left on the add button is a row the reader
    // will not find.
    setFocusTarget({ kind: 'appended' });
  };
  return (
    <fieldset
      id={fieldDomId(idPrefix, node.fieldId)}
      data-records={node.fieldId}
      // The cardinality/screen/media items target the container itself; without `-1` the link
      // scrolls and leaves focus on the anchor, i.e. the item points at a ghost.
      tabIndex={-1}
    >
      <legend>{node.label}</legend>
      {node.description === undefined ? null : <p className="ax-hint">{node.description}</p>}
      {array.rows.length === 0 ? <p>{copy.rowsEmpty()}</p> : null}
      {/* The rows are a list so the count is announced, and each row is a named group: without
          the group a reader hears the same control label once per row and cannot tell them apart. */}
      {array.rows.length === 0 ? null : (
        <ul className="ax-rows" data-rows="" ref={rowsList} onFocus={rememberRowFocus}>
          {array.rows.map((row, index) => {
            const labelId = structuralId(idPrefix, node.nodeId, `.row.${String(index)}`);
            const rowName = renderRowName(node.label, row.rowName, index);
            // Only an authored row name joins the group heading; assigned rows and rows carrying
            // a `freeNaturalKey` placeholder announce their position without leaking the key.
            const headingKey = row.rowName !== undefined && row.rowName === rowName ? rowName : '';
            return (
              <li
                key={row.renderKey}
                className="ax-row"
                data-row={String(row.rowKey)}
                ref={(element) => registerRow(row.renderKey, element)}
              >
                <div role="group" aria-labelledby={labelId}>
                  <span id={labelId} className="ax-visually-hidden axiom-visually-hidden">
                    {rowLabelOf(headingKey, index, copy)}
                  </span>
                  {/* The identity a reader compares across rows is visible here; the group's
                      accessible name above states the same thing in a complete sentence. */}
                  <span className="ax-row-key" aria-hidden="true">
                    <bdi>{rowName}</bdi>
                  </span>
                  {node.members.map((member) => (
                    <MemberView
                      key={member.nodeId}
                      member={member}
                      rowKey={row.rowKey}
                      translate={translate}
                    />
                  ))}
                  {array.mutations.move || array.mutations.remove ? (
                    <div className="ax-actions">
                      {array.mutations.move && array.rows.length > 1 ? (
                        <>
                          <button
                            type="button"
                            ref={(element) => registerMoveButton('up', row.rowKey, element)}
                            aria-label={copy.rankMoveUp(rowName)}
                            disabled={index === 0}
                            onClick={() => moveRow(row.rowKey, row.rowName, index, -1)}
                          >
                            <span aria-hidden="true">↑</span>
                          </button>
                          <button
                            type="button"
                            ref={(element) => registerMoveButton('down', row.rowKey, element)}
                            aria-label={copy.rankMoveDown(rowName)}
                            disabled={index === array.rows.length - 1}
                            onClick={() => moveRow(row.rowKey, row.rowName, index, 1)}
                          >
                            <span aria-hidden="true">↓</span>
                          </button>
                        </>
                      ) : null}
                      {array.mutations.remove ? (
                        <button
                          type="button"
                          ref={(element) => {
                            const key = String(row.rowKey);
                            if (element === null) removeButtons.current.delete(key);
                            else removeButtons.current.set(key, element);
                          }}
                          onClick={() => removeRow(row, index)}
                        >
                          {copy.removeRow(rowName)}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {array.mutations.append ? (
        <div className="ax-actions">
          <button
            type="button"
            ref={(element) => {
              addButton.current = element;
            }}
            onClick={appendRow}
          >
            {copy.addRow()}
          </button>
        </div>
      ) : null}
      {refusal === undefined ? null : (
        <div className="ax-error" role="alert">
          <p>{refusal.sentence}</p>
          {refusal.detail === undefined ? null : <p className="ax-hint">{refusal.detail}</p>}
        </div>
      )}
      <p aria-live="polite" data-rows-status="">
        {status}
      </p>
    </fieldset>
  );
}

/**
 * Stable keys for one derived list.
 *
 * The item's own identity is the key, so a reorder moves the existing node rather than painting a
 * different reason into it. Two items that are identical in identity are interchangeable, so the
 * second gets an occurrence suffix instead of the position: a reorder among distinct items does
 * not renumber anything.
 */
function withKeys<T>(
  items: readonly T[],
  identity: (item: T) => string,
): readonly { readonly item: T; readonly key: string }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = identity(item);
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return { item, key: occurrence === 0 ? base : `${base}\u0000${String(occurrence)}` };
  });
}

/** Every blocking reason, announced, and the element a refused submit moves focus to. */
function ErrorSummaryView({
  items,
  failed,
  summaryId,
  announcementSequence = 0,
  onTargetActivate,
}: {
  readonly items: readonly RenderErrorItem[];
  /** Whether any of them is a decided failure, so the region is an alert rather than a status. */
  readonly failed: boolean;
  /** The id this element carries; an item that would point at it is painted as text instead. */
  readonly summaryId: string;
  /**
   * Monotonic refusal sequence for the session. Keying the list inside the persistent live region
   * ensures repeated refusals with unchanged errors replace the list node and re-announce.
   */
  readonly announcementSequence?: number;
  /** Reveals and focuses a target control across collapsed sections or reachable wizard steps. */
  readonly onTargetActivate?: (item: RenderErrorItem) => boolean;
}): ReactElement {
  const copy = useHostCopy();
  return (
    <div
      id={summaryId}
      className="ax-summary"
      // A decided failure is an alert, whatever the reveal policy is still holding off its own
      // control; a list of questions still waiting is a polite status. Both are focusable so a
      // refused submit always has somewhere to move the user.
      role={failed ? 'alert' : 'status'}
      tabIndex={-1}
      data-error-summary=""
      aria-live={failed ? 'assertive' : 'polite'}
    >
      {failed ? <p className="ax-summary-title">{copy.summaryHeading()}</p> : null}
      <ul key={announcementSequence}>
        {withKeys(items, (item) => `${item.targetId ?? ''}\u0000${item.message}`).map(
          ({ item, key }) => {
            // A reason about the record has no control to reach; linking it at this element
            // would be a link to itself, so it is painted as plain text and the reader stays
            // where they are.
            const href =
              item.targetId === undefined || item.targetId === summaryId
                ? undefined
                : `#${item.targetId}`;
            const text = item.label === undefined ? item.message : `${item.label}: ${item.message}`;
            return (
              <li key={key} className="ax-summary-item">
                {/* The item is a link to the control it names, so a reader reaches the field
                    from the announcement instead of searching the page for it. */}
                {href === undefined ? (
                  text
                ) : (
                  <a
                    href={href}
                    onClick={(event) => {
                      if (item.targetId === undefined) return;
                      const handled =
                        onTargetActivate !== undefined
                          ? onTargetActivate(item)
                          : revealAndFocusTarget(item.targetId);
                      if (handled) event.preventDefault();
                    }}
                  >
                    {text}
                  </a>
                )}
              </li>
            );
          },
        )}
      </ul>
    </div>
  );
}

/**
 * The one issue list: every decided failure, then every question still waiting for an answer,
 * then the issues the host states from outside the session.
 *
 * The chip, the floating action, the summary and its count are all this list, so they cannot
 * disagree about how many things stand in the way. A field named here carries `aria-invalid`,
 * whether its reason is a decided failure or a requirement nobody has answered yet: a control
 * the summary points at is a control the reader must act on.
 */
export interface IssueList {
  /** The element id the summary paints, so a chip can find it after the fact. */
  readonly summaryId: string;
  /** The failures first, then the waiting questions; every entry names its control when it has one. */
  readonly items: readonly RenderErrorInput[];
  /** Whether any entry is a decided failure (the region is an alert) rather than a question. */
  readonly failed: boolean;
  /** How many entries there are. This is the only issue count the host states. */
  readonly count: number;
}

/** The captured-media constraint this renderer writes a sentence for, `MODEL-2.1.20`. */
type MediaBlocker = Extract<FormBlocker, { readonly kind: 'media' }>;

/** Names the array entry when a media constraint was raised by one, so the sentence is unambiguous. */
function mediaLabel(label: string, blocker: MediaBlocker): string {
  return blocker.index === undefined ? label : `${label} #${String(blocker.index + 1)}`;
}

/** The host's issues when it states none: one shared empty list, so the absent case allocates nothing. */
const NO_EXTRA_ITEMS: readonly RenderErrorInput[] = [];

export function useIssueList(
  fields: readonly CompiledField[],
  translate: RenderTranslate,
  /**
   * Issues the host states from outside the session, appended after the session's own.
   *
   * The demo's signature-coverage check is one: the runtime reports that the projection omits a
   * covered value, and the host turns it into a line that links at the signature control. They
   * are marked, counted and announced exactly like a session item, so the summary cannot accuse
   * a control that does not corroborate it.
   */
  extraItems?: readonly RenderErrorInput[],
): IssueList {
  const summary = useFormState();
  const copy = useHostCopy();
  const idPrefix = useIdPrefix();
  const stepByField = useFieldStepMap(fields);
  const summaryId = structuralId(idPrefix, ERROR_SUMMARY_SUFFIX, '');
  const host = extraItems === undefined || extraItems.length === 0 ? NO_EXTRA_ITEMS : extraItems;
  const derived = useMemo(
    () =>
      deriveIssueItems({
        summary,
        fields,
        translate,
        copy: {
          required: copy.required,
          cardinality: copy.cardinality,
          mediaConstraint: copy.mediaConstraint,
          rowCount: copy.rowCount,
          invalidValue: copy.invalidValue,
          unavailableOption: copy.unavailableOption,
          withheldMessage: copy.withheldMessage,
          notAnswered: copy.notAnswered,
        },
        idPrefix,
        stepByField,
        extraItems: host,
        formatMediaLabel: mediaLabel,
      }),
    [summary, fields, translate, copy, idPrefix, stepByField, host],
  );
  useInvalidMarking(derived.items);
  return {
    summaryId,
    items: derived.items,
    failed: derived.failed,
    count: derived.count,
  };
}

/** The separator between element ids in a marking signature. An element id never carries U+0000. */
const NAME_SEPARATOR = '\u0000';

/**
 * The element ids one list names, as one comparable string.
 *
 * The marking acts on the names, so a repaint that names the same controls must not tear the
 * marks off and put them back: the summary re-renders on every value change and a host may hand
 * a fresh `extraItems` list each time. Sorted, so two reasons trading places is not a change of
 * names either.
 */
function namedTargetsOf(items: readonly RenderErrorInput[]): string {
  const ids = new Set<string>();
  for (const item of items) {
    if (item.targetId !== undefined) ids.add(item.targetId);
  }
  return [...ids].sort().join(NAME_SEPARATOR);
}

/**
 * The controls the issue list names, marked `aria-invalid` for as long as they are named.
 *
 * The binding's own `aria-invalid` answers a decided field error; the list additionally names a
 * requirement that is merely unanswered, and a reader who is sent to that control must be told
 * it is what stands in the way. A control the page has not painted yet is not a reason to give
 * up on the name: the list can be stated before the control exists.
 */
function useInvalidMarking(items: readonly RenderErrorInput[]): void {
  const names = namedTargetsOf(items);
  // The list's own identity, so two lists over one page hold and release independently.
  const [list] = useState(() => Symbol('issue-list'));
  useEffect(() => {
    const targetIds = names === '' ? [] : names.split(NAME_SEPARATOR);
    holdInvalidMarks(list, targetIds);
    // A list that names nothing states nothing, and most forms sit in that state: no observer is
    // watched until the first reason is named.
    if (targetIds.length === 0) return;
    const hold = (): void => {
      holdInvalidMarks(list, targetIds);
    };
    // A named control is often not painted when the list names it: a later wizard step arrives
    // after the summary that links to it, and a loading domain's control replaces its own
    // placeholder. The rendered tree is the authority on when a control exists, so the marks
    // follow it and a name with no control yet is retried on the next change.
    const observer = new MutationObserver(hold);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
    };
  }, [list, names]);
  // Only leaving the page releases a claim: `holdInvalidMarks` drops the names this list no
  // longer states without disturbing the ones it still does.
  useEffect(() => {
    return () => {
      releaseInvalidMarks(list);
    };
  }, [list]);
}

/**
 * The form itself: the chrome the layout states, and nothing that a value edit moves.
 *
 * The tree is built from the layout and memoised on its identity, so a keystroke that changes no
 * visibility, message or readout does not rebuild it — the control that owns the edited value
 * re-renders through its own binding and its siblings do not. The announced failures are a
 * separate component for the same reason.
 */
export function RenderedForm({
  fields,
  translate,
  locale,
  width,
  components,
  layout,
}: {
  /**
   * The declarations to bind, when the host holds them.
   *
   * Omit it and the form reads the ones the session was opened with, so a host mounting over a
   * `PreviewFormProvider` (which states no artifact) renders exactly as one over a compiled
   * schema does. Stating them stays supported and behaves as it always has.
   */
  readonly fields?: readonly CompiledField[] | undefined;
  readonly translate: RenderTranslate;
  /** Host controls that replace a default entry; absent means every default. */
  readonly components?: ControlComponents | undefined;
  /** Host containers that replace a rendered container; absent means every default. */
  readonly layout?: LayoutComponents | undefined;
  /**
   * The locale whose decimal and grouping marks a buffered number reads.
   *
   * Messages already receive their locale through `translate`; a number entry needs the same
   * fact separately, because `125,50` and `125.50` are different amounts in different locales.
   * Omit it for the canonical pair.
   */
  readonly locale?: string | undefined;
  /**
   * How wide the form's content may be: a 390 px device column, the readable measure, the
   * container, or a number of rem. The host chooses once; the form root carries the answer as
   * `data-width`, so the theme sizes it without the host inventing a class.
   */
  readonly width?: FormWidth | undefined;
}): ReactElement {
  // A pure function of the locale, not a subscribing hook: a direction that re-rendered the
  // form on every value change would defeat the per-binding isolation the render tree exists for.
  // Only a locale the host actually named becomes a `dir` on the tree: with no request there is
  // no language fact to state, and a host that owns direction on an ancestor (a page holding one
  // RTL form beside a Latin one) must not have it overridden with an invented `ltr`.
  const direction = locale === undefined ? undefined : directionOf(locale);
  const hasHostRenderError = useHasHostRenderError();
  // Read unconditionally: a conditional hook would make the compiler's memoisation unsafe, and
  // the declarations are a context read rather than a subscription.
  const sessionFields = useFormFields();
  const declarations = fields ?? sessionFields;
  const tree = (
    <FormTree
      fields={declarations}
      translate={translate}
      {...(width === undefined ? {} : { width })}
      {...(components === undefined ? {} : { components })}
      {...(layout === undefined ? {} : { layout })}
      {...(locale === undefined ? {} : { lang: locale })}
      {...(direction === undefined ? {} : { direction })}
    />
  );
  // The locale is read above the boundary because the fallback states it too, and the boundary
  // sits above the tree because a throwing host `translate` is a paint failure like any other.
  // The wrapper stays mounted when the host adds or removes `renderError`: replacing it would
  // remount every control and discard local paint state such as an unparseable buffered answer.
  return (
    <LocaleContext.Provider value={locale}>
      <FormErrorBoundary renderError={hasHostRenderError ? rethrowRenderError : renderWebFormError}>
        {tree}
      </FormErrorBoundary>
    </LocaleContext.Provider>
  );
}

/** Hands a failure to the provider's own boundary instead of shadowing its stated fallback. */
function rethrowRenderError(error: unknown): never {
  throw error;
}

/**
 * The localized fallback a Web form paints when a subtree throws, and the reader's way back.
 *
 * `RenderedForm` installs it for a form whose provider stated no `renderError` of its own, so the
 * default `FormCopy`-in-locale arrangement reads in its own language instead of the module's
 * English sentence. It returns an element rather than painting directly because a boundary calls
 * `renderError` from its `render()`: a hook read here would be an invalid hook call. React mounts
 * the returned component as an ordinary child, so it reads `FormCopyContext` and `LocaleContext`
 * around the form exactly as every other node does.
 */
export function renderWebFormError(error: unknown): ReactElement {
  return <WebFormRenderError error={error} />;
}

function WebFormRenderError({ error }: { readonly error: unknown }): ReactElement {
  const copy = useHostCopy();
  const locale = useLocale();
  const direction = locale === undefined ? undefined : directionOf(locale);
  return (
    <div
      role="alert"
      data-form-render-error=""
      {...(locale === undefined ? {} : { lang: locale })}
      {...(direction === undefined ? {} : { dir: direction })}
    >
      {copy.formRenderError()}
      <span data-form-render-error-detail=""> {renderErrorDetail(error)}</span>
    </div>
  );
}

/** The layout walk and the tree it paints, inside the boundary that catches the walk throwing. */
function FormTree({
  fields,
  translate,
  width,
  components,
  layout,
  lang,
  direction,
}: {
  readonly fields: readonly CompiledField[];
  readonly translate: RenderTranslate;
  readonly width?: FormWidth;
  readonly components?: ControlComponents;
  readonly layout?: LayoutComponents;
  readonly lang?: string;
  readonly direction?: 'ltr' | 'rtl';
}): ReactElement {
  const documentLayout = useLayout();
  const nodes = useMemo(
    () => renderLayout({ layout: documentLayout, fields, translate }),
    [documentLayout, fields, translate],
  );
  return (
    <LayoutTree
      nodes={nodes}
      translate={translate}
      {...(width === undefined ? {} : { width })}
      {...(components === undefined ? {} : { components })}
      {...(layout === undefined ? {} : { layout })}
      {...(lang === undefined ? {} : { lang })}
      {...(direction === undefined ? {} : { direction })}
    />
  );
}

/** The announced failures, above the form, and the element a refused submit moves focus to. */
export function ErrorSummary({
  fields,
  translate,
  extraItems,
}: {
  /**
   * The declarations the labels and targets are resolved from, when the host holds them.
   *
   * Omit it and the summary reads the ones the session was opened with, exactly as its fields and
   * targets already do.
   */
  readonly fields?: readonly CompiledField[] | undefined;
  readonly translate: RenderTranslate;
  /**
   * Host-owned issues the shared adapter cannot derive, stated as part of the same list.
   *
   * The demo's signature-coverage check is one: the runtime states that the projection omits a
   * covered value, and the host turns it into a line that links at the signature control. The
   * summary, the chip and the floating action then count and mark the same items, so an issue
   * the host states is announced and corroborated by the control it names.
   */
  readonly extraItems?: readonly RenderErrorInput[] | undefined;
}): ReactElement | null {
  const summary = useFormState();
  const sessionFields = useFormFields();
  const claimVerdictAnnouncement = useClaimVerdictAnnouncement();
  const declarations = fields ?? sessionFields;
  // The extras are part of the one list, not a second list beside it: the summary paints, counts
  // and marks the items the host states exactly as it does the session's own.
  const issues = useIssueList(declarations, translate, extraItems);
  const revealTarget = useRevealTarget(declarations);
  const idPrefix = useIdPrefix();
  const rendered = renderErrorSummary({
    errors: issues.items,
    fields: declarations,
    translate,
    idPrefix,
    summaryId: issues.summaryId,
  });
  useEffect(() => {
    // A submit that succeeded is not a refusal, even if a non-blocking failure remains. The
    // verdict is the summary's one answer to "may this be sent"; there is no second boolean.
    if (!summary.verdictStated || summary.verdict === 'SUBMIT') return;
    // Session-scoped claim ensures one refused verdict is announced and focused once even when
    // summaries remount or multiple summaries share the session.
    if (!claimVerdictAnnouncement(summary.verdictSequence)) return;
    // A refused submit moves the reader to the first control that needs them once that pass has
    // committed, and the summary states the rest through its live region. A refusal with nothing
    // to move to (a record blocker, a gate, or a named element holding no focusable content)
    // still lands on the announcement rather than on the submit button.
    const firstInvalid =
      rendered === undefined
        ? undefined
        : firstInvalidTarget(rendered.items, idPrefix, issues.summaryId);
    if (firstInvalid !== undefined && revealAndFocusTarget(firstInvalid.id)) return;
    document.getElementById(issues.summaryId)?.focus();
  }, [
    summary.verdictStated,
    summary.verdictSequence,
    summary.verdict,
    rendered,
    issues.summaryId,
    idPrefix,
    claimVerdictAnnouncement,
  ]);
  return rendered === undefined ? null : (
    <ErrorSummaryView
      items={rendered.items}
      failed={issues.failed}
      summaryId={issues.summaryId}
      announcementSequence={summary.verdictSequence}
      onTargetActivate={revealTarget}
    />
  );
}

/** The first painted target named by one session's issue list, in document order. */
function firstInvalidTarget(
  items: readonly RenderErrorItem[],
  idPrefix: string,
  summaryId: string,
): HTMLElement | undefined {
  const sessionIdPrefix = fieldDomId(idPrefix, '');
  let first: HTMLElement | undefined;
  for (const item of items) {
    if (item.targetId === summaryId || !item.targetId.startsWith(sessionIdPrefix)) continue;
    const target = document.getElementById(item.targetId);
    if (target === null) continue;
    // Issue order is not necessarily paint order. Compare the resolved elements so a record
    // blocker or host item cannot move a later control ahead of the first one on the page.
    if (
      first === undefined ||
      (first.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_PRECEDING) !== 0
    ) {
      first = target;
    }
  }
  return first;
}
