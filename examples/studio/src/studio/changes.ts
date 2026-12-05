import type {
  AuthoringDocument,
  AuthoringField,
  PublishedDiffResult,
} from '@azx-pbc/axiom-builder';
import { documentLocales } from './translations.js';

/**
 * What publishing the draft would change, in an administrator's nouns.
 *
 * The compiler's diff already classifies the move; this module turns its identity lists and the
 * authored catalogues into the sentences a review pane shows — a field was added, a label's text
 * moved in two locales, a rule changed. It reads the two documents as well as the diff because a
 * revision the gate refuses for its edition still made real changes an author needs to see, and
 * because a label is a member the artifact's behaviour identity does not carry.
 */

/** The kinds of change a review pane can show. */
export type DraftChangeKind =
  | 'fieldAdded'
  | 'fieldRemoved'
  | 'fieldChanged'
  | 'ruleAdded'
  | 'ruleRemoved'
  | 'ruleChanged'
  | 'labelChanged'
  | 'localeAdded'
  | 'localeRemoved'
  | 'versionChanged';

/** One change, with the identity it names and the text it moved between where there is one. */
export interface DraftChange {
  readonly kind: DraftChangeKind;
  readonly subject: string;
  readonly from?: string;
  readonly to?: string;
  readonly locales?: readonly string[];
}

/** The locale texts for one key, as a comparable list. */
function localeTexts(document: AuthoringDocument, key: string): Readonly<Record<string, string>> {
  return document.messages[key] ?? {};
}

/** Every locale whose text for one key differs between the two documents, in code-point order. */
function changedLocales(
  published: AuthoringDocument,
  draft: AuthoringDocument,
  key: string,
): readonly string[] {
  const before = localeTexts(published, key);
  const after = localeTexts(draft, key);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((locale) => (before[locale] ?? '') !== (after[locale] ?? ''))
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/** The default-locale text one key shows, before and after. */
function textPair(
  published: AuthoringDocument,
  draft: AuthoringDocument,
  key: string,
): { readonly from: string; readonly to: string } {
  const locale = draft.defaultLocale ?? documentLocales(draft)[0] ?? 'en';
  return {
    from: localeTexts(published, key)[locale] ?? '',
    to: localeTexts(draft, key)[locale] ?? '',
  };
}

/** One field's own declaration as text, without the children another map reports separately. */
function fieldText(field: AuthoringField): string {
  const declaration = Object.fromEntries(
    Object.entries(field).filter(([member]) => member !== 'fields'),
  );
  return JSON.stringify(declaration);
}

/** Every declared field, keyed by id, at any nesting depth. */
function fieldsById(fields: readonly AuthoringField[]): ReadonlyMap<string, AuthoringField> {
  const map = new Map<string, AuthoringField>();
  const visit = (entries: readonly AuthoringField[]): void => {
    for (const field of entries) {
      map.set(field.fieldId, field);
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fields);
  return map;
}

/** Every rule, keyed by id. */
function rulesById(document: AuthoringDocument): ReadonlyMap<string, unknown> {
  return new Map((document.rules ?? []).map((rule) => [rule.ruleId, rule]));
}

/** The field and rule identities that moved between two documents, without the compiler. */
function structuralChanges(
  published: AuthoringDocument,
  draft: AuthoringDocument,
): readonly DraftChange[] {
  const changes: DraftChange[] = [];
  const before = fieldsById(published.fields);
  const after = fieldsById(draft.fields);
  for (const fieldId of after.keys()) {
    if (!before.has(fieldId)) changes.push({ kind: 'fieldAdded', subject: fieldId });
  }
  for (const fieldId of before.keys()) {
    if (!after.has(fieldId)) changes.push({ kind: 'fieldRemoved', subject: fieldId });
  }
  for (const [fieldId, field] of after) {
    const previous = before.get(fieldId);
    if (previous !== undefined && fieldText(previous) !== fieldText(field)) {
      changes.push({ kind: 'fieldChanged', subject: fieldId });
    }
  }
  const rulesBefore = rulesById(published);
  const rulesAfter = rulesById(draft);
  for (const ruleId of rulesAfter.keys()) {
    if (!rulesBefore.has(ruleId)) changes.push({ kind: 'ruleAdded', subject: ruleId });
  }
  for (const ruleId of rulesBefore.keys()) {
    if (!rulesAfter.has(ruleId)) changes.push({ kind: 'ruleRemoved', subject: ruleId });
  }
  for (const [ruleId, rule] of rulesAfter) {
    const previous = rulesBefore.get(ruleId);
    if (previous !== undefined && JSON.stringify(previous) !== JSON.stringify(rule)) {
      changes.push({ kind: 'ruleChanged', subject: ruleId });
    }
  }
  return changes;
}

/** The changes a draft makes against the published document, in a review order. */
export function draftChanges(
  published: AuthoringDocument | undefined,
  draft: AuthoringDocument,
  diff: PublishedDiffResult | undefined,
): readonly DraftChange[] {
  if (published === undefined) return [];
  const changes: DraftChange[] = [];
  if (diff !== undefined && diff.kind === 'diff') {
    for (const fieldId of diff.diff.addedFields) {
      changes.push({ kind: 'fieldAdded', subject: fieldId });
    }
    for (const fieldId of diff.diff.removedFields) {
      changes.push({ kind: 'fieldRemoved', subject: fieldId });
    }
    for (const fieldId of diff.diff.changedFields) {
      changes.push({ kind: 'fieldChanged', subject: fieldId });
    }
    for (const ruleId of diff.diff.addedRules) {
      changes.push({ kind: 'ruleAdded', subject: ruleId });
    }
    for (const ruleId of diff.diff.removedRules) {
      changes.push({ kind: 'ruleRemoved', subject: ruleId });
    }
    for (const ruleId of diff.diff.changedRules) {
      changes.push({ kind: 'ruleChanged', subject: ruleId });
    }
  } else {
    // The diff could not classify a draft that does not build or whose edition did not advance.
    // The two authored documents still say what moved, which is what the author reads here.
    changes.push(...structuralChanges(published, draft));
  }
  if (published.schemaVersion !== draft.schemaVersion) {
    changes.push({
      kind: 'versionChanged',
      subject: 'schemaVersion',
      from: String(published.schemaVersion),
      to: String(draft.schemaVersion),
    });
  }
  const publishedLocales = new Set(published.locales ?? []);
  const draftLocales = new Set(draft.locales ?? []);
  for (const locale of draftLocales) {
    if (!publishedLocales.has(locale)) changes.push({ kind: 'localeAdded', subject: locale });
  }
  for (const locale of publishedLocales) {
    if (!draftLocales.has(locale)) changes.push({ kind: 'localeRemoved', subject: locale });
  }
  const keys = [
    ...new Set([...Object.keys(published.messages), ...Object.keys(draft.messages)]),
  ].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  for (const key of keys) {
    // A key only one side holds is part of a field/rule/locale addition; it is not a text edit
    // of an existing label. Reporting both would make one change read as two.
    if (published.messages[key] === undefined || draft.messages[key] === undefined) continue;
    const locales = changedLocales(published, draft, key);
    if (locales.length === 0) continue;
    const text = textPair(published, draft, key);
    changes.push({
      kind: 'labelChanged',
      subject: key,
      from: text.from,
      to: text.to,
      locales,
    });
  }
  return changes;
}
