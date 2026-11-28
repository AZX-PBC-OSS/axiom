import type { LayoutNode } from '../model/layout.js';
import type { CompiledSchema } from '../model/schema.js';
import type { PresentationReads } from './presentation-reads.js';

/**
 * The declared fields a hidden layout section places, `MODEL-3.1.9`.
 *
 * A section's `visibleWhen` is presentation-only: it never decides a value, a rule result or a
 * submission policy. What it does decide is whether the respondent can see a control, and a
 * blocker on an off-screen control is not something anyone can repair. The derived readiness
 * therefore treats these fields exactly as it treats a field a `visible` rule hides: the field's
 * entry is not visible, so its required, validate and declared-fact blockers do not fold.
 *
 * Only a section is a data container in this walk. A hidden callout, SOP block, summary card or
 * instruction-only step places no field, and a group or data-bearing step is refused by the
 * compiler, so none of them contributes an id here.
 */
export function layoutHiddenFields(
  compiled: CompiledSchema,
  reads: PresentationReads,
): ReadonlySet<string> {
  const hidden = new Set<string>();
  if (!declaresSectionVisibility(compiled)) return hidden;
  const collectFields = (node: LayoutNode): void => {
    if (node.kind === 'field') {
      hidden.add(node.fieldId);
      return;
    }
    if (!('children' in node)) return;
    for (const child of node.children) collectFields(child);
  };
  const visit = (node: LayoutNode): void => {
    if (node.kind === 'section') {
      const visibleWhen = node.visibleWhen;
      if (visibleWhen !== undefined && reads.outcomeOf(visibleWhen) === 'FAIL') {
        // Every field below the section is off-screen, including a nested section's, so the
        // whole subtree is collected rather than only the direct children.
        collectFields(node);
        return;
      }
    }
    if ('children' in node) for (const child of node.children) visit(child);
  };
  for (const node of compiled.layout ?? []) visit(node);
  return hidden;
}

/** Whether any section declares a predicate, so a derivation can skip the presentation pass. */
const DECLARES_SECTION_VISIBILITY: WeakMap<CompiledSchema, boolean> = new WeakMap();

export function declaresSectionVisibility(compiled: CompiledSchema): boolean {
  const cached = DECLARES_SECTION_VISIBILITY.get(compiled);
  if (cached !== undefined) return cached;
  const visit = (node: LayoutNode): boolean => {
    if (node.kind === 'section' && node.visibleWhen !== undefined) return true;
    return 'children' in node ? node.children.some(visit) : false;
  };
  const declared = (compiled.layout ?? []).some(visit);
  DECLARES_SECTION_VISIBILITY.set(compiled, declared);
  return declared;
}
