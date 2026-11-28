import { compareCodePoints } from '@azx-pbc/axiom-runtime';
import type { SchemaDiagnostic } from './diagnostic.js';

/**
 * The one authority for a document's primary designation: a section that declares at least
 * one member designates exactly one of them at the document root, and a root scalar makes a
 * second designation unrepresentable, so the answers are "one declared member" or a refusal.
 *
 * The rule is stated once here and each section passes its own root member and the ids it
 * declares, so a gate, a screen, and any later section that needs a primary inherit it
 * rather than restating it in their own terms.
 */

/** One section's designation: the rule kind it names and the root member that states it. */
export interface PrimaryKind {
  /** The rule kind the designation names, as a refusal spells it. */
  readonly ruleKind: 'gate' | 'screen';
  /** The root member, as a document path. */
  readonly path: '$.primaryGateId' | '$.primaryScreenId';
}

/** A list of ids as a refusal spells it, in code-point order. */
function listIds(ids: readonly string[]): string {
  return [...ids]
    .sort(compareCodePoints)
    .map((id) => `\`${id}\``)
    .join(', ');
}

/**
 * The refusals that leave one section's designation unresolved: none when the document
 * designates exactly one of the members it declares.
 *
 * A document that declares no member of the section designates none. A designation it still
 * states names nothing, which is a refusal rather than a member to drop, because the author
 * asked for something the document cannot honour. A document that declares members but
 * designates none is refused too — choosing by declaration order would make a presentation
 * decision out of an accident of authoring.
 */
export function selectPrimary(
  kind: PrimaryKind,
  declared: readonly string[],
  designated: string | undefined,
): readonly SchemaDiagnostic[] {
  if (designated === undefined) {
    if (declared.length === 0) return [];
    return [
      {
        code: 'PRIMARY_SELECTION',
        path: kind.path,
        detail: `this document declares ${String(declared.length)} ${kind.ruleKind}${declared.length === 1 ? '' : 's'} (${listIds(declared)}) and designates no primary; a caller that names no ${kind.ruleKind} needs one, so designate one of them in \`${memberOf(kind)}\``,
      },
    ];
  }
  if (declared.includes(designated)) return [];
  const declaredText =
    declared.length === 0
      ? `this document declares no ${kind.ruleKind}, so remove the designation`
      : `this document declares ${listIds(declared)}`;
  return [
    {
      code: 'PRIMARY_SELECTION',
      path: kind.path,
      detail: `\`${memberOf(kind)}\` designates \`${designated}\`, which is not a declared ${kind.ruleKind}; ${declaredText}`,
    },
  ];
}

/** The root member's name, without the document-root prefix. */
function memberOf(kind: PrimaryKind): string {
  return kind.path.slice('$.'.length);
}
