import { assertNever, meetAccess, sameWireValue } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  FieldAccess,
  FormFieldState,
  LayoutNodeView,
  LayoutReadoutView,
  LayoutStepView,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { FieldFacts } from './fields.js';
import { bindingErrors } from './errors.js';
import { fieldsByIdOf } from './form-state-index.js';
import { messageFormatter } from './messages.js';
import type { MissingMessageArgumentHandler } from './messages.js';
import type { SessionEngine, SessionFormState } from '../session-engine.js';
import type { SessionPresentation } from '../session-source.js';

/**
 * What a section, step or any other layout node states for a renderer.
 *
 * The chrome itself is the presentation channel's answer: visibility, the resolved title text
 * and the summary card's readouts. The error facts are the form channel's, folded for a
 * collapsed container so an accordion badge can state how many failures it hides; `access` is
 * the meet of the member fields' resolved answers, never a second overlay resolution.
 */
export interface LayoutSlice {
  readonly nodeId: string;
  readonly kind: LayoutNodeView['kind'];
  readonly visible: boolean;
  readonly access: FieldAccess;
  /**
   * The node's own text at the artifact's default locale.
   *
   * This is a convenience, not the only answer: a structured argument (money, a date, an
   * instant, a `timeslot`, a percentage) has no plain spelling, so it resolves to the message
   * key. A host rendering such a message, or another locale, reads `messageKey` and
   * `messageParams` through its own formatter, or passes that formatter to
   * `useLayoutNode`/`useSection`.
   */
  readonly text: string;
  /** The message key this node's own text is written under, when it states one. */
  readonly messageKey: string | undefined;
  /** The arguments `messageKey` interpolates, resolved from the presentation channel. */
  readonly messageParams: Readonly<Record<string, WireValue>> | undefined;
  readonly readouts: readonly LayoutReadoutView[];
  readonly hasErrors: boolean;
  readonly errorCount: number;
}

const NO_READOUTS: readonly LayoutReadoutView[] = Object.freeze([]);

