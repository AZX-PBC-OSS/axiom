/**
 * Extracts every fenced documentation example under `docs/` into the executable corpus at
 * `spec/corpus/expr/doc-examples.json` and executes each vector. Two fences are extracted:
 * ```` ```axiom ```` states one expression, which this module parses into the runtime's example
 * expression tree, and ```` ```axiom-schema ```` states one whole document, which
 * `tools/schema-examples.ts` compiles and evaluates. Any ```` ```axiom-schema ````, ```` ```json ````
 * or ```` ```yaml ```` fence whose authored document carries `testCases` also has those embedded
 * cases executed: the page claims those cases hold, so the gate that reads every page runs them.
 *
 * The notation and the walking-skeleton vocabulary are defined in `docs/expr/README.md`.
 * A block that breaks either one fails extraction rather than being skipped, because a
 * documentation example nobody executes is a claim, not a checked result.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { compile, compileYaml, runEmbeddedVectors } from '@azx-pbc/axiom-compiler';
import { DIAGNOSTICS, IMPLEMENTED_OPERATORS, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { WALKING_SKELETON_BUILTINS, parseExampleExpression } from '@azx-pbc/axiom-runtime/docs';
import type {
  BuiltinDoc,
  BuiltinExample,
  ExampleNode,
  ExampleOperator,
} from '@azx-pbc/axiom-runtime/docs';
import type { DiagnosticCode, WireValue } from '@azx-pbc/axiom-runtime';
import { executeCorpus } from './doc-examples.js';
import type { CorpusVector, DocExampleCorpus, Expectation } from './doc-examples.js';
import { executeSchemaVectors, parseSchemaVector } from './schema-examples.js';
import type { SchemaVector } from './schema-examples.js';
import { isEntryPoint, repoRootFrom, runTool } from './cli.js';
import type { ToolResult } from './cli.js';

/** Where the generated corpus lives, relative to the repository root. */
export const CORPUS_PATH = 'spec/corpus/expr/doc-examples.json';

/** Where the clause attribution the corpus joins lives, relative to the repository root. */
export const CLAUSE_ATTRIBUTION_PATH = 'spec/corpus/expr/clause-attribution.json';

/** Where the normative clauses themselves are defined. */
export const EXPR_SPEC_PATH = 'spec/semantics/expr-v1.md';

/** The connectives the example notation executes; each one is attributed in the corpus. */
export const EXAMPLE_CONNECTIVES = [
  'and',
  'or',
  'not',
  'if',
  'coalesce',
] as const satisfies readonly ExampleOperator['kind'][];

/** The clauses one documented built-in implements, and each of its examples demonstrates. */
export interface BuiltinAttribution {
  readonly clauses: readonly string[];
  /** Keyed by the example's exact `expr` source, so the join has one reading. */
  readonly examples: Readonly<Record<string, readonly string[]>>;
}

/**
 * The attribution corpus. Normative clause identifiers live under `spec/`, never in the
 * runtime source that implements them; this module joins them onto the registry by
 * built-in name and exact example expression.
 */
export interface ClauseAttribution {
  readonly builtins: Readonly<Record<string, BuiltinAttribution>>;
  readonly connectives: Readonly<Record<string, readonly string[]>>;
  /** The clause the two example sentinels rely on. */
  readonly sentinels: readonly string[];
}

/** Attribution as read from disk, plus the reasons a read failed. */
export interface ClauseAttributionRead {
  readonly attribution: ClauseAttribution;
  readonly problems: readonly string[];
}

const EMPTY_ATTRIBUTION: ClauseAttribution = {
  builtins: {},
  connectives: {},
  sentinels: [],
};

/** One documented example with the clauses it demonstrates joined onto it. */
export interface AttributedBuiltinExample extends BuiltinExample {
  readonly clauses: readonly string[];
}

