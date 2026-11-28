import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, compileYaml, runEmbeddedVectors } from '@azx-pbc/axiom-compiler';
import type { EmbeddedVector } from '@azx-pbc/axiom-compiler';

/**
 * Every embedded test case in the repository holds when it is executed.
 *
 * `testCases` are evidence: `verifyPublishReadiness` runs them and a case that does not hold is a
 * gap, so a published document whose own example is wrong is worse than one with no example — it
 * teaches a reader a claim the engine refuses. Nothing executed those examples until this gate,
 * which is how `spec/metaschema/fixtures/schema.rich.json` carried four cases that had never held.
 *
 * The comparator is `runEmbeddedVectors`, the one `verifyPublishReadiness` uses, so this gate and
 * the publish gate cannot disagree about whether a case holds. A case is run at the tier it
 * states; an omitted tier is the evidence default, `server` (`RULES-3.1.1`).
 */

const repoRoot = path.resolve(import.meta.dirname, '..');

/** The roots that carry authored documents with embedded cases, as the publishing contract names them. */
const ROOTS = ['spec/metaschema/fixtures', 'spec/corpus', 'examples/schemas', 'docs'] as const;

/** Directories that never carry an authored document this gate should execute. */
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build', '__pycache__', '.git']);

/**
 * TypeScript's own configuration files, which are JSON with comments rather than JSON.
 *
 * They cannot be a schema document, so a scanner that parsed them would only add a parser for a
 * format the contract does not use. A JSON file that is not one of these and does not parse is
 * left to throw, because a schema file the repository cannot read is a defect this gate reports
 * rather than a file it quietly skips.
 */
function isToolConfig(file: string): boolean {
  return /^(?:tsconfig|jsconfig)(?:\.[^/]+)?\.json$/.test(path.basename(file));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether a value is an authored schema document carrying at least one embedded case.
 *
 * An authored rule's `expr` is source text; a compiled artifact's is a node object. The check
 * reads that difference so a compiled artifact copied into `spec/` is reported by the gate that
 * owns artifacts, not compiled a second time here as though it were authored.
 */
function isAuthoredDocumentWithCases(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value) || typeof value['schemaId'] !== 'string') return false;
  if (!Array.isArray(value['rules'])) return false;
  return value['rules'].some(
    (rule) =>
      isRecord(rule) &&
      typeof rule['expr'] === 'string' &&
      Array.isArray(rule['testCases']) &&
      rule['testCases'].length > 0,
  );
}

/** Every document-shaped file under `directory`, skipping build output and dependencies. */
function sourceFiles(directory: string): readonly string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
      files.push(...sourceFiles(full));
      continue;
    }
    if (!/\.(?:json|md|txt|yaml|yml)$/.test(entry.name)) continue;
    if (!isToolConfig(full)) files.push(full);
  }
  return files;
}

/** One authored document to execute, and where it was read. */
interface EmbeddedDocument {
  /** The location a failure names, relative to the repository root. */
  readonly where: string;
  /** The document's source text, read by the compiler's JSON or YAML front door. */
  readonly source: string;
  readonly format: 'json' | 'yaml';
  /** The authored tree, when the source was JSON; a YAML document is inspected by the compiler. */
  readonly authored?: Record<string, unknown>;
}

/** One fenced block, with the language tag that says how it is read and the line it opens on. */
interface Fence {
  readonly language: string;
  readonly body: string;
  readonly line: number;
}

/** Every fenced block in one Markdown or text page. */
function fences(text: string): readonly Fence[] {
  const blocks: Fence[] = [];
  let open: { readonly language: string; readonly line: number; body: string[] } | undefined;
  for (const [index, line] of text.split('\n').entries()) {
    if (open === undefined) {
      const match = /^```([A-Za-z0-9_-]*)\s*$/.exec(line);
      if (match !== null) {
        open = { language: match[1] ?? '', line: index + 1, body: [] };
      }
      continue;
    }
    if (line.trim() === '```') {
      blocks.push({ language: open.language, body: open.body.join('\n'), line: open.line });
      open = undefined;
      continue;
    }
    open.body.push(line);
  }
  return blocks;
}

/** The authored documents one JSON value contains, at the location each was found. */
function documentsInJson(
  value: unknown,
  where: string,
  relative: string,
  found: EmbeddedDocument[],
): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      documentsInJson(entry, `${where}[${String(index)}]`, relative, found),
    );
    return;
  }
  if (!isRecord(value)) return;
  if (isAuthoredDocumentWithCases(value)) {
    const at = where === '' ? relative : `${relative} ${where}`;
    found.push({ where: at, source: JSON.stringify(value), format: 'json', authored: value });
  }
  for (const [name, entry] of Object.entries(value)) {
    documentsInJson(entry, where === '' ? name : `${where}.${name}`, relative, found);
  }
}

