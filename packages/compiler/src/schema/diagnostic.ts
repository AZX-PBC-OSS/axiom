import type { ExprDiagnosticCode } from '../expr/diagnostics.js';

/**
 * The closed set of reasons a schema document fails a compiler check. Most describe a
 * document problem rather than an Expr language problem (the codes); `RULE_REFERENCE` is
 * raised by both doors, so it arrives through `ExprDiagnosticCode` with the other language
 * codes. A compile diagnostic never appears in an evaluation report.
 */
export type SchemaDiagnosticCode =
  | 'JSON_INGEST_ERROR'
  | 'YAML_INGEST_ERROR'
  | 'SCHEMA_INVALID'
  | 'DUPLICATE_IDENTIFIER'
  | 'DUPLICATE_WRITER'
  | 'CYCLE_DETECTED'
  | 'INVALID_ROW_KEY'
  | 'INVALID_CONTROL'
  | 'INVALID_RULE_SCOPE'
  | 'SIGNATURE_COVERAGE'
  | 'INVALID_TEST_VALUE'
  | 'UNRESOLVED_MESSAGE_KEY'
  | 'MESSAGE_LOCALE'
  | 'DATASET_DECLARATION_MISSING'
  | 'MESSAGE_COMPILE_ERROR'
  | 'MESSAGE_BINDING'
  /** A literal outside a closed option domain: the comparison can never hold. */
  | 'UNKNOWN_OPTION'
  | 'PRIMARY_SELECTION'
  | 'LAYOUT_STRUCTURE'
  /** A layered compilation refused an overlay, naming the layer and the declaration it broke. */
  | 'OVERLAY_REFUSED'
  /** A compile capability policy refused a primitive, control, option source or dataset. */
  | 'CAPABILITY_REFUSED'
  /** An expression refusal keeps the language's own code, so an author sees what to fix. */
  | ExprDiagnosticCode;

/** The capability category a `CAPABILITY_REFUSED` diagnostic names. */
export type CapabilityReason = 'primitive' | 'control' | 'option_source' | 'dataset';

/**
 * The structural rule a `LAYOUT_STRUCTURE` diagnostic enforces, stated as structure so an
 * editor can branch on it instead of reading the prose. The closed set is the layout walk's own
 * refusals: a kind the grammar has no entry for, illegal containment, a member the kind does not
 * admit, an unknown callout tone, a field node that names no declared field, a field placed
 * twice or a step id reused, a `colSpan` wider than its parent, an unresolvable section anchor or
 * step gate, a summary card naming an undeclared field, and C11's `visibleWhen` placement.
 */
export type LayoutShapeReason =
  | 'unknown_kind'
  | 'containment'
  | 'foreign_member'
  | 'tone'
  | 'field_missing'
  | 'duplicate_field'
  | 'duplicate_step'
  | 'columns'
  | 'section_anchor'
  | 'gate_reference'
  | 'summary_field'
  | 'c11';

/**
 * The structural rule a `MESSAGE_LOCALE` diagnostic enforces, stated as structure so a caller
 * (such as an authoring store or translation-gap selector) can classify locale defects in O(1)
 * without parsing English prose.
 *
 * - `'missing_translation'`: a catalogue entry omits one or more declared locales.
 * - `'undeclared_locale'`: a catalogue entry states a locale not listed in `locales`.
 * - `'undeclared_multi_locale'`: the catalogue states multiple locales without declaring `locales`
 *   and `defaultLocale`.
 * - `'default_not_declared'`: `defaultLocale` is not a member of `locales`.
 * - `'invalid_tag'`: a locale string does not match the BCP-47 locale tag grammar.
 * - `'non_canonical_tag'`: a locale tag is valid but not in canonical BCP-47 case.
 * - `'carried_locale_mismatch'`: a compiled message entry carries a `locale` different from the
 *   catalogue key it is filed under.
 */
export type MessageLocaleReason =
  | 'missing_translation'
  | 'undeclared_locale'
  | 'undeclared_multi_locale'
  | 'default_not_declared'
  | 'invalid_tag'
  | 'non_canonical_tag'
  | 'carried_locale_mismatch';