/** A documented built-in with the attribution data the reference pages render. */
export interface AttributedBuiltin extends Omit<BuiltinDoc, 'examples'> {
  readonly clauses: readonly string[];
  readonly examples: readonly AttributedBuiltinExample[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string');
}

function requireClauseList(value: unknown, where: string): readonly string[] {
  if (!isStringArray(value)) {
    throw new Error(`${where}: expected a list of clause identifiers`);
  }
  return value;
}

/**
 * Validates the attribution corpus at its boundary. Parsing every list here is what makes
 * the join below total: a reader that trusted `JSON.parse` would discover a wrong shape
 * as a crash inside a renderer instead of as a named problem in the gate.
 */
export function parseClauseAttribution(value: unknown): ClauseAttribution {
  if (!isRecord(value)) {
    throw new Error(`${CLAUSE_ATTRIBUTION_PATH}: expected an object`);
  }
  const { builtins, connectives, sentinels } = value;
  if (!isRecord(builtins)) {
    throw new Error(`${CLAUSE_ATTRIBUTION_PATH}: expected a \`builtins\` object`);
  }
  const parsedBuiltins: Record<string, BuiltinAttribution> = {};
  for (const [name, entry] of Object.entries(builtins)) {
    const where = `${CLAUSE_ATTRIBUTION_PATH}: builtin ${name}`;
    if (!isRecord(entry)) throw new Error(`${where}: expected an object`);
    const clauses = requireClauseList(entry['clauses'], where);
    if (!isRecord(entry['examples'])) throw new Error(`${where}: expected an \`examples\` object`);
    const examples: Record<string, readonly string[]> = {};
    for (const [expr, exampleClauses] of Object.entries(entry['examples'])) {
      examples[expr] = requireClauseList(exampleClauses, `${where} example ${expr}`);
    }
    parsedBuiltins[name] = { clauses, examples };
  }
  if (!isRecord(connectives)) {
    throw new Error(`${CLAUSE_ATTRIBUTION_PATH}: expected a \`connectives\` object`);
  }
  const parsedConnectives: Record<string, readonly string[]> = {};
  for (const [name, clauses] of Object.entries(connectives)) {
    parsedConnectives[name] = requireClauseList(
      clauses,
      `${CLAUSE_ATTRIBUTION_PATH}: connective ${name}`,
    );
  }
  return {
    builtins: parsedBuiltins,
    connectives: parsedConnectives,
    sentinels: requireClauseList(sentinels, `${CLAUSE_ATTRIBUTION_PATH}: sentinels`),
  };
}

/**
 * Reads the attribution corpus. A missing or malformed file yields an empty attribution
 * and the reason, so every gate reports it as a problem rather than throwing a stack.
 */
export async function readClauseAttribution(root: string): Promise<ClauseAttributionRead> {
  let text: string;
  try {
    text = await readFile(path.join(root, CLAUSE_ATTRIBUTION_PATH), 'utf8');
  } catch {
    return {
      attribution: EMPTY_ATTRIBUTION,
      problems: [`${CLAUSE_ATTRIBUTION_PATH}: missing; run \`pnpm docs:gen\``],
    };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {
      attribution: EMPTY_ATTRIBUTION,
      problems: [`${CLAUSE_ATTRIBUTION_PATH}: is not valid JSON`],
    };
  }
  try {
    return { attribution: parseClauseAttribution(value), problems: [] };
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return { attribution: EMPTY_ATTRIBUTION, problems: [detail] };
  }
}

/**
 * Reads the attribution corpus or throws. The gates use `readClauseAttribution` so they can
 * report the reason; this is for callers that cannot proceed without it.
 */
export async function loadClauseAttribution(root: string): Promise<ClauseAttribution> {
  const read = await readClauseAttribution(root);
  if (read.problems.length > 0) throw new Error(read.problems.join('\n'));
  return read.attribution;
}

/**
 * Joins the documented registry to its attribution. A missing entry becomes an empty
 * clause list; `attributionProblems` is what reports the hole, so rendering never throws
 * on drift and the gate names it once.
 */
export function attributeBuiltins(
  builtins: readonly BuiltinDoc[],
  attribution: ClauseAttribution,
): readonly AttributedBuiltin[] {
  return builtins.map((builtin) => {
    const entry = attribution.builtins[builtin.name];
    return {
      ...builtin,
      clauses: entry?.clauses ?? [],
      examples: builtin.examples.map((example) => ({
        ...example,
        clauses: entry?.examples[example.expr] ?? [],
      })),
    };
  });
}

/** Every hole in the join between the documented built-ins and the attribution corpus. */
export function attributionProblems(
  builtins: readonly BuiltinDoc[],
  attribution: ClauseAttribution,
): readonly string[] {
  const problems: string[] = [];
  const documented = new Set<string>(builtins.map((builtin) => builtin.name));
  for (const name of Object.keys(attribution.builtins)) {
    if (!documented.has(name)) {
      problems.push(
        `${CLAUSE_ATTRIBUTION_PATH}: names ${name}, which no documented built-in defines`,
      );
    }
  }
  for (const builtin of builtins) {
    const where = `builtin ${builtin.name}`;
    const entry = attribution.builtins[builtin.name];
    if (entry === undefined) {
      problems.push(`${where}: has no entry in ${CLAUSE_ATTRIBUTION_PATH}`);
      continue;
    }
    const examples = new Set<string>();
    for (const example of builtin.examples) {
      if (examples.has(example.expr)) {
        problems.push(`${where}: documents the same example expression twice: ${example.expr}`);
      }
      examples.add(example.expr);
    }
    for (const expr of Object.keys(entry.examples)) {
      if (!examples.has(expr)) {
        problems.push(
          `${where}: attribution names an example the registry does not document: ${expr}`,
        );
      }
    }
    for (const expr of examples) {
      if (entry.examples[expr] === undefined) {
        problems.push(`${where}: example has no attribution: ${expr}`);
      }
    }
  }
  const connectives = new Set<string>(EXAMPLE_CONNECTIVES);
  for (const name of Object.keys(attribution.connectives)) {
    if (!connectives.has(name)) {
      problems.push(
        `${CLAUSE_ATTRIBUTION_PATH}: attributes connective ${name}, which the example notation does not execute`,
      );
    }
  }
  for (const name of connectives) {
    const clauses = attribution.connectives[name];
    if (clauses === undefined) {
      problems.push(`${CLAUSE_ATTRIBUTION_PATH}: connective ${name} has no attribution`);
    } else if (clauses.length === 0) {
      problems.push(`${CLAUSE_ATTRIBUTION_PATH}: connective ${name} cites no clause`);
    }
  }
  if (attribution.sentinels.length === 0) {
    problems.push(`${CLAUSE_ATTRIBUTION_PATH}: the sentinels cite no clause`);
  }
  return problems;
}

const DIAGNOSTIC_CODES: ReadonlySet<string> = new Set(DIAGNOSTICS.map((doc) => doc.code));

/**
 * The clauses a registered built-in example demonstrates, looked up by the example's exact
 * source. A generated reference page renders every registered example, so the vector
 * extracted from that page carries the precise attribution the corpus authored rather
 * than the whole built-in contract.
 */
function demonstratedClauses(
  attribution: ClauseAttribution,
  expr: string,
): readonly string[] | undefined {
  for (const entry of Object.values(attribution.builtins)) {
    const clauses = entry.examples[expr];
    if (clauses !== undefined) return clauses;
  }
  return undefined;
}

/** Reads one documented `expect:` line. */
export function parseExpectation(text: string): Expectation {
  const trimmed = text.trim();
  const refusal = /^error\(([A-Z_]+)\)$/.exec(trimmed);
  if (refusal !== null) {
    const code = refusal[1] ?? '';
    if (!DIAGNOSTIC_CODES.has(code)) {
      throw new Error(`error(${code}) does not name a code in the diagnostics registry`);
    }
    return { kind: 'error', code: code as DiagnosticCode };
  }
  if (trimmed === 'UNKNOWN' || trimmed === 'DEFERRED') {
    return { kind: 'undetermined', value: trimmed };
  }
  if (trimmed === 'PASS' || trimmed === 'FAIL') return { kind: 'outcome', outcome: trimmed };
  // An expected value is a canonical wire value, so it is ingested under the same
  // restrictions as any other canonical JSON: no floats, no `-0`, no duplicate members.
  return { kind: 'value', value: parseRestrictedJson(trimmed) as WireValue };
}

/** One fenced ```` ```axiom ```` block, as the two directives it must contain. */
export interface ExampleBlock {
  /** Repository-relative path with `/` separators. */
  readonly file: string;
  /** 1-based line of the opening fence. */
  readonly line: number;
  /**
   * The block's stable anchor: the nearest preceding heading's slug, then the block's
   * ordinal under that heading. Prose inserted above a block does not move it.
   */
  readonly anchor: string;
  readonly expr: string;
  readonly expected: string;
}

/** The fence that opens a block the two-line expression convention recognizes. */
const AXIOM_FENCE = '```axiom';

/** The fence that opens a schema vector, which states a whole document rather than one expression. */
const SCHEMA_FENCE = '```axiom-schema';

/** Any fence, as its marker and the info string that follows it. */
const FENCE = /^(`{3,}|~{3,})\s*(\S*)/;

/**
 * An ATX heading, as its level and text. The scanner only tests this on a line outside a
 * fence, so a heading written inside an example stays content.
 */
const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?$/;

/** The anchor a block before the page's first heading carries. */
const PREAMBLE_ANCHOR = 'preamble';

/**
 * A heading's slug: its words, lowercased and joined by `-`.
 *
 * The corpus id used to be `path#line`, so inserting a paragraph above an example silently
 * renumbered every block below it and failed `pnpm docs:check`. A heading names a section
 * that prose does not rename, and `blockId` scopes the ordinal to that section, so an
 * author can add a paragraph without touching a single id.
 */
export function headingSlug(text: string): string {
  const plain = text
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase();
  const slug = plain.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug === '' ? 'section' : slug;
}

/** The block's id: its file and its heading-scoped anchor, for example `docs/a.md#examples/2`. */
export function blockId(block: { readonly file: string; readonly anchor: string }): string {
  return `${block.file}#${block.anchor}`;
}

/**
 * The anchor base for a heading, made unique within its page. A page may repeat a heading
 * word, and two sections sharing an anchor would make two blocks share an id.
 */
function uniqueHeadingAnchor(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let occurrence = 2;
  while (used.has(`${base}-${String(occurrence)}`)) occurrence += 1;
  const anchor = `${base}-${String(occurrence)}`;
  used.add(anchor);
  return anchor;
}

/** The location and content every fenced block carries. */
interface ScannedBlockBase {
  /** Repository-relative path with `/` separators. */
  readonly file: string;
  /** 1-based line of the opening fence. */
  readonly line: number;
  readonly anchor: string;
  readonly content: readonly string[];
}

/** One fenced block the documentation convention owns, with the parser its info string names. */
type ScannedBlock = ScannedBlockBase &
  (
    | { readonly kind: 'example' | 'schema' }
    | { readonly kind: 'document'; readonly format: 'json' | 'yaml' }
  );

/**
 * Every fenced block the convention owns in one documentation page, in source order.
 *
 * One scanner serves both fences: closure, marker handling and the refusal of an `axiom`
 * spelling the convention does not define belong to the convention, and a second scanner
 * would answer them differently.
 */
function scanBlocks(file: string, text: string): readonly ScannedBlock[] {
  const blocks: ScannedBlock[] = [];
  const lines = text.split('\n');
  const usedAnchors = new Set<string>();
  let anchor = PREAMBLE_ANCHOR;
  let ordinal = 0;
  let index = 0;
  while (index < lines.length) {
    const opening = (lines[index] ?? '').trim();
    // A fence line inside another fenced block is content, not an opening. Tracking the
    // enclosing marker is what keeps a `text` block that documents the convention — or
    // shows a sample fence — from being executed as an example.
    const fence = FENCE.exec(opening);
    if (fence === null) {
      // A heading names the section an example belongs to; the ordinal restarts there, so
      // the pair is the block's identity and prose above it cannot renumber it.
      const heading = HEADING.exec(opening);
      if (heading !== null) {
        anchor = uniqueHeadingAnchor(headingSlug(heading[2] ?? ''), usedAnchors);
        ordinal = 0;
      }
      index += 1;
      continue;
    }
    const marker = fence[1] ?? '```';
    // CommonMark's rule for a backtick fence: its info string cannot contain a backtick. A
    // line that reads like an opening fence but carries one is an inline code span that
    // happens to start the line, and treating it as a fence would swallow the rest of the
    // page — every example after it would be skipped in silence.
    if (marker.startsWith('`') && opening.slice(marker.length).includes('`')) {
      index += 1;
      continue;
    }
    const info = (fence[2] ?? '').toLowerCase();
    const kind =
      opening === AXIOM_FENCE
        ? 'example'
        : opening === SCHEMA_FENCE
          ? 'schema'
          : info === 'json' || info === 'yaml' || info === 'yml'
            ? 'document'
            : undefined;
    if (kind === undefined) {
      // A block that means to be a documentation example in another spelling — a tilde
      // fence, a capitalized tag, a trailing attribute or an info string that merely begins
      // with the language name — would otherwise be skipped in silence, so a page could
      // carry an example the pipeline never ran.
      if (info.startsWith('axiom')) {
        throw new Error(
          `${file}:${String(index + 1)}: a documentation block opens with exactly ${AXIOM_FENCE} or ${SCHEMA_FENCE}; \`${opening}\` is not that fence`,
        );
      }
      index = skipFence(lines, index, marker);
      continue;
    }
    const line = index + 1;
    const content: string[] = [];
    let closed = false;
    for (index += 1; index < lines.length; index += 1) {
      const current = lines[index] ?? '';
      if (current.trim() === marker) {
        closed = true;
        break;
      }
      content.push(current);
    }
    if (!closed) throw new Error(`${file}:${line}: a fenced ${kind} block is never closed`);
    // A plain document is not a corpus member, so it takes no id and no ordinal: adding one to a
    // page must not renumber the examples and vectors the committed corpus keys by anchor.
    if (kind === 'document') {
      const format = info === 'json' ? 'json' : 'yaml';
      blocks.push({ file, line, kind, format, anchor, content });
    } else {
      ordinal += 1;
      blocks.push({ file, line, kind, anchor: `${anchor}/${String(ordinal)}`, content });
    }
    index += 1;
  }
  return blocks;
}

/** Every fenced ```` ```axiom ```` block in one documentation page. */
export function extractExamples(file: string, text: string): readonly ExampleBlock[] {
  const blocks: ExampleBlock[] = [];
  for (const block of scanBlocks(file, text)) {
    if (block.kind !== 'example') continue;
    // A blank line inside a block is ignored, as the convention promises.
    const directives = block.content.filter((line) => line.trim() !== '');
    const [expr, expected] = directives;
    if (
      directives.length !== 2 ||
      expr === undefined ||
      expected === undefined ||
      !expr.startsWith('expr: ') ||
      !expected.startsWith('expect: ')
    ) {
      throw new Error(
        `${file}:${String(block.line)}: an axiom block holds exactly one \`expr: \` line then one \`expect: \` line (docs/expr/README.md)`,
      );
    }
    blocks.push({
      file,
      line: block.line,
      anchor: block.anchor,
      expr: expr.slice('expr: '.length).trim(),
      expected: expected.slice('expect: '.length).trim(),
    });
  }
  return blocks;
}

/** One fenced ```` ```axiom-schema ```` block, as the payload it must parse as. */
export interface SchemaBlock {
  /** Repository-relative path with `/` separators. */
  readonly file: string;
  /** 1-based line of the opening fence. */
  readonly line: number;
  /** The block's stable anchor, as `ExampleBlock.anchor` describes it. */
  readonly anchor: string;
  /** The block's whole content, which is the vector's restricted-JSON text. */
  readonly payload: string;
}

/** Every fenced ```` ```axiom-schema ```` block in one documentation page. */
export function extractSchemaBlocks(file: string, text: string): readonly SchemaBlock[] {
  const blocks: SchemaBlock[] = [];
  for (const scanned of scanBlocks(file, text)) {
    if (scanned.kind !== 'schema') continue;
    blocks.push({
      file: scanned.file,
      line: scanned.line,
      anchor: scanned.anchor,
      payload: scanned.content.join('\n'),
    });
  }
  return blocks;
}

/** The index just past the fence opened at `start`, closing on the same marker. */
function skipFence(lines: readonly string[], start: number, marker: string): number {
  for (let index = start + 1; index < lines.length; index += 1) {
    if ((lines[index] ?? '').trim() === marker) return index + 1;
  }
  // An unclosed non-axiom fence is Markdown's problem, not the extractor's; stop at the end
  // rather than treating every later line as content.
  return lines.length;
}

/** Appends `clauses` in first-seen order, so the citation list is deterministic. */
function addClauses(clauses: string[], extra: readonly string[]): void {
  for (const clause of extra) if (!clauses.includes(clause)) clauses.push(clause);
}

/**
 * The normative clauses an example relies on, derived from the operators it writes. A
 * block that is one of a documented built-in's own examples is attributed by that example
 * instead; the derivation here covers the hand-written blocks, whose two-directive form
 * leaves no place for a per-example attribution.
 */
function clausesOf(node: ExampleNode, attribution: ClauseAttribution): readonly string[] {
  const clauses: string[] = [];
  const visit = (current: ExampleNode): void => {
    switch (current.kind) {
      case 'sentinel':
        addClauses(clauses, attribution.sentinels);
        return;
      case 'literal':
        return;
      case 'list':
        for (const item of current.items) visit(item);
        return;
      case 'call':
        addClauses(clauses, attribution.builtins[current.op]?.clauses ?? []);
        for (const arg of current.args) visit(arg);
        return;
      default:
        addClauses(clauses, attribution.connectives[current.kind] ?? []);
        for (const arg of current.args) visit(arg);
    }
  };
  visit(node);
  return clauses;
}

async function documentationPages(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries.toSorted((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  )) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await documentationPages(full)));
    // `docs/llms.txt` is a documentation page the same gates own, so a text page is scanned
    // exactly as a Markdown one is.
    else if (entry.name.endsWith('.md') || entry.name.endsWith('.txt')) files.push(full);
  }
  return files;
}

