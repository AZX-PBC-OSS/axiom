/**
 * Writing a command's verdict: diagnostics an author reads, and the artifact it asked for.
 *
 * A diagnostic line always begins with the document it came from, so a run over several files
 * never leaves a message whose subject the reader has to guess.
 */
import { mkdtemp, open, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { assertNever, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { CompileWarning } from '../compile/warning.js';
import { boundedDiagnosticLabel, boundedDiagnosticPath } from '../datasets/diagnostics.js';
import type { DatasetDiagnostic } from '../datasets/index.js';
import { datasetDiagnosticRepair } from '../datasets/repair.js';
import { parseDocumentPath } from '../document-path.js';
import { MAX_DIAGNOSTIC_PATH_CODE_POINTS, truncateCodePoints } from '../expr/values/code-points.js';
import { documentFormatOf } from '../ingest/document.js';
import type { DocumentFormat } from '../ingest/document.js';
import { ingestDocument } from '../ingest/yaml-document.js';
import { schemaDiagnosticRepair } from '../schema/repair.js';
import type { SchemaDiagnostic } from '../schema/validate.js';
import type { DiagnosticCap } from './args.js';
import { noun } from './count.js';
import { displayPath, STDIO_PATH } from './read.js';
import { causeText, jsonTerminalText, jsonText, printErrorLine, printLine } from './terminal.js';
import { EXIT_OK, EXIT_USAGE } from './usage.js';

/** One printed reason, and how many catalogue keys it stands for when locale lines are grouped. */
interface DiagnosticEntry {
  readonly diagnostic: SchemaDiagnostic;
  readonly keyCount: number;
}

/**
 * The grouping key for one per-key locale line, or `undefined` when the line stands alone.
 *
 * A misspelt locale in a catalogue is one mistake repeated under every message key, so the
 * validator's structured entries stay one per key while the report states it once. The cause
 * text participates as well as `(code, locale, expected)`: two lines that name different
 * defects must never be folded into one just because they share a locale.
 */
function localeGroupKey(diagnostic: SchemaDiagnostic): string | undefined {
  if (diagnostic.code !== 'MESSAGE_LOCALE') return undefined;
  if (diagnostic.messageKey === undefined || diagnostic.expected === undefined) return undefined;
  return JSON.stringify([
    diagnostic.code,
    diagnostic.locale ?? '',
    diagnostic.expected,
    diagnostic.detail,
  ]);
}

/** The diagnostics as the lines to print, with a repeated locale spelling stated once. */
function diagnosticEntries(diagnostics: readonly SchemaDiagnostic[]): readonly DiagnosticEntry[] {
  const entries: { diagnostic: SchemaDiagnostic; keyCount: number }[] = [];
  const groups = new Map<string, { index: number; count: number }>();
  for (const diagnostic of diagnostics) {
    const key = localeGroupKey(diagnostic);
    if (key === undefined) {
      entries.push({ diagnostic, keyCount: 1 });
      continue;
    }
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, { index: entries.length, count: 1 });
      entries.push({ diagnostic, keyCount: 1 });
      continue;
    }
    group.count += 1;
    const first = entries[group.index];
    if (first !== undefined)
      entries[group.index] = { diagnostic: first.diagnostic, keyCount: group.count };
  }
  return entries;
}

/**
 * How much of an offending line a diagnostic quotes, on each side of the caret.
 *
 * A document's line is as long as its author made it — one 50 MB JSON body is one line — and the
 * excerpt used to be the whole line plus `' '.repeat(column)`, so an over-long line made the
 * command write twice the document to stderr. The window is a report, not a proof: enough text
 * either side to read the mistake, in a line a CI log can carry.
 */
const EXCERPT_WINDOW = 160;
const EXCERPT_ELLIPSIS = '…';

/**
 * `line N, column M` and the offending line with a caret under `offset`, for a diagnostic
 * whose offset indexes the document the command read or the expression slot the path names.
 *
 * A document offset becomes a line, a column and the line itself. An expression offset
 * indexes the source in one slot, not the file, so the same window is drawn over the slot
 * text the path resolves to instead of over the document. The caller passes the parsed
 * document through `slotSource`, which fails soft: a path that names no string slot, or a
 * document that cannot be parsed, renders no excerpt rather than a caret at the wrong member.
 *
 * The quoted line is clamped to `EXCERPT_WINDOW` code units either side of the offset, so the
 * bytes a hostile document can make this write are a constant per diagnostic rather than twice
 * the line's length. The column still names the position in the real line; only the quote is a
 * window into it, and an ellipsis marks each clipped end.
 */
