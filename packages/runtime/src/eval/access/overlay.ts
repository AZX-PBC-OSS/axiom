import { AxiomError } from '../../model/errors.js';
import { isSafeInteger } from '../../model/integer.js';
import { compareCodePoints } from '../../expr/strings.js';
import type { AccessOverlay, AccessOverlayRule } from '../../model/access.js';
import type { CompiledField, FieldAccess, FieldRef } from '../../model/types.js';
import { rowKeyToken } from '../../model/wire.js';
import type { AccessProjection } from './projection.js';
import { fieldKey, permitsReadOf, resolveProjectedAccess } from './projection.js';

/**
 * The 4-level overlay resolver, `spec/semantics/access-v1.md` section 2.
 *
 * One authority owns the specificity order, the 5×5 meet table and the resolution of a host
 * overlay into the projection every read consults. A read is then a map lookup rather than a
 * second walk of the rules, and the report's projection, the reader's answer and the UI
 * binding cannot disagree about which level won.
 *
 * The resolution is fail-closed: an absent overlay grants the caller nothing it did not
 * state, `defaultAccess` falls back to `read_only` rather than an inferred grant, and a rule
 * that matches no declaration grants nothing.
 */

/** A resolved overlay: the version it carries, the fields whose masks rule reads lift, and the projection. */
export interface ResolvedAccess {
  readonly version: number;
  readonly allowMaskedRead: ReadonlySet<string>;
  readonly entries: AccessProjection;
}

/** One declaration the overlay can address, with the identifiers its specificity matches. */
interface DeclaredField {
  readonly field: CompiledField;
  /** The record ids a `container` rule may match: this record and every record above it. */
  readonly containerIds: readonly string[];
  /** The section this declaration belongs to, inherited from the record that declares it. */
  readonly sectionId: string | undefined;
}

/**
 * The 5×5 orthogonal meet table, `[ACCESS-2.1.5]`.
 *
 * `canRead` meets by taking the more restrictive of the pair (`none` beats `masked` beats
 * `full`) and `canWrite` meets by AND. The table is written once here and nowhere else, so a
 * resolver, a report and a UI binding cannot each carry their own copy that drifts.
 */
const MEET: Readonly<Record<FieldAccess, Readonly<Record<FieldAccess, FieldAccess>>>> = {
  read_write: {
    read_write: 'read_write',
    read_only: 'read_only',
    write_only: 'write_only',
    masked: 'masked',
    hidden: 'hidden',
  },
  read_only: {
    read_write: 'read_only',
    read_only: 'read_only',
    write_only: 'hidden',
    masked: 'masked',
    hidden: 'hidden',
  },
  write_only: {
    read_write: 'write_only',
    read_only: 'hidden',
    write_only: 'write_only',
    masked: 'hidden',
    hidden: 'hidden',
  },
  masked: {
    read_write: 'masked',
    read_only: 'masked',
    write_only: 'hidden',
    masked: 'masked',
    hidden: 'hidden',
  },
  hidden: {
    read_write: 'hidden',
    read_only: 'hidden',
    write_only: 'hidden',
    masked: 'hidden',
    hidden: 'hidden',
  },
};

/** The access two states of the same specificity intersect to. */
export function meetAccess(left: FieldAccess, right: FieldAccess): FieldAccess {
  return MEET[left][right];
}

/** The access a set of states intersects to, or `undefined` for none. */
function meetAccesses(accesses: Iterable<FieldAccess>): FieldAccess | undefined {
  let met: FieldAccess | undefined;
  for (const access of accesses) met = met === undefined ? access : meetAccess(met, access);
  return met;
}

/** The access a set of rules at one specificity level intersects to, or `undefined` for none. */
function meetRules(rules: readonly AccessOverlayRule[]): FieldAccess | undefined {
  return meetAccesses(rules.map((rule) => rule.access));
}