/** The clause ids `spec/semantics/expr-v1.md` defines at the start of a line. */
export async function readDefinedClauses(root: string): Promise<ReadonlySet<string>> {
  return definedClausesIn(await readFile(path.join(root, EXPR_SPEC_PATH), 'utf8'));
}

/**
 * The normative clause identifiers one specification document defines. A definition is a line
 * that begins with the bracket tag; an unanchored match would let a prose mention (" was
 * withdrawn") turn a fabricated citation into a defined clause.
 */
export function definedClausesIn(text: string): ReadonlySet<string> {
  return new Set(
    [...text.matchAll(/^\[([A-Z]+-\d+\.\d+\.\d+)\]/gm)].map((match) => match[1] ?? ''),
  );
}

/**
 * Extracts and compiles every documentation example under `root`. An omitted attribution
 * is read from the root, so the Hermes corpus builder embeds the same clauses the docs
 * gates check.
 */
export async function buildCorpus(
  root: string,
  attribution?: ClauseAttribution,
): Promise<DocExampleCorpus> {
  const resolved = attribution ?? (await loadClauseAttribution(root));
  const vectors: CorpusVector[] = [];
  for (const absolute of await documentationPages(path.join(root, 'docs'))) {
    const file = path.relative(root, absolute).split(path.sep).join('/');
    for (const block of extractExamples(file, await readFile(absolute, 'utf8'))) {
      const ast = reading(block, 'expr', () => parseExampleExpression(block.expr));
      const expected = reading(block, 'expect', () => parseExpectation(block.expected));
      vectors.push({
        id: blockId(block),
        expr: block.expr,
        ast,
        expected,
        clauses: demonstratedClauses(resolved, block.expr) ?? clausesOf(ast, resolved),
      });
    }
  }
  return {
    corpusId: 'docs.expr-examples',
    description:
      'Every fenced axiom example in docs/**, compiled to an expression tree so a target executes it without a parser.',
    vectors,
  };
}