function sourceExcerpt(source: string, offset: number): readonly string[] {
  const bounded = Math.min(Math.max(offset, 0), source.length);
  const lineStart = source.lastIndexOf('\n', bounded - 1) + 1;
  const lineEnd = source.indexOf('\n', bounded);
  const line = source.slice(lineStart, lineEnd === -1 ? source.length : lineEnd).replace(/\r$/, '');
  const lineNumber = source.slice(0, lineStart).split('\n').length;
  const column = bounded - lineStart + 1;
  const from = Math.max(0, column - 1 - EXCERPT_WINDOW);
  const to = Math.min(line.length, column - 1 + EXCERPT_WINDOW);
  const head = from > 0 ? EXCERPT_ELLIPSIS : '';
  const tail = to < line.length ? EXCERPT_ELLIPSIS : '';
  const quoted = `${head}${line.slice(from, to)}${tail}`;
  // The caret sits under the offset within the quoted window, so the padding is bounded by the
  // window and the leading ellipsis it accounts for.
  const caretColumn = head.length + (column - 1 - from);
  return [
    `  line ${String(lineNumber)}, column ${String(column)}`,
    `  ${quoted}`,
    `  ${' '.repeat(Math.min(caretColumn, quoted.length))}^`,
  ];
}

/**
 * The expression source the diagnostic path names, or `undefined` when there is none.
 *
 * An expression slot is authored as document text, so the excerpt is drawn from the slot
 * value rather than from the whole document. The walk reads an already-parsed document by
 * the path the compiler rendered, checking own properties only so prototype names never
 * resolve as slots. Only a string slot is an excerpt source: a compiled node, a missing
 * member or a non-string value renders no excerpt. Nothing here changes an offset; the
 * excerpt is display only.
 */
function slotSource(document: unknown, path: string): string | undefined {
  const parsed = parseDocumentPath(path);
  if (!parsed.ok) return undefined;
  let current: unknown = document;
  for (const segment of parsed.segments) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current)) return undefined;
      current = current[segment];
      continue;
    }
    if (typeof current !== 'object' || current === null || Array.isArray(current)) {
      return undefined;
    }
    if (!Object.hasOwn(current, segment)) return undefined;
    current = Reflect.get(current, segment);
  }
  return typeof current === 'string' ? current : undefined;
}

/** Lazily resolved document tree used to extract expression slots during one diagnostic report. */
type ExcerptDocument =
  | { readonly status: 'unparsed' }
  | { readonly status: 'parsed'; readonly value: unknown }
  | { readonly status: 'unavailable' };

/**
 * How many times `reportSchemaDiagnostics` parsed a document from source text to draw
 * expression excerpts. Counted rather than timed, so tests verify one parse per report
 * without a wall-clock assertion.
 */
let excerptParseCount = 0;

/** Process-lifetime count of source parses performed for expression excerpts. */
export function excerptDocumentParses(): number {
  return excerptParseCount;
}

/** Optional context a caller already holds when rendering schema diagnostics. */
export interface DiagnosticReportOptions {
  /** Authoring spelling of `source`, when the caller already decided it from the path. */
  readonly format?: DocumentFormat;
  /** Already-ingested document tree, so expression excerpts never re-parse `source`. */
  readonly document?: unknown;
}

/**
 * The candidate spelling a diagnostic carries, unless its cause already states one.
 *
 * A suggestion travels twice: as prose in `detail` for an expression refusal, and as the
 * structured `suggestions` list an editor offers. Printing the list unconditionally would
 * repeat "did you mean f_amount?" on the same line. A diagnostic with a canonical `expected`
 * form already states the repair and its candidates, so the list adds only noise there; the
 * list is the repair for a cause — a misspelt root member, a field source — that names none.
 */
