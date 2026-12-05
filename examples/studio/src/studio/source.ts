import { readDocument, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringRefusal } from '@azx-pbc/axiom-builder';
import {
  inspectSchemaDocument,
  inspectYamlDocument,
  isEmptyDraftFields,
  schemaDiagnosticRepair,
} from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic, SchemaDiagnosticCode } from '@azx-pbc/axiom-compiler';
import { stringify as stringifyYaml } from 'yaml';
import type { DraftSession } from './session.js';
import { classifyBuildDiagnostics } from './translation-work.js';

/**
 * The source door: a document written as JSON or as YAML, read through the compiler's front door
 * and narrowed through the builder's reader.
 *
 * The two stages are deliberate. The compiler ingests the text and walks the closed metaschema,
 * so a document is admitted only when it is a well-formed document; the builder's `readDocument`
 * then turns that validated tree into the authored shape, refusing the parsed-expression and
 * compiled-message forms a draft never stores. Both stages narrow the one tree the compiler
 * ingested: a refused inspection hands back the tree it walked, so no spelling is parsed twice and
 * the bytes admitted are the bytes checked.
 *
 * The walk runs in the compiler's `'draft'` scope, because that is what the text is. A draft may
 * legitimately exist that the strict build refuses: a language awaiting its translation, an
 * expression mid-edit, or a store started empty with no declaration yet. The studio is built
 * around a draft that is not yet publishable. The build verdict belongs to the surface that owns
 * it, and the source panel states it beside the text rather than turning an incomplete draft into
 * a refused paste. So a finding refuses here only when it is not authoring work the compiler
 * itself named: a completeness note, or the empty declaration list a started draft opens in. The
 * classifier the publish gate already uses decides the first; the compiler's own
 * `isEmptyDraftFields` decides the second.
 *
 * A document this gate refuses is not saved, and says why at the path it names.
 */

/** The two authoring spellings a source editor offers. */
export type SourceFormat = 'json' | 'yaml';

/** One reason source text cannot become the draft, in the compiler's own words. */
export interface SourceProblem {
  readonly code: SchemaDiagnosticCode | AuthoringRefusal['code'];
  readonly path: string;
  /** The compiler's statement of the cause. */
  readonly detail: string;
  /** What to write instead, in one sentence. */
  readonly repair: string;
  /** The canonical form a refused value had to be, where the compiler names one. */
  readonly expected?: string;
  /** Bounded candidate spellings the compiler offers for a refused name. */
  readonly suggestions?: readonly string[];
  /**
   * The one-based line the refusal falls on, computed against the text that was read.
   *
   * It is fixed when the text is read, so an edit after the refusal cannot move the line under
   * the reader. Only a document offset becomes a line: an expression offset indexes one slot's
   * source, not the submitted text, so a line for it would point somewhere unrelated.
   */
  readonly line?: number;
}

/** What reading source text found. */
export type SourceRead =
  | { readonly ok: true; readonly document: AuthoringDocument }
  | { readonly ok: false; readonly problems: readonly SourceProblem[] };

/**
 * The one-based line a code-unit offset falls on, or `undefined` when the offset is not one.
 *
 * An offset outside the text is not a line: the text may have changed since it was read, and a
 * guessed line would point at the wrong place.
 */