function reading<T>(
  block: { readonly file: string; readonly line: number },
  directive: string,
  read: () => T,
): T {
  try {
    return read();
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`${block.file}:${String(block.line)}: ${directive} is not valid: ${detail}`, {
      cause,
    });
  }
}

/**
 * Extracts every schema vector under `root`: the blocks that state a whole document, which
 * `tools/schema-examples.ts` compiles and evaluates. Parsing happens here so a malformed
 * block fails extraction, at the location that names it.
 */
export async function buildSchemaVectors(root: string): Promise<readonly SchemaVector[]> {
  const vectors: SchemaVector[] = [];
  for (const absolute of await documentationPages(path.join(root, 'docs'))) {
    const file = path.relative(root, absolute).split(path.sep).join('/');
    for (const block of extractSchemaBlocks(file, await readFile(absolute, 'utf8'))) {
      const source = reading(block, 'the schema vector', () => parseSchemaVector(block.payload));
      vectors.push({ id: blockId(block), source });
    }
  }
  return vectors;
}

/** The documentation-example corpus as the committed file states it. */
export interface DocExamplesFile extends DocExampleCorpus {
  /** The blocks that state a whole document, executed by the same gate. */
  readonly schemaVectors: readonly SchemaVector[];
}

/** The corpus file's exact bytes. */
export function renderCorpus(
  corpus: DocExampleCorpus,
  schemaVectors: readonly SchemaVector[],
): string {
  const file: DocExamplesFile = { ...corpus, schemaVectors };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Every documentation example under `root`, in the shape the corpus file commits. */
export async function buildDocExamples(
  root: string,
  attribution?: ClauseAttribution,
): Promise<DocExamplesFile> {
  return {
    ...(await buildCorpus(root, attribution)),
    schemaVectors: await buildSchemaVectors(root),
  };
}

/** Writes the corpus, creating its directory. */
async function writeCorpus(root: string, attribution: ClauseAttribution): Promise<DocExamplesFile> {
  const examples = await buildDocExamples(root, attribution);
  const target = path.join(root, CORPUS_PATH);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, renderCorpus(examples, examples.schemaVectors), 'utf8');
  return examples;
}