function suggestionText(diagnostic: SchemaDiagnostic): string {
  const suggestions = diagnostic.suggestions;
  if (suggestions === undefined || suggestions.length === 0) return '';
  if (diagnostic.expected !== undefined) return '';
  if (/\bdid you mean\b/iu.test(diagnostic.detail)) return '';
  // Never truncate a suggestion into a fake spelling with `...`: omit any candidate that exceeds
  // the label ceiling, while leaving the structured `diagnostic.suggestions` intact for editors.
  const printable = suggestions.filter((name) => boundedDiagnosticLabel(name) === name);
  if (printable.length === 0) return '';
  return `did you mean ${printable.map((name) => `\`${name}\``).join(' or ')}?`;
}

/**
 * Appends a repair clause to a cause. A cause that already ended a sentence — a validator
 * message usually does — starts the clause as its own sentence; every other cause joins it
 * with the semicolon the report uses between a fact and its repair.
 */
function withRepair(detail: string, clause: string): string {
  if (clause === '') return detail;
  return detail.endsWith('.')
    ? `${detail} ${clause.charAt(0).toUpperCase()}${clause.slice(1)}`
    : `${detail}; ${clause}`;
}

/** One diagnostic line, without the document prefix, with the repair the diagnostic carries. */
function diagnosticText(diagnostic: SchemaDiagnostic): string {
  const expected = diagnostic.expected === undefined ? '' : `expected \`${diagnostic.expected}\``;
  // Schema paths use whole-string truncation rather than dataset dot-splitting (`boundedDiagnosticPath`),
  // because a legal dotted `messageKey` can contain segments longer than 64 code points.
  const boundedPath = truncateCodePoints(diagnostic.path, MAX_DIAGNOSTIC_PATH_CODE_POINTS);
  let text = `${boundedPath}: ${diagnostic.code}: ${diagnostic.detail}`;
  text = withRepair(text, suggestionText(diagnostic));
  text = withRepair(text, expected);
  return withRepair(text, unstatedRepair(diagnostic));
}

/**
 * The repair the code's row states, unless the detail already states it.
 *
 * A specific cause that ends with the action — a duplicate that says which identifier to
 * choose — stays one sentence. A cause that is only a fact — a metaschema keyword, an
 * ingestion parser's message, a count — receives the code's repair here, so a terminal line
 * never leaves an author without an action.
 */
function unstatedRepair(diagnostic: SchemaDiagnostic): string {
  if (diagnostic.repairStated === true) return '';
  // A suggestion is already the repair for a misspelt name: printing the code's generic action
  // beside `did you mean \`fields\`?` would state the same fix twice in different words.
  if (diagnostic.suggestions !== undefined && diagnostic.suggestions.length > 0) return '';
  const { anchor, repair } = schemaDiagnosticRepair(diagnostic.code);
  return diagnostic.detail.toLowerCase().includes(anchor.toLowerCase()) ? '' : repair;
}

/**
 * Prints a compile's warnings on the diagnostics stream, without changing the exit code.
 *
 * A warning is advice, not a refusal, so the line is written to stderr beside a
 * successful check or compile and the command still exits 0. The detail already names the
 * replacement or the declaration that removes the finding; printing it here is what makes the
 * warning visible to an author who never reads the `CompileSuccess` object.
 */
export function reportCompileWarnings(target: string, warnings: readonly CompileWarning[]): void {
  for (const warning of warnings) {
    printErrorLine(`${displayPath(target)}: ${warning.path}: ${warning.code}: ${warning.detail}`);
  }
}

/**
 * Prints a schema's diagnostics, bounded by the cap the operator named.
 *
 * The bound is on the report only — the diagnostics arrive exhaustive from `compile()` —
 * and a capped report ends by naming how many were withheld, so an operator always knows
 * whether the list they read is the whole verdict. `source` is the text the command read, so
 * a documented position becomes a line, a column and the line itself.
 */