function lineOfOffset(text: string, offset: number): number | undefined {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length) return undefined;
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (text.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

/** One compiler diagnostic as the source panel states it, anchored to the text it was read from. */
function problemOf(diagnostic: SchemaDiagnostic, text: string): SourceProblem {
  // Only a document offset indexes the submitted text; a diagnostic that carries an expression
  // offset says which slot it came from, and its offset is not a position in this file.
  const line =
    diagnostic.offset === undefined || diagnostic.offsetSource !== 'document'
      ? undefined
      : lineOfOffset(text, diagnostic.offset);
  return {
    code: diagnostic.code,
    path: diagnostic.path,
    detail: diagnostic.detail,
    repair: schemaDiagnosticRepair(diagnostic.code).repair,
    ...(diagnostic.expected === undefined ? {} : { expected: diagnostic.expected }),
    ...(diagnostic.suggestions === undefined ? {} : { suggestions: diagnostic.suggestions }),
    ...(line === undefined ? {} : { line }),
  };
}

/** One builder refusal as the source panel states it. */
function problemOfRefusal(refusal: AuthoringRefusal): SourceProblem {
  return {
    code: refusal.code,
    path: refusal.path,
    detail: refusal.detail,
    repair: refusal.repair,
  };
}

/** Reads source text into the draft's own shape, or states every reason it cannot. */
export function readSource(text: string, format: SourceFormat): SourceRead {
  const inspection =
    format === 'yaml' ? inspectYamlDocument(text, 'draft') : inspectSchemaDocument(text, 'draft');
  if (inspection.ok) return draftOf(inspection.document);
  const { diagnostics } = inspection;
  const refusal = (entries: readonly SchemaDiagnostic[]): SourceRead => ({
    ok: false,
    problems: entries.map((entry) => problemOf(entry, text)),
  });
  // The draft's own empty declaration list is authoring state, not a statement about what the
  // document says; everything else the walk reports is sorted by what an author can do about it.
  const findings = diagnostics.filter((entry) => !isEmptyDraftFields(entry));
  // Only findings that can leave a draft admissible reach the tree the walk read: the empty list
  // above, and a completeness finding the classifier may call translator work. Anything else is
  // refused as the walk stated it, and text that may not even be a document is never narrowed.
  if (findings.length > 0 && !findings.some((entry) => entry.code === 'MESSAGE_LOCALE')) {
    return refusal(diagnostics);
  }
  // Ingestion refused the text, so there is no tree to narrow: its own findings are the statement.
  if (inspection.tree === undefined) return refusal(diagnostics);
  const read = draftOf(inspection.tree);
  // The reader's refusal is the statement when it refuses: the walk's own findings were authoring
  // work, and a translator gap painted as the reason a paste failed would name the wrong thing.
  if (!read.ok) return read;
  const split = classifyBuildDiagnostics(read.document, findings);
  return split.errors.length === 0 ? read : refusal(split.errors);
}

/** The draft a tree states, or the refusal its one authored slot earns. */
function draftOf(tree: unknown): SourceRead {
  const read = readDocument(tree);
  return read.ok
    ? { ok: true, document: read.document }
    : { ok: false, problems: [problemOfRefusal(read.refusal)] };
}

/** What applying source text did. */
export type SourceApply =
  | { readonly ok: true }
  | { readonly ok: false; readonly problems: readonly SourceProblem[] };

/**
 * Reads source text and, where it is a document, opens it as the draft in one undo step.
 *
 * The text is read first and nothing is written when it is refused, so an invalid paste leaves
 * the draft exactly as it was, byte for byte, because no command ran. A valid one is a single
 * history boundary: one undo returns to the state the author was looking at.
 */
export function applySource(
  session: DraftSession,
  text: string,
  format: SourceFormat,
): SourceApply {
  const read = readSource(text, format);
  if (!read.ok) return { ok: false, problems: read.problems };
  const replaced = session.replace(read.document);
  return replaced.ok ? { ok: true } : { ok: false, problems: [problemOfRefusal(replaced.refusal)] };
}

/**
 * The draft as an author reads it, in one presentation spelling.
 *
 * Identity stays `serializeDocument`'s canonical RFC 8785 text: hashes, revisions and digests are
 * taken over those bytes and must never move because a panel prettified them. This is the other
 * question, what a person looks at, and it is derived from the canonical text, which is the one
 * ordered view of a document: JSON is that tree indented two spaces with a closing newline, and
 * YAML is the `yaml` package's own rendering of the same tree, so both spellings carry the same
 * member order on every run.
 */
export function sourceText(document: AuthoringDocument, format: SourceFormat): string {
  const value: unknown = JSON.parse(serializeDocument(document));
  return format === 'json' ? `${JSON.stringify(value, null, 2)}\n` : stringifyYaml(value);
}