/**
 * Every clause the walking skeleton implements, per implementer: each registered built-in's
 * clauses and each connective the example notation executes. The corpus gates and the golden
 * corpus claim join through this map rather than restating the attribution.
 */
export function implementedClauses(
  attribution: ClauseAttribution,
): ReadonlyMap<string, readonly string[]> {
  const implementations = new Map<string, readonly string[]>();
  for (const [name, entry] of Object.entries(attribution.builtins)) {
    implementations.set(name, entry.clauses);
  }
  for (const [name, clauses] of Object.entries(attribution.connectives)) {
    implementations.set(name, clauses);
  }
  return implementations;
}

/**
 * Every clause the corpus is required to witness: the documentation gate's implemented set
 * plus the clause the two frozen sentinels rely on.
 */
export function requiredClauses(
  implemented: ReadonlyMap<string, readonly string[]>,
  sentinels: readonly string[],
): ReadonlySet<string> {
  const clauses = new Set<string>();
  for (const implementedClausesFor of implemented.values()) {
    for (const clause of implementedClausesFor) clauses.add(clause);
  }
  for (const clause of sentinels) clauses.add(clause);
  return clauses;
}

/**
 * clause coverage: every vector cites a clause, every cited clause is
 * defined, and every clause the walking skeleton implements - in a registered built-in or
 * in a connective the example evaluator dispatches - is cited by some vector. Whether an
 * implemented clause is demonstrated by one of the built-in's own examples is the
 * documentation gate's question (`tools/gen-expr-docs.ts`), not the corpus's.
 */