/** The node one id names, or `undefined` when the artifact declares none. */
export function findLayoutNode(
  views: readonly LayoutNodeView[],
  nodeId: string,
): LayoutNodeView | undefined {
  for (const node of views) {
    if (node.nodeId === nodeId) return node;
    const found = findLayoutNode(childrenOf(node), nodeId);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The section node one layout anchor names, or `undefined` when the layout declares none. */
export function findLayoutSection(
  views: readonly LayoutNodeView[],
  sectionId: string,
): LayoutNodeView | undefined {
  for (const node of views) {
    if (node.kind === 'section' && node.sectionId === sectionId) return node;
    const found = findLayoutSection(childrenOf(node), sectionId);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The steps of the form's wizard, in authored order.
 *
 * A wizard is declared at most once and holds only steps, so an artifact that carries none
 * answers an empty list rather than inventing a single-page flow.
 */
export function wizardSteps(views: readonly LayoutNodeView[]): readonly LayoutStepView[] {
  for (const node of views) {
    if (node.kind === 'wizard') return node.children;
  }
  return [];
}

/** The step one id names, wherever the wizard places it. */
export function findStepView(
  views: readonly LayoutNodeView[],
  stepId: string,
): LayoutStepView | undefined {
  for (const node of views) {
    if (node.kind === 'step' && node.stepId === stepId) return node;
    const found = findStepView(childrenOf(node), stepId);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The children a container node holds; a leaf holds none. */
function childrenOf(node: LayoutNodeView): readonly LayoutNodeView[] {
  switch (node.kind) {
    case 'section':
    case 'group':
    case 'step':
    case 'wizard':
      return node.children;
    case 'field':
    case 'heading':
    case 'callout':
    case 'divider':
    case 'sop_block':
    case 'summary_card':
      return [];
    default:
      return assertNever(node);
  }
}

/**
 * One node's slice, with the error facts a collapsed container needs.
 *
 * A member of an array has no bindable field value, so its rows answer for it; a container
 * answers for itself and for every row it holds. Only visible bindings count, because a
 * failure the host may not show is not one an accordion badge can name.
 */
export function layoutSliceOf(
  node: LayoutNodeView,
  presentation: SessionPresentation,
  engine: SessionEngine,
  form: SessionFormState,
  facts: ReadonlyMap<string, FieldFacts>,
  byId: ReadonlyMap<string, FormFieldState> = fieldsByIdOf(form),
  onMissingArgument?: MissingMessageArgumentHandler,
): LayoutSlice {
  const fieldIds = fieldLeavesOf(node);
  let access: FieldAccess = 'read_write';
  let errorCount = 0;
  for (const fieldId of fieldIds) {
    const field = byId.get(fieldId);
    if (field === undefined) continue;
    access = meetAccess(access, field.access);
    const fact = facts.get(fieldId);
    if (fact !== undefined && fact.arrayContainerId === undefined && field.visible) {
      const state = engine.getField(fieldId);
      if (state.visible) errorCount += blockingCount(state);
    }
    for (const row of field.rows ?? []) {
      const state = engine.getField(fieldId, row.rowKey);
      if (state.visible) errorCount += blockingCount(state);
    }
    // An item member has no field-level value: its access is the member declaration's answer
    // and every failure it raises lives on its own rows. Fold both, so a section holding an
    // array reports the failures its member rows hide and the access a section badge shows.
    if (
      fact !== undefined &&
      fact.arrayContainerId === undefined &&
      fact.field.primitive === 'array'
    ) {
      for (const member of facts.values()) {
        if (member.arrayContainerId !== fieldId) continue;
        const memberField = byId.get(member.field.fieldId);
        if (memberField === undefined) continue;
        access = meetAccess(access, memberField.access);
        for (const row of field.rows ?? []) {
          const state = engine.getField(memberField.fieldId, row.rowKey);
          if (state.visible) errorCount += blockingCount(state);
        }
      }
    }
    // A single record has one value and no rows: fold each member's own binding, so a section
    // badge counts the failures inside the group even though only the container was placed.
    if (
      fact !== undefined &&
      fact.arrayContainerId === undefined &&
      fact.field.primitive === 'record'
    ) {
      for (const member of fact.field.fields ?? []) {
        const memberField = byId.get(member.fieldId);
        if (memberField === undefined) continue;
        access = meetAccess(access, memberField.access);
        if (!memberField.visible) continue;
        const state = engine.getField(member.fieldId);
        if (state.visible) errorCount += blockingCount(state);
      }
    }
  }
  const message = messageOf(node, presentation, onMissingArgument);
  return Object.freeze({
    nodeId: node.nodeId,
    kind: node.kind,
    visible: node.visible,
    access,
    text: message.text,
    messageKey: message.key,
    messageParams: message.params,
    readouts: readoutsOf(node),
    hasErrors: errorCount > 0,
    errorCount,
  });
}

/**
 * Whether two layout passes state the same chrome.
 *
 * The comparison is over the published view, not a hash, so a record edit that moves no
 * visibility, message or readout keeps the array identity a `useLayout` consumer already
 * rendered. Properties are built in one order by one function, so text equality is enough.
 */
export function sameLayoutViews(
  left: readonly LayoutNodeView[],
  right: readonly LayoutNodeView[],
): boolean {
  // A structural walk, not two serialisations: the comparison runs on every publish, and
  // building two full JSON strings to decide "unchanged" allocated more than the pass it guards.
  return sameViewValue(left, right);
}

/** Structural equality of two published view trees, with no string built. */
function sameViewValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => sameViewValue(value, right[index]));
  }
  if (typeof left !== 'object' || left === null) return false;
  if (typeof right !== 'object' || right === null) return false;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(right, key)) return false;
    if (!sameViewValue(Reflect.get(left, key), Reflect.get(right, key))) return false;
  }
  return true;
}

/**
 * Per-member equality checks covering every key of `LayoutSlice`.
 *
 * `satisfies Record<keyof LayoutSlice, ...>` fails typecheck whenever a member is added to or
 * removed from `LayoutSlice` without updating this table.
 */
const LAYOUT_SLICE_EQUALITY = {
  nodeId: (left, right) => left.nodeId === right.nodeId,
  kind: (left, right) => left.kind === right.kind,
  visible: (left, right) => left.visible === right.visible,
  access: (left, right) => left.access === right.access,
  text: (left, right) => left.text === right.text,
  messageKey: (left, right) => left.messageKey === right.messageKey,
  errorCount: (left, right) => left.errorCount === right.errorCount,
  hasErrors: (left, right) => left.hasErrors === right.hasErrors,
  messageParams: (left, right) => sameMessageParams(left.messageParams, right.messageParams),
  readouts: (left, right) => sameReadouts(left.readouts, right.readouts),
} satisfies Record<keyof LayoutSlice, (left: LayoutSlice, right: LayoutSlice) => boolean>;

const LAYOUT_SLICE_CHECKS: readonly ((left: LayoutSlice, right: LayoutSlice) => boolean)[] =
  Object.values(LAYOUT_SLICE_EQUALITY);

/** Whether two slices state the same facts, so an unrelated publish keeps the identity. */
export function sameLayoutSlice(left: LayoutSlice, right: LayoutSlice): boolean {
  for (const same of LAYOUT_SLICE_CHECKS) {
    if (!same(left, right)) return false;
  }
  return true;
}

function sameMessageParams(
  left: Readonly<Record<string, WireValue>> | undefined,
  right: Readonly<Record<string, WireValue>> | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameWireValue(left[key], right[key]))
  );
}

