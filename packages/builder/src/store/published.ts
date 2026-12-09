import { authoredFields } from '../schema/document.js';
import type { AuthoringDocument } from '../schema/document.js';

/**
 * What a field's published-ness is derived from.
 *
 * A published document is a commitment to its declarations: a form a device already ships reads
 * a field by its `fieldId`, and renaming or deleting one would silently change what a rendered
 * control means. The baseline is the host's record of the version it published and the field ids
 * that version declared — the only facts the store cannot derive from the draft in front of it.
 *
 * Published-ness itself is **not** stored. It is computed per dispatch as the intersection of
 * the baseline's ids and the draft's own declarations, so there is no set that can drift from
 * either. A field the draft no longer declares is a bug the store already refuses, not a state
 * the store has to remember.
 */
export interface PublishedBaseline {
  /** The `schemaVersion` the host published. */
  readonly schemaVersion: number;
  /** Every `fieldId` that version declared, at any nesting level. */
  readonly fields: readonly string[];
  /**
   * Every `ruleId` that version declared.
   *
   * A host whose baseline predates this member states none, and the store then treats no rule as
   * published: a rule id the caller did not name is one the store has no evidence about. The
   * publish diff still refuses a revision that would drop behaviour.
   */
  readonly rules?: readonly string[] | undefined;
}

/** What the draft shares with the published baseline, as the store reads it per dispatch. */
export interface PublishedDeclarations {
  /** The draft's fields the baseline published; deprecation does not remove one. */
  readonly fields: ReadonlySet<string>;
  /** The draft's rules the baseline published; a published rule id is permanent. */
  readonly rules: ReadonlySet<string>;
}

/**
 * The fields of this draft that the baseline published.
 *
 * Deprecation does not remove a field from this set: a retired field is still one a device reads.
 */
export function publishedFields(
  document: AuthoringDocument,
  baseline: PublishedBaseline | undefined,
): ReadonlySet<string> {
  return publishedDeclarations(document, baseline).fields;
}

/**
 * The draft's declarations the baseline published, computed once per dispatch.
 *
 * One walk feeds both questions the store asks — may this field be rewritten, may this rule be
 * removed — so a host cannot pass a field guard and fail the rule one against a baseline that
 * moved between the two reads.
 */
export function publishedDeclarations(
  document: AuthoringDocument,
  baseline: PublishedBaseline | undefined,
): PublishedDeclarations {
  if (baseline === undefined) return { fields: new Set(), rules: new Set() };
  const declaredFields = new Set(authoredFields(document).map((entry) => entry.field.fieldId));
  const declaredRules = new Set((document.rules ?? []).map((rule) => rule.ruleId));
  return {
    fields: new Set(baseline.fields.filter((fieldId) => declaredFields.has(fieldId))),
    rules: new Set((baseline.rules ?? []).filter((ruleId) => declaredRules.has(ruleId))),
  };
}