export function coverageProblems(
  corpus: DocExampleCorpus,
  definedClauses: ReadonlySet<string>,
  attribution: ClauseAttribution,
): readonly string[] {
  const problems: string[] = [];
  const cited = new Set<string>();
  for (const vector of corpus.vectors) {
    if (vector.clauses.length === 0) {
      problems.push(`${vector.id}: cites no normative clause`);
    }
    for (const clause of vector.clauses) {
      cited.add(clause);
      if (!definedClauses.has(clause)) {
        problems.push(`${vector.id}: cites ${clause}, which ${EXPR_SPEC_PATH} does not define`);
      }
    }
  }
  for (const [implementer, clauses] of implementedClauses(attribution)) {
    for (const clause of clauses) {
      if (!cited.has(clause)) {
        problems.push(`${implementer}: implements ${clause}, which no corpus vector cites`);
      }
    }
  }
  return problems;
}

/** The page that states the executable-example notation and the names it may call. */
export const EXAMPLES_README_PATH = 'docs/expr/README.md';

/** The heading whose table the vocabulary gate reads. */
const VOCABULARY_HEADING = '### Executable example vocabulary';

/** The forms the two-line notation reads without a built-in behind them. */
const NOTATION_FORMS: ReadonlySet<string> = new Set(['??', 'and', 'or', 'not', 'if']);

