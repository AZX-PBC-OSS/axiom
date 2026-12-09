import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { assertNever } from '@azx-pbc/axiom-runtime';

export { missingTranslations as translationGaps } from '@azx-pbc/axiom-compiler';
export type { TranslationGap } from '@azx-pbc/axiom-compiler';

/**
 * Compile diagnostics partitioned into structural defects and missing translations.
 *
 * Every diagnostic from the input list appears in exactly one arm, in its original order.
 */
export interface DiagnosticPartition {
  /** Findings about the document's shape, declarations, expressions, or malformed locale rules. */
  readonly structural: readonly SchemaDiagnostic[];
  /** Completeness findings naming catalogue entries that omit one or more declared locales. */
  readonly translationGaps: readonly SchemaDiagnostic[];
}

/**
 * Whether a compile diagnostic reports a missing translation for a declared locale rather than
 * a structural defect in the document.
 *
 * Branches structurally on the compiler's `localeReason` union (never English prose), so every
 * other `MESSAGE_LOCALE` defect — an invalid or non-canonical tag, an undeclared locale, a
 * missing `locales` pair, a `defaultLocale` outside `locales`, or a carried-locale mismatch —
 * remains structural.
 */
export function isTranslationGapDiagnostic(diagnostic: SchemaDiagnostic): boolean {
  if (diagnostic.code !== 'MESSAGE_LOCALE') return false;
  const reason = diagnostic.localeReason;
  if (reason === undefined) return false;
  switch (reason) {
    case 'missing_translation':
      return true;
    case 'undeclared_locale':
    case 'undeclared_multi_locale':
    case 'default_not_declared':
    case 'invalid_tag':
    case 'non_canonical_tag':
    case 'carried_locale_mismatch':
      return false;
    default:
      return assertNever(reason);
  }
}

/**
 * Partitions compile diagnostics in a single O(D) pass into structural defects and missing
 * translations, preserving original order within each partition.
 */
export function partitionDiagnostics(
  diagnostics: readonly SchemaDiagnostic[],
): DiagnosticPartition {
  const structural: SchemaDiagnostic[] = [];
  const translationGaps: SchemaDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    if (isTranslationGapDiagnostic(diagnostic)) translationGaps.push(diagnostic);
    else structural.push(diagnostic);
  }
  return { structural, translationGaps };
}