/**
 * The exact-row rules this process has compared while resolving an overlay.
 *
 * A measurement hook, never an input: no decision reads it. A host that grants one row at a
 * time declares one rule per row, and the resolver must meet each of those rules once. A count
 * of the rules visited — not a stopwatch — is what shows the resolve is linear in them rather
 * than intersecting every rule with every rule for the same row, which was the rows squared.
 */
let rowRuleComparisons = 0;

function noteRowRuleComparison(): void {
  rowRuleComparisons += 1;
}

/** The exact-row rule comparisons since the process started. */
export function overlayRowRuleComparisons(): number {
  return rowRuleComparisons;
}

/** The identifier a `template` rule names: the field every one of its rows belongs to. */
function templateFieldOf(match: string): string {
  const at = match.indexOf('@');
  return at < 0 ? match : match.slice(0, at);
}

/**
 * The record a `container` rule names, `[ACCESS-2.1.3]`.
 *
 * The clause states the level as `container` (`recordFieldId.*`) while the field id alone is
 * the same record, so both spellings name one rule. A match that names no record is refused
 * here for the same reason a malformed exact match is: a host that wrote a rule the resolver
 * could only ignore would believe it had granted the subtree.
 */
function containerFieldOf(match: string, rulePath: string): string {
  const fieldId = match.endsWith('.*') ? match.slice(0, -2) : match;
  if (fieldId === '') {
    throw new AxiomError(
      'ENGINE_ERROR',
      `a container access match names a record fieldId; ${JSON.stringify(match)} does not`,
      rulePath,
    );
  }
  return fieldId;
}

/** The field and row key an `exact` match names, or `undefined` when it names a whole field. */
function parseRowMatch(
  match: string,
  rulePath: string,
): { readonly fieldId: string; readonly rowKey: string | number } | undefined {
  const at = match.indexOf('@');
  if (at < 0) return undefined;
  const fieldId = match.slice(0, at);
  const token = match.slice(at + 1);
  const rowKey = parseRowToken(token);
  if (fieldId === '' || rowKey === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `an exact access match states \`fieldId@<rowKeyToken>\`; ${JSON.stringify(match)} does not`,
      rulePath,
    );
  }
  return { fieldId, rowKey };
}

/** Reads the wire-typed row token an exact match carries, refusing a spelling that is not one. */
function parseRowToken(token: string): string | number | undefined {
  const separator = token.indexOf(':');
  if (separator < 0) return undefined;
  const kind = token.slice(0, separator);
  const text = token.slice(separator + 1);
  if (kind === 'string') return text === '' ? undefined : text;
  if (kind !== 'number') return undefined;
  const parsed = Number(text);
  if (!isSafeInteger(parsed)) return undefined;
  return rowKeyToken(parsed) === token ? parsed : undefined;
}