/**
 * Every name the README's vocabulary table advertises that `parseExampleExpression` cannot read.
 *
 * The table is prose an author trusts, and the parser is the only statement of what an example may
 * write. Before this gate the table advertised `sum(xs)` and money `a + b`, and the extractor
 * rejected both: a documentation example written from the table failed extraction, and nothing
 * compared the two. Each cell is split on `/` into the names it lists, and each name must be a
 * call or identifier in `IMPLEMENTED_OPERATORS`, or one of the notation forms.
 */
export function exampleVocabularyProblems(readme: string): readonly string[] {
  const lines = readme.split('\n');
  const start = lines.findIndex((line) => line.trim() === VOCABULARY_HEADING);
  if (start === -1) {
    return [`${EXAMPLES_README_PATH}: has no "${VOCABULARY_HEADING}" section to check`];
  }
  const problems: string[] = [];
  const vocabulary = new Set<string>(IMPLEMENTED_OPERATORS);
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (/^#{1,3} /.test(line)) break;
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').map((cell) => cell.trim());
    const nameCell = cells[1] ?? '';
    // The header, the alignment row and a stray pipe are table structure, not vocabulary.
    if (nameCell === '' || nameCell === 'Name' || /^[-: ]+$/.test(nameCell)) continue;
    // Only a code span states a form; the prose around it ("on money") does not.
    for (const span of nameCell.matchAll(/`([^`]*)`/g)) {
      const form = (span[1] ?? '').trim();
      if (form === '' || NOTATION_FORMS.has(form)) continue;
      const call = /^([A-Za-z_][A-Za-z0-9_]*)\(/.exec(form);
      const name = call?.[1] ?? (/^[A-Za-z_][A-Za-z0-9_]*$/.test(form) ? form : undefined);
      if (name === undefined) {
        problems.push(
          `${EXAMPLES_README_PATH}: the executable-example vocabulary advertises \`${form}\`, which the two-line parser cannot read; show it in an \`axiom-schema\` block instead`,
        );
        continue;
      }
      if (NOTATION_FORMS.has(name) || vocabulary.has(name)) continue;
      problems.push(
        `${EXAMPLES_README_PATH}: the executable-example vocabulary advertises \`${name}\`, which the two-line parser rejects (it is outside the walking-skeleton vocabulary)`,
      );
    }
  }
  return problems;
}

/**
 * An authored schema document, as a page states it: every rule's `expr` is source text.
 *
 * A compiled artifact states `expr` as a node object, and a page showing one is quoting a build
 * result rather than teaching an author; its cases are the artifact's, not the page's claim.
 */
function isAuthoredDocumentWithCases(value: unknown): value is Readonly<Record<string, unknown>> {
  if (!isRecord(value)) return false;
  const rules = value['rules'];
  if (!Array.isArray(rules)) return false;
  return rules.some((rule) => {
    if (!isRecord(rule)) return false;
    const cases = rule['testCases'];
    return typeof rule['expr'] === 'string' && Array.isArray(cases) && cases.length > 0;
  });
}

/** The authored document a JSON fence states, when that document carries embedded cases. */
function embeddedDocument(payload: string): Readonly<Record<string, unknown>> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    // A `json` fence is not required to be JSON — a page may show a fragment or a schema sketch —
    // so it is read only when it parses as a document a reader could hand to the compiler.
    return undefined;
  }
  const wrapped = isRecord(parsed) ? parsed['schema'] : undefined;
  if (isAuthoredDocumentWithCases(wrapped)) return wrapped;
  return isAuthoredDocumentWithCases(parsed) ? parsed : undefined;
}