export function reportSchemaDiagnostics(
  target: string,
  source: string,
  diagnostics: readonly SchemaDiagnostic[],
  cap: DiagnosticCap,
  options: DiagnosticReportOptions = {},
): void {
  const format = options.format ?? documentFormatOf(target);
  let excerptDocument: ExcerptDocument =
    options.document !== undefined
      ? { status: 'parsed', value: options.document }
      : { status: 'unparsed' };
  const entries = diagnosticEntries(diagnostics);
  const shown = cap === 'all' ? entries : entries.slice(0, cap);
  for (const entry of shown) {
    const suffix = entry.keyCount > 1 ? `; affects ${String(entry.keyCount)} message keys` : '';
    printErrorLine(`${target}: ${diagnosticText(entry.diagnostic)}${suffix}`);
    const offset = entry.diagnostic.offset;
    if (offset === undefined) continue;
    if (entry.diagnostic.offsetSource === 'document') {
      for (const line of sourceExcerpt(source, offset)) printErrorLine(line);
      continue;
    }
    // An expression offset is drawn over the slot text, using the same clamp. The document is
    // parsed at most once per report (and zero times when the caller passed the ingested tree).
    // A path that names no string slot renders no excerpt; the diagnostic line above still
    // carries the path, the code and the repair.
    if (entry.diagnostic.offsetSource === 'expression') {
      if (excerptDocument.status === 'unparsed') {
        excerptParseCount += 1;
        const ingested = ingestDocument(source, format);
        excerptDocument = ingested.ok
          ? { status: 'parsed', value: ingested.value }
          : { status: 'unavailable' };
      }
      if (excerptDocument.status !== 'parsed') continue;
      const slot = slotSource(excerptDocument.value, entry.diagnostic.path);
      if (slot === undefined) continue;
      for (const line of sourceExcerpt(slot, offset)) printErrorLine(line);
    }
  }
  const shownCount = shown.reduce((total, entry) => total + entry.keyCount, 0);
  const withheld = diagnostics.length - shownCount;
  if (withheld > 0) {
    printErrorLine(
      `${target}: … and ${String(withheld)} more ${noun(withheld, 'diagnostic')} withheld; run again with --max-diagnostics=all to see them`,
    );
  }
}

/** Where an author looks for a dataset problem: the table row and the declared column. */
function datasetLocation(diagnostic: DatasetDiagnostic): string {
  const parts: string[] = [];
  if (diagnostic.row !== undefined) parts.push(`row ${String(diagnostic.row)}`);
  if (diagnostic.column !== undefined) {
    parts.push(`column ${boundedDiagnosticLabel(diagnostic.column)}`);
  }
  return parts.length === 0 ? 'table' : parts.join(', ');
}

/** Prints dataset diagnostics, each with the document, position and member path at fault. */
export function reportDatasetDiagnostics(
  target: string,
  diagnostics: readonly DatasetDiagnostic[],
): void {
  for (const diagnostic of diagnostics) {
    const { anchor, repair } = datasetDiagnosticRepair(diagnostic.code);
    const action = diagnostic.detail.toLowerCase().includes(anchor.toLowerCase())
      ? ''
      : `; ${repair}`;
    printErrorLine(
      `${target}: ${datasetLocation(diagnostic)}: ${diagnostic.code}: ${diagnostic.detail}${action} [${boundedDiagnosticPath(diagnostic.path)}]`,
    );
  }
}

/**
 * Emits a command's JSON artifact to `--out`, or to stdout when the operator named no file.
 * A file is data and gets the document itself; a terminal gets the spelling whose code
 * points cannot act on it. `--out -` is the explicit spelling of the stdout default.
 * The file is staged beside its destination and renamed into place, so a failed write
 * cannot leave a truncated artifact or let a planted symlink redirect the bytes, and an output
 * that names an input is refused by the file's own identity rather than by how its path is
 * spelled — a symlinked directory or a hard link is refused too, rather than replacing the
 * document the command just read.
 */
export async function emitJson(
  out: string | undefined,
  value: unknown,
  inputs: readonly string[] = [],
): Promise<number> {
  // A terminal gets the escaped spelling; a file gets the document itself, which is what a tool
  // reading the artifact expects. `--out -` names the terminal, not a file called `-`.
  const toTerminal = out === undefined || out === STDIO_PATH;
  const text = toTerminal ? `${jsonText(value)}\n` : `${JSON.stringify(value, null, 2)}\n`;
  return emitText(out, text, inputs);
}

/**
 * Emits a value as restricted-JCS canonical text, so two runs that decided the same thing write
 * the same bytes. Those bytes make publish proposals comparable, never authenticated: a later
 * gate re-derives its verdict from the artifact, the suites and the tables rather than letting
 * the file stand in for the run.
 *
 * A file gets those canonical bytes. `--out -` names the terminal, and a report interpolates what
 * an untrusted document declared — a vector's `expected`, a suite's refusal — so the stream gets
 * the same bytes with each code point a terminal acts on spelled as its JSON escape: a legal
 * spelling of the same report, which is what a caller piping it onward parses back.
 */