function sameReadouts(
  left: readonly LayoutReadoutView[],
  right: readonly LayoutReadoutView[],
): boolean {
  return (
    left.length === right.length &&
    left.every((readout, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        readout.labelKey === other.labelKey &&
        sameWireValue(readout.value, other.value)
      );
    })
  );
}

/** The blocking failures one binding's derived state reports. */
function blockingCount(state: ReturnType<SessionEngine['getField']>): number {
  let count = 0;
  for (const error of bindingErrors(state).errors) {
    if (error.blocking) count += 1;
  }
  return count;
}

/** Every field leaf a node places, depth first. */
function fieldLeavesOf(node: LayoutNodeView): readonly string[] {
  if (node.kind === 'field') return [node.fieldId];
  const leaves: string[] = [];
  for (const child of childrenOf(node)) leaves.push(...fieldLeavesOf(child));
  return leaves;
}

/** The message a node states at the artifact's default locale, and what a host needs to restate it. */
interface NodeMessage {
  readonly key: string | undefined;
  readonly params: Readonly<Record<string, WireValue>> | undefined;
  readonly text: string;
}

/** The message a node states at the artifact's default locale; empty when it states none. */
function messageOf(
  node: LayoutNodeView,
  presentation: SessionPresentation,
  onMissingArgument?: MissingMessageArgumentHandler,
): NodeMessage {
  const key = primaryKeyOf(node);
  if (key === undefined) return { key: undefined, params: undefined, text: '' };
  const params = 'params' in node ? node.params : undefined;
  const format = messageFormatter(presentation, undefined, undefined, onMissingArgument);
  return { key, params, text: format(key, params ?? {}) };
}

/** The message key a node's own text is written under. */
function primaryKeyOf(node: LayoutNodeView): string | undefined {
  switch (node.kind) {
    case 'section':
    case 'group':
    case 'step':
    case 'heading':
    case 'summary_card':
      return node.titleKey;
    case 'callout':
    case 'sop_block':
      return node.textKey;
    case 'field':
    case 'divider':
    case 'wizard':
      return undefined;
    default:
      return assertNever(node);
  }
}

/** A summary card's readouts, and none for every other node. */
function readoutsOf(node: LayoutNodeView): readonly LayoutReadoutView[] {
  return node.kind === 'summary_card' ? (node.readouts ?? NO_READOUTS) : NO_READOUTS;
}

/**
 * Maps every declared field id (including nested record and array members) placed under a wizard
 * step to that step's `stepId`.
 *
 * Host-neutral and pure: returns an empty map when the layout declares no wizard steps. A member
 * declared inside a placed record or array container inherits its enclosing container's step so
 * row-member and nested-member issues resolve to the step that renders their container.
 */
export function fieldStepMap(
  layout: readonly LayoutNodeView[],
  fields: readonly CompiledField[],
): ReadonlyMap<string, string> {
  const steps = wizardSteps(layout);
  if (steps.length === 0) return new Map();
  const declarations = new Map<string, CompiledField>();
  const indexFields = (entries: readonly CompiledField[]): void => {
    for (const entry of entries) {
      declarations.set(entry.fieldId, entry);
      if (entry.fields !== undefined) indexFields(entry.fields);
    }
  };
  indexFields(fields);
  const byField = new Map<string, string>();
  const assign = (fieldId: string, stepId: string): void => {
    if (byField.has(fieldId)) return;
    byField.set(fieldId, stepId);
    for (const member of declarations.get(fieldId)?.fields ?? []) {
      assign(member.fieldId, stepId);
    }
  };
  for (const step of steps) {
    for (const fieldId of fieldLeavesOf(step)) {
      assign(fieldId, step.stepId);
    }
  }
  return byField;
}
