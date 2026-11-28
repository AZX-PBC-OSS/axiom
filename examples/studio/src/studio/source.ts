import { readDocument, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringRefusal } from '@azx-pbc/axiom-builder';
import { inspectSchemaDocument, inspectYamlDocument } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic, SchemaDiagnosticCode } from '@azx-pbc/axiom-compiler';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { DraftSession } from './session.js';

/**
 * The source door: a document written as JSON or as YAML, read through the compiler's front door
 * and narrowed through the builder's reader.
 *
 * The two stages are deliberate. The compiler ingests the text and runs the checks no JSON Schema
 * keyword can express — the closed metaschema, every declaration, rule and message — so a
 * document is admitted only if the compiler would build it; the builder's `readDocument` then
 * turns that validated tree into the authored shape, refusing the parsed-expression and compiled
 * message forms a draft never stores. Nothing here parses YAML twice: the compiler owns that
 * front door, resolving anchors and refusing what JSON cannot express, and the studio only reads
 * the value it produced.
 *
 * A document the compiler refuses is not saved, and says why at the path it names.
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
  /** The code-unit offset the compiler stopped at, when it names one. */
  readonly offset?: number;
  /** The one-based line the offset falls on, computed against the text that was read. */
  readonly line?: number;
}

/** What reading source text found. */
export type SourceRead =
  | { readonly ok: true; readonly document: AuthoringDocument }
  | { readonly ok: false; readonly problems: readonly SourceProblem[] };

/**
 * The repair a compiler diagnostic implies, as one sentence.
 *
 * The compiler states a cause at a path; the repair is the host's sentence about what to write
 * instead. Every code of the closed set is listed, so a code the compiler adds is a typecheck
 * failure here rather than a refusal with no repair beside it.
 */
export function repairFor(code: SchemaDiagnosticCode): string {
  switch (code) {
    case 'JSON_INGEST_ERROR':
      return 'write restricted JSON: no duplicate member names, no leading BOM, and whole numbers only — decimals and money minors are canonical decimal strings';
    case 'YAML_INGEST_ERROR':
      return 'write the JSON-safe core YAML subset: no custom tags, no merge keys and one document';
    case 'SCHEMA_INVALID':
      return 'correct the member the path names so the document matches the closed metaschema';
    case 'DUPLICATE_IDENTIFIER':
      return 'give every declaration, rule, option and step one unique id';
    case 'DUPLICATE_WRITER':
      return 'name one field each computed value writes; two rules may not write one field';
    case 'CYCLE_DETECTED':
      return 'break the cycle between computed fields so every value can be evaluated';
    case 'INVALID_ROW_KEY':
      return 'name a declared field the key is read from, or state the natural key a row already carries';
    case 'INVALID_CONTROL':
      return 'choose a control the field’s primitive admits, or omit the control';
    case 'INVALID_RULE_SCOPE':
      return 'state a scope the rule kind admits for the field it addresses';
    case 'SIGNATURE_COVERAGE':
      return 'list the declared fields the signature binds, in order, excluding the signature itself and its container';
    case 'INVALID_TEST_VALUE':
      return 'supply a case value the field’s declaration admits';
    case 'UNRESOLVED_MESSAGE_KEY':
      return 'state a text for the key the declaration or rule names, or point it at an entry the catalogue holds';
    case 'MESSAGE_LOCALE':
      return 'declare the locale in `locales` before filing text under it, or remove the text';
    case 'DATASET_DECLARATION_MISSING':
      return 'supply a compiled declaration for the table the document pins, at the pinned version';
    case 'MESSAGE_COMPILE_ERROR':
      return 'write ICU MessageFormat 1 the compiler can compile';
    case 'MESSAGE_BINDING':
      return 'bind the message’s arguments with the rule or layout node that raises it';
    case 'RULE_REFERENCE':
      return 'name a declared field, rule or context root, in the spelling the document declares';
    case 'PRIMARY_SELECTION':
      return 'designate a gate or screen the document declares, or clear the designation';
    case 'LAYOUT_STRUCTURE':
      return 'place each node where the layout grammar admits it and keep each field placed once';
    case 'EXPR_PARSE_ERROR':
      return 'write Expr v1 source the compiler can parse';
    case 'TYPE_MISMATCH':
      return 'state an expression whose operand types agree, as the referenced declarations state them';
    case 'UNKNOWN_IDENTIFIER':
      return 'name a field or context root the document declares';
    case 'MONEY_ARITHMETIC':
      return 'keep money in its minor units: compare and combine amounts of one currency only';
    case 'PATTERN_UNSUPPORTED':
      return 'use the supported pattern form, as `matches(field, "...")` with a supported expression';
    case 'COST_BUDGET_EXCEEDED':
      return 'state a smaller expression; the evaluation budget counts every node it visits';
    case 'TABLE_NOT_DECLARED':
      return 'declare the table in `datasets` before a rule reads it';
    case 'UNKNOWN_OPTION':
      return 'spell an option code the field declares, or declare the code on the field';
    case 'INVALID_CONSTANT_EXPRESSION':
      return 'write a constant expression the evaluator can fold: check the divisor, the date and the units';
    case 'OVERLAY_REFUSED':
      return 'change the overlay so it adds rather than removes or renames a published field, and so its domain still admits every value the base admitted';
    default:
      return assertNever(code);
  }
}

/** One compiler diagnostic as the source panel states it. */
function problemOf(diagnostic: SchemaDiagnostic): SourceProblem {
  return {
    code: diagnostic.code,
    path: diagnostic.path,
    detail: diagnostic.detail,
    repair: repairFor(diagnostic.code),
    ...(diagnostic.expected === undefined ? {} : { expected: diagnostic.expected }),
    ...(diagnostic.suggestions === undefined ? {} : { suggestions: diagnostic.suggestions }),
    ...(diagnostic.offset === undefined ? {} : { offset: diagnostic.offset }),
  };
}

/**
 * The one-based line a code-unit offset falls on, or `undefined` when the offset is not one.
 *
 * The source editor shows line numbers, so a refusal that carries an offset can name the line an
 * author fixes rather than only the JSON path above it. An offset outside the text is not a line:
 * the text may have changed since it was read, and a guessed line would point at the wrong place.
 */
export function lineOfOffset(text: string, offset: number | undefined): number | undefined {
  if (offset === undefined || !Number.isSafeInteger(offset) || offset < 0 || offset > text.length) {
    return undefined;
  }
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (text.charCodeAt(index) === 10) line += 1;
  }
  return line;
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
  const inspection = format === 'yaml' ? inspectYamlDocument(text) : inspectSchemaDocument(text);
  if (!inspection.ok) {
    return { ok: false, problems: inspection.diagnostics.map(problemOf) };
  }
  // The compiler's inspection is the validation; its returned tree is a normalised view and can
  // drop a node the author wrote (a field under a step). For JSON the original parse is still in
  // hand, so narrow that instead: the compiler already accepted the same bytes.
  let candidate: unknown = inspection.document;
  if (format === 'json') {
    try {
      candidate = JSON.parse(text);
    } catch {
      candidate = inspection.document;
    }
  }
  const read = readDocument(candidate);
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
 * the draft exactly as it was — byte for byte, because no command ran. A valid one is a single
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

/** The draft as source text, the spelling the JSON editor loads. */
export function draftSource(document: AuthoringDocument): string {
  return serializeDocument(document);
}