export async function emitCanonicalJson(
  out: string | undefined,
  value: unknown,
  inputs: readonly string[] = [],
): Promise<number> {
  const canonical = `${canonicalizeRestricted(value)}\n`;
  const toTerminal = out === undefined || out === STDIO_PATH;
  return emitText(out, toTerminal ? jsonTerminalText(canonical) : canonical, inputs);
}

/** Outcome of resolving one filesystem path to its `(device, inode)` identity. */
type FileIdentityResult =
  | { readonly status: 'found'; readonly identity: string }
  | { readonly status: 'absent' }
  | { readonly status: 'error'; readonly cause: unknown };

/** The Node error code carried by a filesystem failure, when present. */
function errorCode(cause: unknown): string | undefined {
  if (typeof cause !== 'object' || cause === null || !('code' in cause)) return undefined;
  return typeof cause.code === 'string' ? cause.code : undefined;
}

/**
 * The file one path reaches now, as its `(device, inode)` identity, distinguishing an absent
 * path (`ENOENT`) from any other `stat` failure (`EACCES`, `ELOOP`, `ENOTDIR`, and so on).
 *
 * `stat` follows every symlink, so two spellings of one file (a symlinked directory, a hard
 * link, a relative name) answer with the same identity. Only `ENOENT` means nothing exists at
 * the path; any other failure must fail closed rather than disable the input-replacement guard.
 */
async function fileIdentity(target: string): Promise<FileIdentityResult> {
  try {
    const info = await stat(target);
    return { status: 'found', identity: `${String(info.dev)}:${String(info.ino)}` };
  } catch (cause) {
    if (errorCode(cause) === 'ENOENT') return { status: 'absent' };
    return { status: 'error', cause };
  }
}

/** Writes `text` to the named destination or standard output. */
async function emitText(
  out: string | undefined,
  text: string,
  inputs: readonly string[],
): Promise<number> {
  if (out === undefined || out === STDIO_PATH) {
    process.stdout.write(text);
    return EXIT_OK;
  }
  // A destination that already names a document this run read would replace it, however the
  // path is spelled: a symlinked directory or a hard link hides the same file behind another
  // name, which a comparison of the written paths cannot see. `-` is a stream, not a path, so
  // it is never an input a destination could replace. Any non-ENOENT stat failure fails closed
  // so an unverified destination or input cannot bypass the guard.
  const destination = await fileIdentity(out);
  switch (destination.status) {
    case 'error':
      printErrorLine(`axiom-cli: cannot write ${out}: ${causeText(destination.cause)}`);
      return EXIT_USAGE;
    case 'absent':
      break;
    case 'found': {
      for (const input of inputs) {
        if (input === STDIO_PATH) continue;
        const identity = await fileIdentity(input);
        switch (identity.status) {
          case 'absent':
            continue;
          case 'found':
            if (identity.identity === destination.identity) {
              printErrorLine(`axiom-cli: --out ${out} would replace an input document`);
              return EXIT_USAGE;
            }
            continue;
          case 'error':
            printErrorLine(
              `axiom-cli: cannot verify whether --out ${out} would replace input ${input}: ${causeText(identity.cause)}`,
            );
            return EXIT_USAGE;
          default:
            return assertNever(identity);
        }
      }
      break;
    }
    default:
      return assertNever(destination);
  }
  // The bytes are staged in a directory nobody can predict, created exclusively, and flushed
  // before the rename: a symlink planted at a guessable name cannot redirect the write, and a
  // failed flush cannot leave a truncated artifact in place of the verdict.
  let staging: string | undefined;
  try {
    staging = await mkdtemp(join(dirname(out), '.axiom-out-'));
    const temporary = join(staging, 'artifact');
    const handle = await open(temporary, 'wx');
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, out);
  } catch (cause) {
    printErrorLine(`axiom-cli: cannot write ${out}: ${causeText(cause)}`);
    return EXIT_USAGE;
  } finally {
    if (staging !== undefined) await rm(staging, { recursive: true, force: true });
  }
  printLine(`wrote ${out}`);
  return EXIT_OK;
}