/** One reason a document did not pass, with the location and the cause that produced it. */
export interface SchemaDiagnostic {
  readonly code: SchemaDiagnosticCode;
  /** Where in the document, as `$.rules[0].expr`; `$` is the whole document. */
  readonly path: string;
  /**
   * The concrete cause. Ordinary cause prose is preserved verbatim, while document-echoed
   * labels and values may be bounded to 64 code points followed by `...` (up to 67 code
   * points). `path` (and `instancePath`, when present) locates the refused document node
   * rather than every separately echoed identifier; the raw text remains in the caller's
   * document (or on dedicated structured fields such as `messageKey` when carried).
   */
  readonly detail: string;
  /**
   * The metadata below is the same cause stated structurally, so a caller can act on a
   * diagnostic without parsing English: an editor underlines `instancePath` to `offset` and
   * offers `suggestions`, and a repair loop reads `expected`. Nothing here replaces `path`
   * or `detail`, which stay the report's stable rendering of the same fact.
   */
  /** The JSON Schema keyword that refused the document, when a metaschema check did. */
  readonly keyword?: string;
  /** The refusing keyword's location in the metaschema, as pointer segments. */
  readonly schemaPath?: readonly (string | number)[];
  /** The refused location in the document, as the same pointer segments `path` renders. */
  readonly instancePath?: readonly (string | number)[];
  /** The code-unit offset ingestion or expression parsing stopped at, where one applies. */
  readonly offset?: number;
  /**
   * Which text `offset` indexes: the document bytes the command read, or the expression
   * source carried in one slot. Only a document offset can be rendered as a line and column
   * of the file; an expression offset would point at the wrong place there.
   */
  readonly offsetSource?: 'document' | 'expression';
  /** Bounded candidate spellings for a refused name, in preference order. */
  readonly suggestions?: readonly string[];
  /** The canonical form a refused value had to be, where the refusal names one. */
  readonly expected?: string;
  /** The catalogue entry a message or locale diagnostic is about, as the document spells the key. */
  readonly messageKey?: string;
  /** The locale a message or locale diagnostic is about, exactly as the document spelled it. */
  readonly locale?: string;
  /** The structural rule a `LAYOUT_STRUCTURE` diagnostic enforces, when this is one. */
  readonly layoutReason?: LayoutShapeReason;
  /** The structural rule a `MESSAGE_LOCALE` diagnostic enforces, when this is one. */
  readonly localeReason?: MessageLocaleReason;
  /** The capability category a `CAPABILITY_REFUSED` diagnostic refused, when this is one. */
  readonly capabilityReason?: CapabilityReason;
  /**
   * Whether `detail` already ends with the action that removes the refusal.
   *
   * A curated member refusal names the member and the repair in one sentence, so a renderer
   * must not append the code's generic repair after it. The repair table's row is the fallback
   * for a cause that states only a fact.
   */
  readonly repairStated?: true;
}

/**
 * One diagnostic per cause.
 *
 * The closed metaschema states member admissibility as several `allOf` clauses, so one written
 * mistake can be refused by more than one of them: `minLengthMessageKey` on an `integer` field
 * matches the clause that refuses the member for a non-`string` primitive *and* the clause that
 * refuses it because no `minLength` is declared. The validator reports both clauses, and the
 * author has one repair. Two reasons with the same code, path and detail are one cause, so the
 * second is dropped.
 */
export function distinctDiagnostics(
  diagnostics: readonly SchemaDiagnostic[],
): readonly SchemaDiagnostic[] {
  const seen = new Set<string>();
  return diagnostics.filter((diagnostic) => {
    const token = `${diagnostic.code}\u0000${diagnostic.path}\u0000${diagnostic.detail}`;
    if (seen.has(token)) return false;
    seen.add(token);
    return true;
  });
}

/** The verdict `axiom-cli check` reports: a valid document, or every reason it is not. */
export type SchemaCheck =
  | { readonly ok: true; readonly schemaId: string; readonly schemaVersion: number }
  | { readonly ok: false; readonly diagnostics: readonly SchemaDiagnostic[] };

/** The type-level marker that keeps a caller's object out of the accepted arm by accident. */
const ACCEPTED_INSPECTION: unique symbol = Symbol('accepted inspection');

/** The exact accepted values the compiler minted, without retaining them after callers let go. */
const ACCEPTED_INSPECTIONS = new WeakSet<object>();

/** A document that passed every check, or the diagnostics that stopped it. */
export type Inspection =
  | {
      readonly ok: true;
      readonly [ACCEPTED_INSPECTION]: true;
      readonly document: unknown;
    }
  | {
      readonly ok: false;
      /** What the compile reports: the curated member checks first, then the walk's own reasons. */
      readonly diagnostics: readonly SchemaDiagnostic[];
      /**
       * The closed-metaschema walk's own answer, before a curated member check replaced a clause
       * it restates; empty when that walk was not reached or found nothing.
       *
       * Reporting reads `diagnostics`, where a curated reason names the member and the repair
       * rather than `not: Instance matched "not" schema.`. A caller whose own contract decides the
       * closed-shape stage *before* the rest of the compile — an authoring store's candidate gate
       * reads it ahead of the layout walk — selects from here instead of validating the same
       * document again.
       *
       * A `'draft'` inspection reports the reason a draft's opening state earns here too, and
       * that reason did not stop its walk: a caller deciding "may this document be walked?" reads
       * the scope, not this list's length.
       */
      readonly closedShape: readonly SchemaDiagnostic[];
      /**
       * The value the walk read, when it read one: present in a `'draft'` inspection whose
       * ingestion succeeded, absent when ingestion refused the text (there is no tree to hand
       * back) and absent in the default `'artifact'` reading, whose refusal is the compile's own.
       *
       * Its presence is not acceptance: `ok` decides that, and returning a refusal to
       * `compileInspected` still produces that refusal. It exists so a caller that must still
       * narrow a refused draft uses the tree this walk validated rather than parsing the text a
       * second time: the authoring store's
       * source door reads a draft's own empty declaration list as authoring state, and the
       * document it admits has to be the one the compiler ingested.
       */
      readonly tree?: unknown;
    };

/** Seals an accepted document as an inspection only the compiler's first stage can mint. */
export function acceptInspection(document: unknown): Inspection {
  const inspection: Inspection = Object.freeze({
    ok: true,
    [ACCEPTED_INSPECTION]: true,
    document,
  });
  ACCEPTED_INSPECTIONS.add(inspection);
  return inspection;
}

/** Whether an accepted arm is the exact value the compiler minted, marker copy included. */
export function isAcceptedInspection(inspection: Inspection): boolean {
  return inspection.ok && ACCEPTED_INSPECTIONS.has(inspection);
}
