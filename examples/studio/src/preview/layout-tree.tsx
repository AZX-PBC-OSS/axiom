import {
  renderFieldText,
  renderLayout,
  renderValueText,
  useField,
  useFieldArray,
  useFieldVisible,
  useFormatMessage,
  useLayout,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  RenderErrorSummaryNode,
  RenderHeadingLevel,
  RenderNode,
  RenderRecordNode,
  RenderRecordsNode,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { CompiledField, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';
import { createElement, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useStudioCopy } from '../copy.js';
import { HostControlPlaceholder, PreviewField, canPaintField } from './control.js';

/**
 * The studio's DOM adapter for the published layout projection.
 *
 * The preview is the form a device receives, so its structure is the draft's: `renderLayout`
 * walks the evaluated layout into a host-neutral tree, and this module paints it — a section and
 * a group are containers with a heading at the depth the tree states and a grid of the declared
 * column count, and each field leaf spans the columns its placement declares. Painting the flat
 * declaration list instead would show an author a form that cannot reveal a wrong layout, which
 * is the one thing a layout editor's preview exists to show.
 *
 * What stays a host choice is the *control* subset, in `./control.js`. Nothing here asks which
 * document it is in: a new fixture with new sections and groups paints without an edit.
 */

/**
 * The nodes the layout walk produces.
 *
 * The announced summary is built apart from the walk (`renderErrorSummary`) because a reason
 * appears and disappears on almost every keystroke while the form below it is stable. The walk
 * never emits one, so the adapter's switch states that in its type instead of carrying an arm
 * that can never run.
 */
type LayoutNode = Exclude<RenderNode, RenderErrorSummaryNode>;

/** Whether a tree node is one the layout walk produced. */
function isLayoutNode(node: RenderNode): node is LayoutNode {
  return node.kind !== 'error_summary';
}

/** One render tree, painted. */
export function LayoutTree(props: {
  readonly fields: readonly CompiledField[];
  readonly locale: string;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const layout = useLayout();
  const translate = useTranslate(props.locale);
  const nodes = useMemo(
    () => renderLayout({ layout, fields: props.fields, translate }),
    [layout, props.fields, translate],
  );
  return (
    <div data-render-tree="">
      {nodes.filter(isLayoutNode).map((node) => (
        <NodeView
          key={node.nodeId}
          locale={props.locale}
          node={node}
          onValueChange={props.onValueChange}
        />
      ))}
    </div>
  );
}

/** The message formatter as the layout walk's translate port. */
function useTranslate(locale: string): RenderTranslate {
  const format = useFormatMessage(locale);
  return useMemo(
    () => (key: string, params?: Readonly<Record<string, WireValue>>) => format(key, params ?? {}),
    [format],
  );
}

function heading(level: RenderHeadingLevel, id: string, children: ReactNode): ReactElement {
  return createElement(`h${String(level)}`, { id }, children);
}

/** One node of the tree, painted as the markup its kind means. */
function NodeView(props: {
  readonly node: LayoutNode;
  readonly locale: string;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const copy = useStudioCopy();
  switch (props.node.kind) {
    case 'section':
    case 'group':
      return <ContainerView {...props} node={props.node} />;
    case 'step':
      return <StepView {...props} node={props.node} />;
    case 'wizard':
      return <WizardView {...props} node={props.node} />;
    case 'field':
      return canPaintField(props.node.declaration) ? (
        <PreviewField
          fieldId={props.node.fieldId}
          locale={props.locale}
          onValueChange={props.onValueChange}
        />
      ) : (
        <HostControlPlaceholder fieldId={props.node.fieldId} locale={props.locale} />
      );
    case 'record':
      return <RecordView {...props} node={props.node} />;
    case 'records':
      return (
        <RecordsView node={props.node} locale={props.locale} onValueChange={props.onValueChange} />
      );
    case 'heading':
      return (
        <header>
          {heading(props.node.level, `${props.node.nodeId}.title`, props.node.title)}
          {props.node.body === undefined ? null : <p>{props.node.body}</p>}
        </header>
      );
    case 'callout':
      return (
        <aside
          role="note"
          data-tone={props.node.tone}
          aria-label={props.node.title ?? props.node.body}
        >
          {props.node.title === undefined ? null : <p>{props.node.title}</p>}
          <p>{props.node.body}</p>
        </aside>
      );
    case 'divider':
      return <hr />;
    case 'sop_block':
      return (
        <section aria-labelledby={`${props.node.nodeId}.title`}>
          {heading(4, `${props.node.nodeId}.title`, props.node.title)}
          {props.node.body === undefined ? null : <p>{props.node.body}</p>}
        </section>
      );
    case 'summary_card':
      return (
        <section aria-labelledby={`${props.node.nodeId}.title`}>
          {heading(4, `${props.node.nodeId}.title`, props.node.title)}
          {props.node.body === undefined ? null : <p>{props.node.body}</p>}
          <dl>
            {props.node.readouts.map((readout) => (
              <div key={readout.label}>
                <dt>{readout.label}</dt>
                <dd>
                  {readout.value === undefined
                    ? ''
                    : renderValueText(readout.value, copy.form.display)}
                </dd>
              </div>
            ))}
            {props.node.fields.map((field) => (
              <SummaryField key={field.fieldId} fieldId={field.fieldId} label={field.label} />
            ))}
          </dl>
        </section>
      );
    default:
      return assertNever(props.node);
  }
}

/** The children of one container, each occupying the columns its node states. */
function Children(props: {
  readonly nodes: readonly RenderNode[];
  readonly locale: string;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  return (
    <>
      {props.nodes.filter(isLayoutNode).map((child) => (
        <div
          key={child.nodeId}
          // The span is the placement's own fact, so it is both painted and observable.
          data-layout-span={spanOf(child)}
          style={{ gridColumn: spanOf(child) }}
        >
          <NodeView locale={props.locale} node={child} onValueChange={props.onValueChange} />
        </div>
      ))}
    </>
  );
}

/**
 * How many of its parent's columns one node occupies.
 *
 * A control, a record group and a repeating record state their own span; every other node is
 * chrome that spans the row, because a callout squeezed into one column of a two-column section
 * would read as part of the field beside it.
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

/** A section or a group: its heading, an optional collapse toggle, and its grid of children. */
function ContainerView(props: {
  readonly node: Extract<RenderNode, { kind: 'section' | 'group' }>;
  readonly locale: string;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const [expanded, setExpanded] = useState(props.node.defaultExpanded ?? true);
  const collapsed = props.node.collapsible && !expanded;
  const bodyId = `${props.node.nodeId}.children`;
  const title =
    props.node.title === undefined || props.node.title.trim() === '' ? undefined : props.node.title;
  const body = (
    <div
      id={bodyId}
      hidden={collapsed}
      data-layout-grid=""
      style={{
        // Inline grid would override the UA's `[hidden] { display: none }` rule.
        display: collapsed ? 'none' : 'grid',
        gridTemplateColumns: `repeat(${String(props.node.columns)}, minmax(0, 1fr))`,
      }}
    >
      <Children
        locale={props.locale}
        nodes={props.node.children}
        onValueChange={props.onValueChange}
      />
    </div>
  );
  const contents = (
    <>
      {title === undefined ? null : heading(props.node.level, `${props.node.nodeId}.title`, title)}
      {props.node.description === undefined ? null : <p>{props.node.description}</p>}
      {props.node.collapsible ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded((open) => !open)}
        >
          {copy.form.sectionToggle(title, expanded)}
        </button>
      ) : null}
      {body}
    </>
  );
  // An untitled group is a plain box: a `section` with no accessible name is an unnamed
  // landmark, which reads as structure a screen-reader user cannot identify.
  return title === undefined ? (
    <div
      data-layout-kind={props.node.kind}
      data-layout-columns={props.node.columns}
      data-node={props.node.nodeId}
    >
      {contents}
    </div>
  ) : (
    <section
      aria-labelledby={`${props.node.nodeId}.title`}
      data-layout-kind={props.node.kind}
      data-layout-columns={props.node.columns}
      data-node={props.node.nodeId}
    >
      {contents}
    </section>
  );
}

/** One wizard page: every step is offered, and the page shows the one selected. */
function WizardView(props: {
  readonly node: Extract<RenderNode, { kind: 'wizard' }>;
  readonly locale: string;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const wizard = useWizard();
  const current =
    props.node.children.find((step) => step.stepId === wizard.stepId) ?? props.node.children[0];
  return (
    <div data-layout-kind="wizard">
      <nav aria-label={copy.form.stepsLabel()}>
        {props.node.children.map((step) => (
          <button
            key={step.stepId}
            type="button"
            aria-pressed={step.stepId === current?.stepId}
            onClick={() => wizard.setStepId(step.stepId)}
          >
            {step.title}
          </button>
        ))}
      </nav>
      {current === undefined ? null : (
        <StepView locale={props.locale} node={current} onValueChange={props.onValueChange} />
      )}
    </div>
  );
}

/** One wizard page's contents, laid out in its declared columns. */
function StepView(props: {
  readonly node: Extract<RenderNode, { kind: 'step' }>;
  readonly locale: string;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  return (
    <section
      aria-labelledby={`${props.node.nodeId}.title`}
      data-layout-kind="step"
      data-layout-columns={props.node.columns}
    >
      {heading(props.node.level, `${props.node.nodeId}.title`, props.node.title)}
      {props.node.description === undefined ? null : <p>{props.node.description}</p>}
      <div
        data-layout-grid=""
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${String(props.node.columns)}, minmax(0, 1fr))`,
        }}
      >
        <Children
          locale={props.locale}
          nodes={props.node.children}
          onValueChange={props.onValueChange}
        />
      </div>
    </section>
  );
}

/** One live field a summary card declares, including a writer-owned computed value. */
function SummaryField(props: { readonly fieldId: string; readonly label: string }): ReactElement {
  const field = useField(props.fieldId);
  const copy = useStudioCopy();
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>{renderFieldText(field, copy.form.display)}</dd>
    </div>
  );
}

/** A member does not report a root write: its container's own value carries the edit. */
const IGNORE_VALUE_CHANGE = (): void => undefined;

/** The highest host-assigned key plus one, so an appended row never collides with a live one. */
function freeNaturalKey(rows: readonly { readonly rowKey: string | number }[]): string {
  let highest = 0;
  for (const row of rows) {
    const match = /^row_(\d+)$/u.exec(String(row.rowKey));
    if (match === null) continue;
    const value = Number.parseInt(match[1] ?? '', 10);
    if (Number.isSafeInteger(value) && value > highest) highest = value;
  }
  return `row_${String(highest + 1)}`;
}

/** The engine's own message for a structural refusal, or `undefined` when it carries none. */
function rowRefusalDetail(error: unknown): string | undefined {
  return error instanceof Error && error.message !== '' ? error.message : undefined;
}

/** Where focus goes once a row list changes. */
type RowFocusTarget =
  | { readonly kind: 'remove'; readonly rowKey: string | number }
  | { readonly kind: 'add' }
  | { readonly kind: 'appended' };

/** The last row mutation announcement, stored as domain facts and formatted at render time. */
type RowStatus =
  | { readonly kind: 'added'; readonly count: number }
  | { readonly kind: 'removed'; readonly remaining: number };

/** A structural refusal on a row mutation, stored without localized chrome copy. */
interface RowRefusal {
  readonly action: 'add' | 'remove';
  readonly detail: string | undefined;
}

/** One member of a record or a repeating record. */
function MemberView(props: {
  readonly member: RenderRecordNode['members'][number];
  readonly locale: string;
  readonly rowKey?: string | number;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement | null {
  const { member, rowKey } = props;
  switch (member.kind) {
    case 'field':
      return canPaintField(member.declaration) ? (
        <PreviewField
          fieldId={member.fieldId}
          locale={props.locale}
          onValueChange={props.onValueChange}
          {...(rowKey === undefined ? {} : { rowKey })}
        />
      ) : (
        <HostControlPlaceholder
          fieldId={member.fieldId}
          locale={props.locale}
          {...(rowKey === undefined ? {} : { rowKey })}
        />
      );
    case 'record':
    case 'records':
      return (
        <VisibleContainerMemberView
          member={member}
          locale={props.locale}
          onValueChange={props.onValueChange}
          {...(rowKey === undefined ? {} : { rowKey })}
        />
      );
  }
}

/** A nested record or repeating-record member, omitted when its binding is not visible. */
function VisibleContainerMemberView(props: {
  readonly member: Exclude<RenderRecordNode['members'][number], { readonly kind: 'field' }>;
  readonly locale: string;
  readonly rowKey?: string | number;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement | null {
  const visible = useFieldVisible(props.member.fieldId, props.rowKey);
  const copy = useStudioCopy();
  if (!visible) return null;
  switch (props.member.kind) {
    case 'record':
      return (
        <RecordView
          node={props.member}
          locale={props.locale}
          onValueChange={props.onValueChange}
          {...(props.rowKey === undefined ? {} : { rowKey: props.rowKey })}
        />
      );
    case 'records':
      // v1 addresses no row for an array nested inside another array's row: the engine refuses
      // the binding, so there is no list this adapter could paint. Say so instead of throwing
      // the form away; the outer rows still paint.
      if (props.rowKey !== undefined) {
        return <p data-nested-records={props.member.fieldId}>{copy.preview.nestedUnavailable}</p>;
      }
      return (
        <RecordsView
          node={props.member}
          locale={props.locale}
          onValueChange={props.onValueChange}
        />
      );
  }
}

/**
 * A single record: one group of its members' controls.
 *
 * It binds each member by the member's own identifier, so the preview reads and writes the same
 * cell the deployed adapter does. The host receives the whole record value, as it does for a
 * repeating row list: a member id is not a root key the host could restore after a recompile.
 * There is no row list and no add/remove, because a single record has exactly one value.
 */
function RecordView(props: {
  readonly node: RenderRecordNode;
  readonly locale: string;
  readonly rowKey?: string | number;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const container = useField(props.node.fieldId, props.rowKey);
  const onValueChange = props.onValueChange;
  const containerId = props.node.fieldId;
  const containerValue = container.value;
  useEffect(() => {
    onValueChange(containerId, containerValue);
  }, [onValueChange, containerId, containerValue]);
  return (
    <fieldset
      id={container.a11y.controlId}
      // A reason about the record points at this group; a button in the announced summary can
      // then move focus here without putting every group in the tab order.
      tabIndex={-1}
      data-layout-kind="record"
      data-node={props.node.nodeId}
      data-record={props.node.fieldId}
    >
      <legend>{props.node.label}</legend>
      {props.node.description === undefined ? null : <p>{props.node.description}</p>}
      {props.node.members.map((member) => (
        <MemberView
          key={member.nodeId}
          member={member}
          locale={props.locale}
          onValueChange={IGNORE_VALUE_CHANGE}
          {...(props.rowKey === undefined ? {} : { rowKey: props.rowKey })}
        />
      ))}
    </fieldset>
  );
}

/**
 * A repeating record: one row per committed identity, each member bound by its row key.
 *
 * The rows are the session's own identities, so an edit in one row re-renders that row and the
 * list does not move. A row the container permits removing gets a button naming the row's own
 * key, because a position is not an identity once a row has been removed. A structural refusal
 * is painted rather than thrown out of the handler, and a successful change moves focus to the
 * thing the author should see next and announces the new count.
 *
 * The array binding's value is reported upward once per change, under the container's own
 * fieldId. A row control's fieldId is a member identifier that is meaningless at record level;
 * the whole array is the value the draft must carry across a recompile.
 */
function RecordsView(props: {
  readonly node: RenderRecordsNode;
  readonly locale: string;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const array = useFieldArray(props.node.fieldId);
  const container = useField(props.node.fieldId);
  const copy = useStudioCopy();
  const idPrefix = useId();
  const [refusal, setRefusal] = useState<RowRefusal | undefined>(undefined);
  const [status, setStatus] = useState<RowStatus | undefined>(undefined);
  const [focusTarget, setFocusTarget] = useState<RowFocusTarget | undefined>(undefined);
  const handledFocusTarget = useRef<RowFocusTarget | undefined>(undefined);
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const addButton = useRef<HTMLButtonElement | null>(null);
  const rowsList = useRef<HTMLUListElement | null>(null);
  const onValueChange = props.onValueChange;
  const containerId = props.node.fieldId;
  const containerValue = container.value;
  useEffect(() => {
    // A row write changes the array, not a top-level binding. Reporting the container is what
    // keeps the authored rows when the document recompiles and the preview remounts.
    onValueChange(containerId, containerValue);
  }, [onValueChange, containerId, containerValue]);
  useEffect(() => {
    if (focusTarget === undefined || handledFocusTarget.current === focusTarget) return;
    handledFocusTarget.current = focusTarget;
    if (focusTarget.kind === 'add') {
      addButton.current?.focus();
      return;
    }
    if (focusTarget.kind === 'appended') {
      // Read the rows on screen: the appended row is the last one painted, which is the row the
      // append produced rather than the list captured before it.
      const rows = rowsList.current?.querySelectorAll<HTMLElement>('[data-row]');
      const last = rows === undefined ? undefined : rows[rows.length - 1];
      last?.scrollIntoView?.({ block: 'nearest' });
      const control = last?.querySelector<HTMLElement>(
        'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button',
      );
      control?.focus({ preventScroll: true });
      return;
    }
    const target = removeButtons.current.get(String(focusTarget.rowKey));
    if (target !== undefined) target.focus();
  }, [focusTarget]);
  const removeRow = (rowKey: string | number, index: number): void => {
    const next = array.rows[index + 1] ?? array.rows[index - 1];
    setRefusal(undefined);
    try {
      array.remove(rowKey);
    } catch (error) {
      setRefusal({ action: 'remove', detail: rowRefusalDetail(error) });
      return;
    }
    setStatus({ kind: 'removed', remaining: array.rows.length - 1 });
    setFocusTarget(next === undefined ? { kind: 'add' } : { kind: 'remove', rowKey: next.rowKey });
  };
  const appendRow = (): void => {
    setRefusal(undefined);
    // The conditional is hoisted out of the `try`: React Compiler refuses a value block inside
    // a `try`/`catch`, and this payload is an ordinary value the engine may refuse.
    const payload: WireValue =
      props.node.naturalKey === undefined
        ? {}
        : { [props.node.naturalKey]: freeNaturalKey(array.rows) };
    try {
      array.append(payload);
    } catch (error) {
      setRefusal({ action: 'add', detail: rowRefusalDetail(error) });
      return;
    }
    setStatus({ kind: 'added', count: array.rows.length + 1 });
    setFocusTarget({ kind: 'appended' });
  };
  const statusText =
    status === undefined
      ? undefined
      : status.kind === 'added'
        ? copy.preview.rowAdded(status.count, status.count)
        : copy.form.rowRemoved(status.remaining);
  return (
    <fieldset
      className="studio-records"
      id={container.a11y.controlId}
      tabIndex={-1}
      data-records={props.node.fieldId}
    >
      <legend>{props.node.label}</legend>
      {props.node.description === undefined ? null : <p>{props.node.description}</p>}
      {array.rows.length === 0 ? <p>{copy.form.rowsEmpty()}</p> : null}
      {array.rows.length === 0 ? null : (
        <ul
          className="studio-records__rows"
          data-rows=""
          aria-label={props.node.label}
          ref={rowsList}
        >
          {array.rows.map((row, index) => {
            const labelId = `${idPrefix}-${props.node.nodeId}-row-${String(index)}`;
            // The tree states whether this container's keys are the host's or the author's; a
            // host-assigned key is an implementation identity and reads as a position, while a
            // natural key is the value the author declared and is shown as it is.
            const assigned = props.node.naturalKey === undefined;
            const name = assigned ? copy.preview.rowNumber(index + 1) : String(row.rowKey);
            const removeName = assigned ? String(index + 1) : String(row.rowKey);
            const headingKey = assigned ? '' : String(row.rowKey);
            return (
              <li className="studio-records__row" key={row.renderKey} data-row={String(row.rowKey)}>
                <div role="group" aria-labelledby={labelId}>
                  <span id={labelId} className="ax-sr-only">
                    {copy.form.rowHeading(index + 1, headingKey)}
                  </span>
                  <span className="studio-records__key" aria-hidden="true">
                    <bdi>{name}</bdi>
                  </span>
                  {props.node.members.map((member) => (
                    <MemberView
                      key={member.nodeId}
                      member={member}
                      locale={props.locale}
                      rowKey={row.rowKey}
                      onValueChange={IGNORE_VALUE_CHANGE}
                    />
                  ))}
                  {array.mutations.remove ? (
                    <div className="studio-records__actions">
                      <button
                        type="button"
                        ref={(element) => {
                          const key = String(row.rowKey);
                          if (element === null) removeButtons.current.delete(key);
                          else removeButtons.current.set(key, element);
                        }}
                        onClick={() => removeRow(row.rowKey, index)}
                      >
                        {copy.form.removeRow(removeName)}
                      </button>
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {array.mutations.append ? (
        <div className="studio-records__actions">
          <button
            type="button"
            ref={(element) => {
              addButton.current = element;
            }}
            onClick={appendRow}
          >
            {copy.form.addRow()}
          </button>
        </div>
      ) : null}
      {refusal === undefined ? null : (
        <div className="studio-records__refusal" role="alert">
          <p>{refusal.action === 'add' ? copy.form.rowAddFailed() : copy.form.rowRemoveFailed()}</p>
          <p>{refusal.detail ?? copy.form.rowRefused()}</p>
        </div>
      )}
      <p aria-live="polite" data-rows-status="">
        {statusText}
      </p>
    </fieldset>
  );
}