/** The `sectionId` a field's annotations name, never a layout anchor. */
function sectionOf(field: CompiledField): string | undefined {
  const value = field.annotations?.['sectionId'];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Every declared field, with the containers whose ids a `container` rule may match. */
function declarationsOf(fields: readonly CompiledField[]): readonly DeclaredField[] {
  const declared: DeclaredField[] = [];
  const walk = (
    members: readonly CompiledField[],
    ancestors: readonly string[],
    inheritedSection: string | undefined,
  ): void => {
    for (const field of members) {
      const sectionId = sectionOf(field) ?? inheritedSection;
      declared.push({
        field,
        containerIds: field.primitive === 'record' ? [field.fieldId, ...ancestors] : ancestors,
        sectionId,
      });
      const nextAncestors =
        field.primitive === 'record' ? [...ancestors, field.fieldId] : ancestors;
      if (field.fields !== undefined && field.fields.length > 0) {
        walk(field.fields, nextAncestors, sectionId);
      }
    }
  };
  walk(fields, [], undefined);
  return declared;
}

/** One exact row rule, already split into the field and wire-typed row key it names. */
interface RowRule {
  readonly fieldId: string;
  readonly rowKey: string | number;
  readonly access: FieldAccess;
}

/** The rules an overlay states, grouped by the level and identifier they match under. */
interface RuleIndex {
  readonly exactField: ReadonlyMap<string, readonly AccessOverlayRule[]>;
  readonly exactRow: ReadonlyMap<string, readonly RowRule[]>;
  readonly template: ReadonlyMap<string, readonly AccessOverlayRule[]>;
  readonly container: ReadonlyMap<string, readonly AccessOverlayRule[]>;
  readonly section: ReadonlyMap<string, readonly AccessOverlayRule[]>;
}

function group(
  rules: readonly AccessOverlayRule[],
  keyOf: (rule: AccessOverlayRule) => string | undefined,
): ReadonlyMap<string, readonly AccessOverlayRule[]> {
  const grouped = new Map<string, AccessOverlayRule[]>();
  for (const rule of rules) {
    const key = keyOf(rule);
    if (key === undefined) continue;
    const group = grouped.get(key);
    if (group === undefined) grouped.set(key, [rule]);
    else group.push(rule);
  }
  return grouped;
}

/** Indexes an overlay's rules by the level and identifier each one matches under. */
function indexRules(overlay: AccessOverlay, path: string): RuleIndex {
  const exactField: AccessOverlayRule[] = [];
  const exactRow: RowRule[] = [];
  const template: AccessOverlayRule[] = [];
  const container = new Map<string, AccessOverlayRule[]>();
  const section: AccessOverlayRule[] = [];
  for (const [index, rule] of overlay.rules.entries()) {
    const rulePath = `${path}.rules[${String(index)}].match`;
    switch (rule.kind) {
      case 'exact': {
        const row = parseRowMatch(rule.match, rulePath);
        if (row === undefined) exactField.push(rule);
        else exactRow.push({ ...row, access: rule.access });
        break;
      }
      case 'template':
        template.push(rule);
        break;
      case 'container': {
        const fieldId = containerFieldOf(rule.match, rulePath);
        const grouped = container.get(fieldId);
        if (grouped === undefined) container.set(fieldId, [rule]);
        else grouped.push(rule);
        break;
      }
      case 'section':
        section.push(rule);
        break;
    }
  }
  const rows = new Map<string, RowRule[]>();
  for (const row of exactRow) {
    const grouped = rows.get(row.fieldId);
    if (grouped === undefined) rows.set(row.fieldId, [row]);
    else grouped.push(row);
  }
  return {
    exactField: group(exactField, (rule) => rule.match),
    exactRow: rows,
    template: group(template, (rule) => templateFieldOf(rule.match)),
    container,
    section: group(section, (rule) => rule.match),
  };
}

/** Whether one rule's match names a row rather than a whole field. */
function rowMatchFieldOf(rule: AccessOverlayRule): string | undefined {
  if (rule.kind === 'template') return templateFieldOf(rule.match);
  if (rule.kind !== 'exact') return undefined;
  const at = rule.match.indexOf('@');
  return at < 0 ? undefined : rule.match.slice(0, at);
}

/**
 * Refuses rules whose match contradicts the declared primitive of the field they name.
 *
 * `template` states every row of one array and an exact `fieldId@rowKey` names one item of
 * one array, `[ACCESS-2.1.4]`. `container` names a record subtree, `[ACCESS-2.1.3]`. Naming a
 * declaration with the wrong primitive would either silently match nothing or split a container's
 * own answer from its descendants, so each mismatch is refused at the rule's own match path.
 */
function refuseMismatchedDeclarationMatches(
  rules: readonly AccessOverlayRule[],
  primitives: ReadonlyMap<string, CompiledField['primitive']>,
  path: string,
): void {
  for (const [index, rule] of rules.entries()) {
    const rulePath = `${path}.rules[${String(index)}].match`;
    if (rule.kind === 'container') {
      const fieldId = containerFieldOf(rule.match, rulePath);
      const primitive = primitives.get(fieldId);
      // A rule naming no declaration is already inert: it grants nothing, and `[ACCESS-2.1.2]`
      // is what answers the reference. Only a declaration that exists can be contradicted.
      if (primitive === undefined || primitive === 'record') continue;
      throw new AxiomError(
        'ENGINE_ERROR',
        `a container access match names a record; ${fieldId} is ${primitive}`,
        rulePath,
      );
    }
    const fieldId = rowMatchFieldOf(rule);
    if (fieldId === undefined) continue;
    const primitive = primitives.get(fieldId);
    // A rule naming no declaration is already inert: it grants nothing, and `[ACCESS-2.1.2]`
    // is what answers the reference. Only a declaration that exists can be contradicted.
    if (primitive === undefined || primitive === 'array') continue;
    throw new AxiomError(
      'ENGINE_ERROR',
      `a ${rule.kind} access match names rows of ${fieldId}, which is not an array`,
      rulePath,
    );
  }
}

/**
 * Resolves an overlay into the projection every read consults, `[ACCESS-2.1.3]`.
 *
 * Each declaration's field-level state comes from the most specific level that matches it:
 * an exact rule on the field, then a `container` rule on one of its record ancestors, then a
 * `section` rule on the section its annotations name, then `defaultAccess`. A `template`
 * rule never governs a container's own structural state, and never governs a scalar field:
 * it states the state of every row of one array, so it is resolved into the row default and
 * is weighed whenever a container read would carry those rows.
 *
 * An exact `fieldId@rowKey` rule is resolved at the exact level beside an exact field-wide
 * rule, so a row rule may narrow but never re-open the field's own answer.
 *
 * `path` names where the caller supplied the overlay, so a rule a JavaScript caller wrote is
 * refused at the path the caller used — `$.overlay.rules[0].match` for a direct evaluation,
 * `authority.overlay.rules[0].match` for a submission's host facts.
 */
export function resolveOverlay(
  fields: readonly CompiledField[],
  overlay: AccessOverlay,
  path = '$.overlay',
): ResolvedAccess {
  const index = indexRules(overlay, path);
  const declared = declarationsOf(fields);
  refuseMismatchedDeclarationMatches(
    overlay.rules,
    new Map(declared.map(({ field }) => [field.fieldId, field.primitive])),
    path,
  );
  const entries = new Map<string, FieldAccess>();
  const stated = new Set<string>();
  const rowEntries = new Map<string, { readonly key: string; readonly access: FieldAccess }[]>();
  const rowDefaults = new Map<string, FieldAccess>();
  const exactFields = new Set<string>();
  for (const { field, containerIds, sectionId } of declared) {
    const exact = index.exactField.get(field.fieldId) ?? [];
    if (exact.length > 0) exactFields.add(field.fieldId);
    // The exact level's answer is the same for every row of this field, so it is met once
    // rather than rebuilt per row the host addressed.
    const exactMet = meetRules(exact);
    // A `container` rule names a record, and the subtree it governs includes the record
    // itself: a member is never delivered around its container's own answer. The ancestry
    // list already carries the record itself for a record declaration.
    const containers = containerIds.flatMap((id) => index.container.get(id) ?? []);
    const sections = sectionId === undefined ? [] : (index.section.get(sectionId) ?? []);
    const fieldAccess =
      exactMet ?? meetRules(containers) ?? meetRules(sections) ?? overlay.defaultAccess;
    entries.set(fieldKey({ fieldId: field.fieldId }), fieldAccess);
    // A level that matched answered this declaration; `defaultAccess` is the host declining to.
    if (exactMet !== undefined || containers.length > 0 || sections.length > 0) {
      stated.add(field.fieldId);
    }
    if (field.primitive !== 'array') continue;
    // A row is a member of the array's declaration subtree, so it inherits the container and
    // section rules that reach the array, but it is addressed by the template level rather
    // than by the array's own structural rule.
    const templates = index.template.get(field.fieldId) ?? [];
    // A template states every row of the array, which is the level a row's own answer comes
    // from; the row reference below reads it as `fieldId@*`.
    if (templates.length > 0) stated.add(`${field.fieldId}@*`);
    rowDefaults.set(
      field.fieldId,
      exactMet ??
        meetRules(templates) ??
        meetRules(containers) ??
        meetRules(sections) ??
        overlay.defaultAccess,
    );
    const rowsAtField = index.exactRow.get(field.fieldId) ?? [];
    if (rowsAtField.length === 0) continue;
    // The exact level holds the field-wide rules beside the rules for one row, so a row rule
    // can narrow the field's own answer but never widen it. Folding each rule into its own
    // row as it is read makes that one intersect per row: intersecting the field's rules with
    // every rule for the same row, once per rule, was the rows times the rows.
    const byRow = new Map<string, { readonly rowKey: string | number; access: FieldAccess }>();
    for (const rule of rowsAtField) {
      noteRowRuleComparison();
      const token = rowKeyToken(rule.rowKey);
      const known = byRow.get(token);
      if (known === undefined) {
        byRow.set(token, {
          rowKey: rule.rowKey,
          access: exactMet === undefined ? rule.access : meetAccess(exactMet, rule.access),
        });
      } else {
        known.access = meetAccess(known.access, rule.access);
      }
    }
    for (const { rowKey, access } of byRow.values()) {
      const key = fieldKey({ fieldId: field.fieldId, rowKey });
      // The flat map holds the row entry beside the field-wide one, so a row read is one
      // lookup rather than a second walk over the rules.
      entries.set(key, access);
      stated.add(key);
      const existing = rowEntries.get(field.fieldId);
      const entry = { key, access };
      if (existing === undefined) rowEntries.set(field.fieldId, [entry]);
      else existing.push(entry);
    }
  }
  return {
    version: overlay.accessVersion,
    allowMaskedRead: new Set(overlay.allowMaskedRead ?? []),
    entries: { entries, rowEntries, rowDefaults, exactFields, stated },
  };
}

/**
 * The effective access of one reference, `[ACCESS-2.1.4]`.
 *
 * The session writes are part of the question: a stored `write_only` value is readable only
 * once this session wrote it, and a container that carries such a row is withdrawn as a
 * whole rather than delivered around its own entry.
 */
export function accessFor(
  resolved: ResolvedAccess,
  ref: FieldRef,
  sessionWrites: ReadonlySet<string>,
): FieldAccess {
  return resolveProjectedAccess(resolved.entries, ref, sessionWrites);
}

/**
 * Whether a rule may read one reference, `[ACCESS-1.3.2]`, `[ACCESS-1.3.3]`.
 *
 * `allowMaskedRead` lifts a `masked` or `hidden` answer for expression reads only. It never
 * lifts `write_only`: a stored write-only value stays unreadable until this session writes
 * it, because the host's list is about masks and not about secrets.
 */
export function ruleReadFor(
  resolved: ResolvedAccess,
  ref: FieldRef,
  sessionWrites: ReadonlySet<string>,
): boolean {
  const access = accessFor(resolved, ref, sessionWrites);
  if (access === 'masked' || access === 'hidden') {
    return resolved.allowMaskedRead.has(ref.fieldId);
  }
  return permitsReadOf(access, fieldKey(ref), sessionWrites);
}

/**
 * The report's access projection for the references an evaluation considered.
 *
 * The answer is per declaration, never per row (`[ACCESS-5.1.1]`): a container read carries
 * every row it holds, so the container's own answer already states what a row key would
 * restate. Entries are deduplicated by `fieldId` and sorted in code-point order
 * (`[ACCESS-5.1.4]`).
 */
export function projectAccessEntries(
  resolved: ResolvedAccess,
  refs: readonly FieldRef[],
  sessionWrites: ReadonlySet<string>,
): readonly { readonly fieldId: string; readonly access: FieldAccess }[] {
  const byField = new Map<string, FieldAccess>();
  for (const ref of refs) {
    byField.set(ref.fieldId, accessFor(resolved, { fieldId: ref.fieldId }, sessionWrites));
  }
  return [...byField.entries()]
    .sort((left, right) => compareCodePoints(left[0], right[0]))
    .map(([fieldId, access]) => ({ fieldId, access }));
}