/**
 * Every embedded test case one documentation page states holds when its document is executed.
 *
 * A page that shows `testCases` is teaching an author that those cases hold; a stale expectation
 * teaches a rule nobody can satisfy. The comparator is `runEmbeddedVectors`, the one
 * `verifyPublishReadiness` uses, so the page's evidence and the publish gate cannot disagree.
 */
export function documentedCaseProblems(file: string, text: string): readonly string[] {
  const problems: string[] = [];
  for (const block of scanBlocks(file, text)) {
    if (block.kind === 'example') continue;
    const payload = block.content.join('\n');
    let compiled: ReturnType<typeof compile>;
    if (block.kind === 'document' && block.format === 'yaml') {
      // A YAML fence may hold a fragment or a sketch, so only one that states cases is evidence.
      // The compiler's own front door parses the document; no second YAML reader lives here.
      if (!/^\s*testCases\s*:/m.test(payload)) continue;
      compiled = compileYaml(payload);
    } else {
      const document = embeddedDocument(payload);
      if (document === undefined) continue;
      compiled = compile(JSON.stringify(document));
    }
    const where = `${file}:${String(block.line)}`;
    if (!compiled.ok) {
      for (const diagnostic of compiled.diagnostics) {
        problems.push(
          `${where}: the document does not compile: ${diagnostic.path}: ${diagnostic.code} ${diagnostic.detail}`,
        );
      }
      continue;
    }
    for (const vector of runEmbeddedVectors(compiled.schema, {})) {
      if (vector.verdict.ok) continue;
      const caseId = vector.caseId ?? `<case ${String(vector.position)}>`;
      problems.push(
        `${where}: rule \`${vector.ruleId}\` case \`${caseId}\`: ${vector.verdict.detail}`,
      );
    }
  }
  return problems;
}

/** Every page under `docs/`, held to the cases it states. */
export async function embeddedCaseProblems(root: string): Promise<readonly string[]> {
  const problems: string[] = [];
  for (const absolute of await documentationPages(path.join(root, 'docs'))) {
    const file = path.relative(root, absolute).split(path.sep).join('/');
    problems.push(...documentedCaseProblems(file, await readFile(absolute, 'utf8')));
  }
  return problems;
}

/** Every gate the corpus owns: attribution drift, the advertised vocabulary, execution and coverage. */
export async function checkCorpus(root: string): Promise<readonly string[]> {
  const read = await readClauseAttribution(root);
  const problems: string[] = [...read.problems];
  const readme = await readFile(path.join(root, EXAMPLES_README_PATH), 'utf8').catch(
    () => undefined,
  );
  if (readme !== undefined) problems.push(...exampleVocabularyProblems(readme));
  if (read.problems.length === 0) {
    problems.push(...attributionProblems(WALKING_SKELETON_BUILTINS, read.attribution));
  }
  const corpus = await buildCorpus(root, read.attribution);
  const schemaVectors = await buildSchemaVectors(root);
  const committed = await readFile(path.join(root, CORPUS_PATH), 'utf8').catch(() => undefined);
  if (committed === undefined) {
    problems.push(`${CORPUS_PATH}: missing; run \`pnpm docs:gen\``);
  } else if (committed !== renderCorpus(corpus, schemaVectors)) {
    problems.push(`${CORPUS_PATH}: differs from the examples in docs/; run \`pnpm docs:gen\``);
  }
  for (const failure of executeCorpus(corpus)) {
    problems.push(`${failure.id}: ${failure.detail}`);
  }
  problems.push(...executeSchemaVectors(schemaVectors));
  problems.push(...(await embeddedCaseProblems(root)));
  problems.push(...coverageProblems(corpus, await readDefinedClauses(root), read.attribution));
  return problems;
}

const moduleUrl = import.meta.url;
const repoRoot = repoRootFrom(moduleUrl);

if (isEntryPoint(moduleUrl)) {
  await runTool({
    name: 'extract-doc-examples',
    root: repoRoot,
    write: async (): Promise<ToolResult> => {
      const read = await readClauseAttribution(repoRoot);
      if (read.problems.length > 0) {
        return { message: `${CORPUS_PATH}: not written`, problems: read.problems };
      }
      const corpus = await writeCorpus(repoRoot, read.attribution);
      return {
        message: `${CORPUS_PATH}: wrote ${String(corpus.vectors.length)} executable vectors and ${String(corpus.schemaVectors.length)} schema vectors`,
      };
    },
    check: async (): Promise<ToolResult> => ({
      message: `${CORPUS_PATH}: every documentation example, schema vector and embedded case executes as documented`,
      problems: await checkCorpus(repoRoot),
    }),
  });
}