/** Every authored document with embedded cases in one file. */
function documentsInFile(file: string): readonly EmbeddedDocument[] {
  const relative = path.relative(repoRoot, file).split(path.sep).join('/');
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.json')) {
    const found: EmbeddedDocument[] = [];
    documentsInJson(JSON.parse(text), '', relative, found);
    return found;
  }
  if (file.endsWith('.yaml') || file.endsWith('.yml')) {
    // YAML is read through the compiler's own front door, so an anchored or aliased document is
    // resolved by the reader a host uses. A page that never names a case is not an evidence page.
    return /^\s*testCases\s*:/m.test(text)
      ? [{ where: relative, source: text, format: 'yaml' }]
      : [];
  }
  const found: EmbeddedDocument[] = [];
  for (const block of fences(text)) {
    // `axiom-schema` wraps a document as `schema`; a plain `json` fence may be the document itself.
    if (block.language !== 'json' && block.language !== 'axiom-schema') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(block.body);
    } catch {
      continue;
    }
    const at = `${relative}:${String(block.line)}`;
    const wrapped = isRecord(parsed) ? parsed['schema'] : undefined;
    if (isAuthoredDocumentWithCases(wrapped)) {
      found.push({ where: at, source: JSON.stringify(wrapped), format: 'json', authored: wrapped });
    } else if (isAuthoredDocumentWithCases(parsed)) {
      found.push({ where: at, source: JSON.stringify(parsed), format: 'json', authored: parsed });
    }
  }
  return found;
}

/** Every authored document with embedded cases in the repository. */
function embeddedDocuments(): readonly EmbeddedDocument[] {
  const documents: EmbeddedDocument[] = [];
  for (const root of ROOTS) {
    for (const file of sourceFiles(path.join(repoRoot, root))) {
      documents.push(...documentsInFile(file));
    }
  }
  return documents;
}

/** The `expected` member the case at `position` states, read from the authored tree. */
function expectedFromDocument(
  document: Record<string, unknown>,
  ruleId: string,
  position: number,
): unknown {
  const rules = document['rules'];
  if (!Array.isArray(rules)) return undefined;
  for (const rule of rules) {
    if (!isRecord(rule) || rule['ruleId'] !== ruleId) continue;
    const cases = rule['testCases'];
    if (!Array.isArray(cases)) return undefined;
    const entry = cases[position - 1];
    return isRecord(entry) ? entry['expected'] : undefined;
  }
  return undefined;
}

/** The `expected` member the case at `position` states, read from the compiled rules. */
function expectedFromCompiled(
  rules:
    | readonly { readonly ruleId: string; readonly testCases?: readonly unknown[] }[]
    | undefined,
  ruleId: string,
  position: number,
): unknown {
  const rule = rules?.find((entry) => entry.ruleId === ruleId);
  const entry = rule?.testCases?.[position - 1];
  return isRecord(entry) ? entry['expected'] : undefined;
}

/**
 * The one line a failure states: where, which case, what it asserted and what ran instead.
 *
 * A comparator detail that already spells `expected X, observed Y` is used whole; every other
 * detail (an engine error, a stale table, an unreadable expectation) names the observation, so
 * the assertion is prefixed to it rather than restated inside it.
 */
function statementOf(
  document: EmbeddedDocument,
  vector: EmbeddedVector,
  expected: unknown,
): string {
  const caseId = vector.caseId ?? `<case ${String(vector.position)}>`;
  const at = `${document.where}: rule \`${vector.ruleId}\` case \`${caseId}\``;
  if (vector.verdict.ok) return `${at}: the case held`;
  const detail = vector.verdict.detail;
  if (detail.startsWith('expected ') && detail.includes(', observed ')) return `${at}: ${detail}`;
  return `${at}: expected ${JSON.stringify(expected)}, observed ${detail}`;
}

describe('embedded test cases', () => {
  it('executes every embedded case and finds each one holds', () => {
    const documents = embeddedDocuments();
    // A scanner that finds nothing passes vacuously; the repository has examples in every root.
    expect(documents.length).toBeGreaterThan(0);

    const problems: string[] = [];
    let cases = 0;
    for (const document of documents) {
      const compiled =
        document.format === 'yaml' ? compileYaml(document.source) : compile(document.source);
      if (!compiled.ok) {
        for (const diagnostic of compiled.diagnostics) {
          problems.push(
            `${document.where}: the document does not compile: ${diagnostic.path}: ${diagnostic.code} ${diagnostic.detail}`,
          );
        }
        continue;
      }
      for (const vector of runEmbeddedVectors(compiled.schema, {})) {
        cases += 1;
        if (vector.verdict.ok) continue;
        const expected =
          document.authored === undefined
            ? expectedFromCompiled(compiled.schema.rules, vector.ruleId, vector.position)
            : expectedFromDocument(document.authored, vector.ruleId, vector.position);
        problems.push(statementOf(document, vector, expected));
      }
    }
    expect(cases).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });
});
