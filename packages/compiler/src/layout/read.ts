import { isRecord } from '@azx-pbc/axiom-runtime';
import { listAt, textAt } from '../compile/document.js';

/**
 * The wire read of the layout tree: the validated document's layout as a total list of raw
 * nodes, each carrying the members it spelled and its path.
 *
 * The read never throws and never casts a spelling to a kind. The closed metaschema has
 * already admitted the value, so a kind outside the grammar is evidence for a
 * `LAYOUT_STRUCTURE` diagnostic rather than a program invariant; the shape walk reads this
 * tree, and the expression compiler narrows the members it keeps.
 */

/** One readout as the document spelled it, before its expression is compiled. */
export interface RawLayoutReadout {
  readonly path: string;
  readonly labelKey: string | undefined;
  /** The authored or compiled expression slot, narrowed by the expression compiler. */
  readonly value: unknown;
}

/** One layout node as the document spelled it, with every member the walk may inspect. */
export interface RawLayoutNode {
  readonly path: string;
  /** The spelled `kind`, which may name no grammar kind. */
  readonly kind: string;
  /** The member names the node actually states, so an illegal member is visible to the shape walk. */
  readonly members: readonly string[];
  readonly sectionId: string | undefined;
  readonly titleKey: string | undefined;
  readonly descriptionKey: string | undefined;
  readonly textKey: string | undefined;
  readonly stepId: string | undefined;
  readonly gateId: string | undefined;
  readonly fieldId: string | undefined;
  readonly tone: string | undefined;
  readonly columns: number | undefined;
  readonly colSpan: number | undefined;
  readonly collapsible: boolean | undefined;
  readonly defaultExpanded: boolean | undefined;
  readonly hideWhenEmpty: boolean | undefined;
  readonly visibleWhen: unknown;
  readonly params: Readonly<Record<string, unknown>> | undefined;
  readonly readouts: readonly RawLayoutReadout[];
  readonly fields: readonly string[];
  readonly children: readonly RawLayoutNode[];
}

function numberAt(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function booleanAt(record: Record<string, unknown>, key: string): boolean | undefined {
  const value = record[key];
  return typeof value === 'boolean' ? value : undefined;
}

function recordAt(
  record: Record<string, unknown>,
  key: string,
): Readonly<Record<string, unknown>> | undefined {
  const value = record[key];
  return isRecord(value) ? value : undefined;
}

function textListAt(record: Record<string, unknown>, key: string): readonly string[] {
  return listAt(record, key).filter((entry): entry is string => typeof entry === 'string');
}

function readReadout(value: unknown, path: string): RawLayoutReadout {
  if (!isRecord(value)) return { path, labelKey: undefined, value: undefined };
  return { path, labelKey: textAt(value, 'labelKey'), value: value['value'] };
}

function readNode(value: unknown, path: string): RawLayoutNode {
  if (!isRecord(value)) {
    return {
      path,
      kind: typeof value === 'string' ? value : '',
      members: [],
      sectionId: undefined,
      titleKey: undefined,
      descriptionKey: undefined,
      textKey: undefined,
      stepId: undefined,
      gateId: undefined,
      fieldId: undefined,
      tone: undefined,
      columns: undefined,
      colSpan: undefined,
      collapsible: undefined,
      defaultExpanded: undefined,
      hideWhenEmpty: undefined,
      visibleWhen: undefined,
      params: undefined,
      readouts: [],
      fields: [],
      children: [],
    };
  }
  const children = listAt(value, 'children').map((child, index) =>
    readNode(child, `${path}.children[${String(index)}]`),
  );
  return {
    path,
    kind: textAt(value, 'kind') ?? '',
    members: Object.keys(value),
    sectionId: textAt(value, 'sectionId'),
    titleKey: textAt(value, 'titleKey'),
    descriptionKey: textAt(value, 'descriptionKey'),
    textKey: textAt(value, 'textKey'),
    stepId: textAt(value, 'stepId'),
    gateId: textAt(value, 'gateId'),
    fieldId: textAt(value, 'fieldId'),
    tone: textAt(value, 'tone'),
    columns: numberAt(value, 'columns'),
    colSpan: numberAt(value, 'colSpan'),
    collapsible: booleanAt(value, 'collapsible'),
    defaultExpanded: booleanAt(value, 'defaultExpanded'),
    hideWhenEmpty: booleanAt(value, 'hideWhenEmpty'),
    visibleWhen: value['visibleWhen'],
    params: recordAt(value, 'params'),
    readouts: listAt(value, 'readouts').map((readout, index) =>
      readReadout(readout, `${path}.readouts[${String(index)}]`),
    ),
    fields: textListAt(value, 'fields'),
    children,
  };
}

/** The document's layout as a raw tree, in declaration order. */
export function readLayout(document: Record<string, unknown>): readonly RawLayoutNode[] {
  return listAt(document, 'layout').map((node, index) =>
    readNode(node, `$.layout[${String(index)}]`),
  );
}

/**
 * Every layout target the step folds may address, at any nesting depth.
 *
 * The runtime's fold index treats a wizard `step` and a `section` with an anchor as fold
 * targets (`eval/rule/steps.ts`), so a compile check that admitted only steps would refuse a
 * section fold the engine answers. Both are collected here; a section without a `sectionId`
 * is not addressable and contributes nothing.
 */
export function declaredFoldTargets(layout: readonly RawLayoutNode[]): ReadonlySet<string> {
  const targets = new Set<string>();
  const visit = (nodes: readonly RawLayoutNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'step' && node.stepId !== undefined) targets.add(node.stepId);
      if (node.kind === 'section' && node.sectionId !== undefined) {
        targets.add(node.sectionId);
      }
      visit(node.children);
    }
  };
  visit(layout);
  return targets;
}
