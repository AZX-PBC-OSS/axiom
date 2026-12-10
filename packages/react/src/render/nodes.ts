import type {
  CompiledField,
  Control,
  LayoutNodeView,
  LayoutTone,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { assertNever } from '@azx-pbc/axiom-runtime';
import { getInputHints } from '../hints.js';
import type { InputHints } from '../hints.js';
import { fieldDomId } from '../field-props.js';
import type { RenderTranslate } from '../store/messages.js';

export type { RenderTranslate } from '../store/messages.js';

/**
 * The host-neutral render tree: one layout walked into the nodes a host paints.
 *
 * The tree is a total function of the closed layout and control unions. A node states what it
 * is — a section, a container, a control, an error — and never which document it came from, so
 * one renderer paints any artifact and a host's adapter chooses markup, not structure. Text is
 * resolved before the tree is built: the caller passes the message formatter for the locale it
 * renders, so a locale switch re-translates the chrome without recompiling the artifact.
 *
 * Field leaves name their binding (`fieldId`, `rowKey`) because a control must bind to a
 * session; the adapter reads that binding with `useField` and never compares the identifier to
 * anything. Everything the tree exposes is derived from the declarations the layout places.
 */

/** One heading level a host may paint; the layout's depth decides it. */
export type RenderHeadingLevel = 2 | 3 | 4 | 5 | 6;

/** One read-only label/value pair a summary card shows. */
export interface RenderReadout {
  readonly label: string;
  /** The value the presentation channel decided, or absent when it could not decide one. */
  readonly value?: WireValue;
}

/**
 * One control leaf, or one member of a record container.
 *
 * The declaration travels whole because a control needs its options, its items, its signature
 * coverage and a money amount's own domain to be rendered at all.
 */
export interface RenderControlNode {
  readonly kind: 'field';
  readonly nodeId: string;
  readonly fieldId: string;
  readonly control: Control;
  readonly declaration: CompiledField;
  readonly label: string;
  readonly description?: string;
  readonly placeholder?: string;
  /** How many of its parent's columns the control spans. */
  readonly colSpan: number;
  readonly hints: InputHints;
}

/** A repeating record: the container's facts plus one control or container per declared member. */
export interface RenderRecordsNode {
  readonly kind: 'records';
  readonly nodeId: string;
  readonly fieldId: string;
  readonly label: string;
  readonly description?: string;
  readonly colSpan: number;
  readonly members: readonly RenderMemberNode[];
  /**
   * The member that names a natural row, absent when the host assigns row keys.
   *
   * An adapter that offers "add row" needs it: the value a new row starts from must carry the
   * identity the record already keys by, and the host is the only layer that can write one.
   */
  readonly naturalKey?: string;
}

/**
 * One non-repeating record placed as a group: the record's label and its members' controls.
 *
 * A single record has exactly one instance, so nothing about the array machinery applies: there
 * is no row key, no add or remove, and no per-row binding. Each member is a control bound by its
 * own declared `fieldId` — the identifier the reader already resolves for an expression member
 * path such as `f_vehicle.f_vin` — so its value lives inside the container's value without a
 * second spelling. The record's own `visible` rule and access answer reach its members through
 * the same visibility index a rule reads, so a placement that hides the record paints none of
 * them; its `onHide` policy decides the submission as it does for any hidden container.
 */
export interface RenderRecordNode {
  readonly kind: 'record';
  readonly nodeId: string;
  readonly fieldId: string;
  readonly label: string;
  readonly description?: string;
  readonly colSpan: number;
  readonly members: readonly RenderMemberNode[];
}

/**
 * One member of a record or record array: a control, or a container that is itself a member.
 *
 * A container member is not a tree node placed by the layout; it is a declared member whose
 * value lives inside its parent's value. It carries the same node kinds a placed container does,
 * so an adapter recurses into it instead of refusing a document the compiler admitted.
 */
type RenderMemberNode = RenderControlNode | RenderRecordNode | RenderRecordsNode;

interface RenderContainerBase {
  readonly nodeId: string;
  readonly sectionId?: string;
  readonly description?: string;
  readonly level: RenderHeadingLevel;
  readonly children: readonly RenderNode[];
}

/** A titled section: the layout's top-level container, or one nested inside another. */
export interface RenderSectionNode extends RenderContainerBase {
  readonly kind: 'section';
  readonly title: string;
  readonly columns: number;
  readonly collapsible: boolean;
  readonly defaultExpanded?: boolean;
}

/**
 * A grouping inside a section or step.
 *
 * Its title is optional because a group's `titleKey` is: the metaschema requires one on a
 * section, step, heading, SOP block and summary card, and lets a group state none. A host
 * paints no heading for it then, rather than a heading with no name.
 */
export interface RenderGroupNode extends RenderContainerBase {
  readonly kind: 'group';
  readonly title?: string;
  readonly columns: number;
  readonly collapsible: boolean;
  readonly defaultExpanded?: boolean;
}

/** One page of a branching flow. The host's wizard cursor decides which one is shown. */
export interface RenderStepNode extends RenderContainerBase {
  readonly kind: 'step';
  readonly stepId: string;
  readonly title: string;
  readonly columns: number;
}

/**
 * The flow that holds the steps; at most one is declared, at the top level.
 *
 * The host owns the cursor, so the tree states it: `currentStepId` is the step the caller named
 * in `RenderLayoutInput.stepId`, and `children` then holds that step alone. Without a named step
 * the children are every visible step in authored order and `currentStepId` is absent, which is
 * what a host painting its own step list wants.
 */
export interface RenderWizardNode {
  readonly kind: 'wizard';
  readonly nodeId: string;
  readonly currentStepId?: string;
  readonly children: readonly RenderStepNode[];
}

/** A decorative title with optional supporting text. */
export interface RenderHeadingNode {
  readonly kind: 'heading';
  readonly nodeId: string;
  readonly level: RenderHeadingLevel;
  readonly title: string;
  readonly body?: string;
}

/** Presentation-only emphasis. */
export interface RenderCalloutNode {
  readonly kind: 'callout';
  readonly nodeId: string;
  readonly tone: LayoutTone;
  readonly title?: string;
  readonly body: string;
}

/** A horizontal rule. */
export interface RenderDividerNode {
  readonly kind: 'divider';
  readonly nodeId: string;
}

/** Standard operating procedure text. */
export interface RenderSopBlockNode {
  readonly kind: 'sop_block';
  readonly nodeId: string;
  /**
   * The heading level the block's title is painted at.
   *
   * The layout walk already knows the depth: a block placed inside a section is one level below
   * it. An adapter that hard-codes a level skips one on every document whose chrome sits at a
   * depth other than the one it guessed (`WCAG 1.3.1`, `2.4.10`), so the tree states it.
   */
  readonly level: RenderHeadingLevel;
  readonly title: string;
  readonly body?: string;
}

/** A read-only summary: decided readouts plus declared fields a host reads live. */
export interface RenderSummaryCardNode {
  readonly kind: 'summary_card';
  readonly nodeId: string;
  /** The heading level the card's title is painted at, from where the layout placed the card. */
  readonly level: RenderHeadingLevel;
  readonly title: string;
  readonly body?: string;
  readonly readouts: readonly RenderReadout[];
  readonly fields: readonly { readonly fieldId: string; readonly label: string }[];
}

/** One reason a submit is blocked, with the field it names where the artifact names one. */
export interface RenderErrorItem {
  readonly fieldId?: string;
  readonly label?: string;
  readonly message: string;
  /**
   * The element this item is about, so the announcement can be a set of links to the controls it
   * names rather than a list a reader has to search the page for.
   *
   * An element id, as `field.a11y.controlId` states it: `bindingKey` itself may carry whitespace
   * from a natural row key, so a row-scoped failure passes `fieldDomId(idPrefix, bindingKey)`,
   * and every id carries the session prefix. When the caller names none, the field's control id
   * under `RenderErrorSummaryInput.idPrefix` is used. A reason about the record rather than a
   * field points at the announcement itself, `error_summary`.
   */
  readonly targetId: string;
  /** The wizard step that places this item's control, when the layout declares one. */
  readonly stepId?: string | undefined;
}

/** The announced summary of every blocking reason, painted above the form. */
export interface RenderErrorSummaryNode {
  readonly kind: 'error_summary';
  readonly nodeId: string;
  readonly items: readonly RenderErrorItem[];
}

/** One node of the host-neutral render tree. */
export type RenderNode =
  | RenderSectionNode
  | RenderGroupNode
  | RenderWizardNode
  | RenderStepNode
  | RenderControlNode
  | RenderRecordsNode
  | RenderRecordNode
  | RenderHeadingNode
  | RenderCalloutNode
  | RenderDividerNode
  | RenderSopBlockNode
  | RenderSummaryCardNode
  | RenderErrorSummaryNode;

/** One blocking reason, already resolved to the text this locale renders. */
export interface RenderErrorInput {
  readonly fieldId?: string | undefined;
  /**
   * The element id the item is about; defaults to the field's control id under the session prefix.
   *
   * Refused-submit focus in `@azx-pbc/axiom-web` only considers painted targets whose id starts
   * with the session prefix (`fieldDomId(idPrefix, '')`), so a host `extraItems` entry that should
   * participate in refused-submit focus must use a session-prefixed id. Summary links follow any
   * painted `targetId`.
   */
  readonly targetId?: string | undefined;
  /** The wizard step that places this item's control, when the layout declares one. */
  readonly stepId?: string | undefined;
  readonly message: string;
}

/** Everything one layout walk reads. */
export interface RenderLayoutInput {
  readonly layout: readonly LayoutNodeView[];
  readonly fields: readonly CompiledField[];
  readonly translate: RenderTranslate;
  /**
   * The wizard step on the screen, when the host has one.
   *
   * Named, the wizard node carries that step alone and states it in `currentStepId`, so a
   * paint-the-tree adapter needs no lookup of its own. A step the presentation channel hid (or an
   * id the artifact never declared) is ignored rather than emptying the wizard: the caller gets
   * every visible step, which is the safe answer for a cursor that outlived its step.
   */
  readonly stepId?: string | undefined;
}

/** The declaration one identifier names, including a member nested in a record or array. */
function indexDeclarations(fields: readonly CompiledField[]): ReadonlyMap<string, CompiledField> {
  const index = new Map<string, CompiledField>();
  const visit = (declarations: readonly CompiledField[]): void => {
    for (const declaration of declarations) {
      index.set(declaration.fieldId, declaration);
      if (declaration.fields !== undefined) visit(declaration.fields);
    }
  };
  visit(fields);
  return index;
}

/** The next heading level below `level`, clamped to the last level a heading has. */
function deeper(level: RenderHeadingLevel): RenderHeadingLevel {
  switch (level) {
    case 2:
      return 3;
    case 3:
      return 4;
    case 4:
      return 5;
    case 5:
    case 6:
      return 6;
    default:
      return assertNever(level);
  }
}

/** A declared control, defaulting to plain text for a scalar that states none. */
function controlOf(declaration: CompiledField): Control {
  return declaration.control ?? 'text';
}

/** The optional members of a compiled declaration, spelled once for the tree. */
function chromeOf(declaration: CompiledField, translate: RenderTranslate) {
  return {
    ...(declaration.descriptionKey === undefined
      ? {}
      : { description: translate(declaration.descriptionKey) }),
    ...(declaration.placeholderKey === undefined
      ? {}
      : { placeholder: translate(declaration.placeholderKey) }),
  };
}

function controlNode(
  nodeId: string,
  declaration: CompiledField,
  colSpan: number,
  translate: RenderTranslate,
): RenderControlNode {
  const control = controlOf(declaration);
  return {
    kind: 'field',
    nodeId,
    fieldId: declaration.fieldId,
    control,
    declaration,
    label: labelOf(declaration, translate),
    colSpan,
    hints: getInputHints(control),
    ...chromeOf(declaration, translate),
  };
}

/** The three node kinds a record member can become. */
type MemberOutcome = RenderControlNode | RenderRecordNode | RenderRecordsNode;

/**
 * One declared member as a tree node: a control, a single record, or a repeating record.
 *
 * A member declaration is not placed by the layout, so its node id is derived from its parent's
 * and its span is the one cell it occupies. A member that is itself a container recurses through
 * `containerMembers`; a valid artifact therefore has no shape that reaches `renderLayout` and
 * throws.
 */
function memberNode(
  nodeId: string,
  declaration: CompiledField,
  colSpan: number,
  translate: RenderTranslate,
): MemberOutcome {
  if (declaration.fields === undefined) {
    return controlNode(nodeId, declaration, colSpan, translate);
  }
  if (declaration.primitive === 'array') {
    return {
      kind: 'records',
      nodeId,
      fieldId: declaration.fieldId,
      label: labelOf(declaration, translate),
      colSpan,
      members: containerMembers(nodeId, declaration.fields, translate),
      ...(declaration.rowKey?.mode === 'natural' && declaration.rowKey.fieldId !== undefined
        ? { naturalKey: declaration.rowKey.fieldId }
        : {}),
      ...chromeOf(declaration, translate),
    };
  }
  if (declaration.primitive === 'record') {
    return {
      kind: 'record',
      nodeId,
      fieldId: declaration.fieldId,
      label: labelOf(declaration, translate),
      colSpan,
      members: containerMembers(nodeId, declaration.fields, translate),
      ...chromeOf(declaration, translate),
    };
  }
  // A container of any other primitive is not a shape the grammar declares; refusing it here
  // keeps the tree total if a hand-built artifact carries one.
  throw new Error(
    `@azx-pbc/axiom-react: the layout places the ${declaration.primitive} ${declaration.fieldId} at ${nodeId}, which declares members but is neither a record nor an array`,
  );
}

/** A declaration's label, or its identifier when the document states no label key. */
function labelOf(declaration: CompiledField, translate: RenderTranslate): string {
  return declaration.labelKey === undefined ? declaration.fieldId : translate(declaration.labelKey);
}

/** One node per declared member of a container, recursing into a container member. */
function containerMembers(
  nodeId: string,
  members: readonly CompiledField[],
  translate: RenderTranslate,
): readonly RenderMemberNode[] {
  return members.map((member, index) =>
    memberNode(`${nodeId}.members[${String(index)}]`, member, 1, translate),
  );
}

/** One placed field: a control, a single record's members, or a repeating record's members. */
function fieldNode(
  view: LayoutNodeView & { readonly kind: 'field' },
  declarations: ReadonlyMap<string, CompiledField>,
  translate: RenderTranslate,
): RenderControlNode | RenderRecordNode | RenderRecordsNode {
  const declaration = declarations.get(view.fieldId);
  if (declaration === undefined) {
    throw new Error(
      `@azx-pbc/axiom-react: the layout places ${view.fieldId} at ${view.nodeId}, and the artifact declares no such field`,
    );
  }
  return memberNode(view.nodeId, declaration, view.colSpan, translate);
}

/** One node's tree, or `undefined` when the presentation channel hid it. */
function nodeOf(
  view: LayoutNodeView,
  level: RenderHeadingLevel,
  declarations: ReadonlyMap<string, CompiledField>,
  translate: RenderTranslate,
  stepId: string | undefined,
): RenderNode | undefined {
  if (!view.visible) return undefined;
  const children = (
    nodes: readonly LayoutNodeView[],
    childLevel: RenderHeadingLevel,
  ): readonly RenderNode[] =>
    nodes.flatMap((child) => {
      const node = nodeOf(child, childLevel, declarations, translate, stepId);
      return node === undefined ? [] : [node];
    });
  switch (view.kind) {
    case 'section':
      return {
        kind: 'section',
        nodeId: view.nodeId,
        ...(view.sectionId === undefined ? {} : { sectionId: view.sectionId }),
        title: translate(view.titleKey),
        ...(view.descriptionKey === undefined
          ? {}
          : { description: translate(view.descriptionKey) }),
        level,
        columns: view.columns,
        collapsible: view.collapsible,
        ...(view.defaultExpanded === undefined ? {} : { defaultExpanded: view.defaultExpanded }),
        children: children(view.children, deeper(level)),
      };
    case 'group':
      return {
        kind: 'group',
        nodeId: view.nodeId,
        ...(view.titleKey === undefined ? {} : { title: translate(view.titleKey) }),
        ...(view.descriptionKey === undefined
          ? {}
          : { description: translate(view.descriptionKey) }),
        level,
        columns: view.columns,
        collapsible: view.collapsible,
        ...(view.defaultExpanded === undefined ? {} : { defaultExpanded: view.defaultExpanded }),
        children: children(view.children, deeper(level)),
      };
    case 'wizard': {
      const steps = view.children.flatMap((step) => {
        const node = nodeOf(step, 2, declarations, translate, stepId);
        return node !== undefined && node.kind === 'step' ? [node] : [];
      });
      // A named step that is present narrows the wizard to it; one that is absent (hidden by the
      // presentation channel, or retired from the artifact) leaves every visible step in place.
      const current =
        stepId === undefined ? undefined : steps.find((step) => step.stepId === stepId);
      return {
        kind: 'wizard',
        nodeId: view.nodeId,
        ...(current === undefined ? {} : { currentStepId: current.stepId }),
        children: current === undefined ? steps : [current],
      };
    }
    case 'step':
      return {
        kind: 'step',
        nodeId: view.nodeId,
        ...(view.sectionId === undefined ? {} : { sectionId: view.sectionId }),
        stepId: view.stepId,
        title: translate(view.titleKey),
        ...(view.descriptionKey === undefined
          ? {}
          : { description: translate(view.descriptionKey) }),
        level,
        columns: view.columns,
        children: children(view.children, deeper(level)),
      };
    case 'field':
      return fieldNode(view, declarations, translate);
    case 'heading':
      return {
        kind: 'heading',
        nodeId: view.nodeId,
        level,
        title: translate(view.titleKey),
        ...(view.textKey === undefined ? {} : { body: translate(view.textKey) }),
      };
    case 'callout':
      return {
        kind: 'callout',
        nodeId: view.nodeId,
        tone: view.tone,
        ...(view.titleKey === undefined ? {} : { title: translate(view.titleKey) }),
        body: translate(view.textKey, view.params),
      };
    case 'divider':
      return { kind: 'divider', nodeId: view.nodeId };
    case 'sop_block':
      return {
        kind: 'sop_block',
        nodeId: view.nodeId,
        level,
        title: translate(view.titleKey),
        ...(view.textKey === undefined ? {} : { body: translate(view.textKey, view.params) }),
      };
    case 'summary_card':
      return {
        kind: 'summary_card',
        nodeId: view.nodeId,
        level,
        title: translate(view.titleKey),
        ...(view.textKey === undefined ? {} : { body: translate(view.textKey, view.params) }),
        readouts: (view.readouts ?? []).map((readout) => ({
          label: translate(readout.labelKey),
          ...(readout.value === undefined ? {} : { value: readout.value }),
        })),
        fields: (view.fields ?? []).flatMap((fieldId) => {
          const declaration = declarations.get(fieldId);
          return declaration === undefined
            ? []
            : [{ fieldId, label: labelOf(declaration, translate) }];
        }),
      };
    default:
      return assertNever(view);
  }
}

/** Everything the announced error summary is built from. */
export interface RenderErrorSummaryInput {
  /** The blocking reasons, in the order the session reports them. */
  readonly errors: readonly RenderErrorInput[];
  readonly fields: readonly CompiledField[];
  readonly translate: RenderTranslate;
  /**
   * The prefix the form session's controls use, from `useIdPrefix()`.
   *
   * An item that names a field and no explicit `targetId` is an element id on the page, and the
   * only correct one is the control's own (`field.a11y.controlId`), which begins with this
   * prefix. Passing it is what keeps the announcement pointing inside its own provider: two forms
   * over one artifact declare the same field ids, so a summary built from `fieldId` alone links a
   * reader to the first form's control. A row-scoped reason still supplies its own `targetId`,
   * because the tree does not know the row.
   */
  readonly idPrefix: string;
  /**
   * The id the summary element itself carries.
   *
   * A reason about the record rather than a field has nowhere else to point, so an item links at
   * this element. A host that renders the summary passes the id it gave that element; without it
   * the item links at `error_summary`, which is the documented default and not an element a host
   * is obliged to create.
   */
  readonly summaryId?: string | undefined;
}

/**
 * The announced summary of every blocking reason, or nothing when none blocks.
 *
 * It is built apart from the layout walk, and on purpose: a reason appears and disappears on
 * almost every keystroke, while the tree it sits above is stable. A host renders this beside the
 * tree, so a keystroke that adds a failure re-renders the announcement and not the form.
 */
export function renderErrorSummary(
  input: RenderErrorSummaryInput,
): RenderErrorSummaryNode | undefined {
  if (input.errors.length === 0) return undefined;
  const declarations = indexDeclarations(input.fields);
  return {
    kind: 'error_summary',
    nodeId: 'error_summary',
    items: input.errors.map((error) => {
      // The element the item is about: the caller's when it knows the row, else the control the
      // field is painted as (`fieldDomId` under this session's prefix), else the announcement
      // itself for a reason about the record.
      const targetId =
        error.targetId ??
        (error.fieldId === undefined
          ? (input.summaryId ?? 'error_summary')
          : fieldDomId(input.idPrefix, error.fieldId));
      const step = error.stepId === undefined ? {} : { stepId: error.stepId };
      if (error.fieldId === undefined) return { message: error.message, targetId, ...step };
      const declaration = declarations.get(error.fieldId);
      return {
        fieldId: error.fieldId,
        message: error.message,
        targetId,
        ...step,
        ...(declaration === undefined ? {} : { label: labelOf(declaration, input.translate) }),
      };
    }),
  };
}

/**
 * The first `row_<n>` key the current rows do not already hold.
 *
 * The key is derived from the record rather than from a counter in a component: a wizard unmounts
 * the step it is not painting, so component state starts again at one while the rows it already
 * appended are still in the record. The engine refuses a duplicate natural key, and a refusal
 * thrown from a handler would leave the counter repeating itself on every later click.
 */
export function freeNaturalKey(rows: readonly { readonly rowKey: string | number }[]): string {
  const taken = new Set(rows.map((row) => String(row.rowKey)));
  // The search starts at one, not at the row count: rows may hold authored natural keys
  // (`kitchen`, `garage`), so `row_1` can be free while the list already holds two rows.
  let candidate = 1;
  while (taken.has(`row_${String(candidate)}`)) candidate += 1;
  return `row_${String(candidate)}`;
}

/**
 * Whether a natural-key string is one `freeNaturalKey` minted rather than text the reader authored.
 *
 * Kept beside `freeNaturalKey` so the minting convention and its display fallback share one owner
 * across web and native adapters.
 */
function isGeneratedNaturalKey(value: string): boolean {
  return /^row_\d+$/u.test(value);
}

/**
 * A row's accessible and visible name, falling back to the container label and 1-based position.
 *
 * `rowName` is resolved by the runtime from the declaration's addressing (`natural` and `value`
 * rows carry their key text; `assigned` rows carry `undefined`). Keys minted by `freeNaturalKey`
 * (`row_1`, `row_2`, …) fall back to the positional label so newly added natural-key rows never
 * speak raw placeholder ids on either web or native.
 */
export function renderRowName(label: string, rowName: string | undefined, index: number): string {
  return rowName === undefined || rowName === '' || isGeneratedNaturalKey(rowName)
    ? `${label} ${String(index + 1)}`
    : rowName;
}

/**
 * Walks one layout into the render tree a host paints.
 *
 * Every visible node contributes exactly one tree node of a kind the closed grammar names, and
 * the walk is exhaustive: a layout kind added to the grammar fails typecheck here rather than
 * disappearing from the screen. A hidden node contributes nothing. The tree is a pure function
 * of the layout, the declarations and the formatter, so a host that memoises it keeps the same
 * node objects — and the same child renders — across a value edit that moves no chrome.
 */
export function renderLayout(input: RenderLayoutInput): readonly RenderNode[] {
  const declarations = indexDeclarations(input.fields);
  return input.layout.flatMap((view) => {
    const node = nodeOf(view, 2, declarations, input.translate, input.stepId);
    return node === undefined ? [] : [node];
  });
}
