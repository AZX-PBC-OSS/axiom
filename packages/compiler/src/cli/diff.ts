/** `axiom-cli diff`: compare two versions of one schema or one dataset table. */
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  artifactBehaviour,
  canonicalizeRestricted,
  compareCodePoints,
  isRecord,
} from '@azx-pbc/axiom-runtime';
import { compileDataset, diffDatasets } from '../datasets/index.js';
import { MAX_DATASET_INPUT_BYTES } from '../datasets/limits.js';
import { compileDocument } from '../compile-yaml.js';
import type { CompileOptions, CompileSuccess } from '../compile.js';
import { documentFormatOf } from '../ingest/document.js';
import { ingestDocument } from '../ingest/yaml-document.js';
import type { DocumentFormat } from '../ingest/document.js';
import { classifyArtifactDiff } from '../publish/classify.js';
import type { ArtifactDiff } from '../publish/classify.js';
import { revisionRequirements } from '../publish/migrations.js';
import type { RevisionMigration } from '../publish/migrations.js';
import {
  COMMAND_PARSE,
  DATASET_OPTIONS,
  HELP_OPTION,
  MAX_DIAGNOSTICS_OPTION,
  handleUniversalOptions,
  parsedOrUsage,
  readDiagnosticCap,
  refuseUsage,
} from './args.js';
import type { DiagnosticCap } from './args.js';
import { counted } from './count.js';
import { loadDatasets } from './dataset.js';
import { displayPath, readText } from './read.js';
import {
  reportCompileWarnings,
  reportDatasetDiagnostics,
  reportSchemaDiagnostics,
} from './render.js';
import { printErrorLine, printLine } from './terminal.js';
import { USAGE, EXIT_FAILED, EXIT_OK, EXIT_USAGE } from './usage.js';

/**
 * Names in the canonical code-point order (`CANON-1.1.8`), so two runs over the same pair print
 * the same report and an astral identifier sorts where the runtime puts it.
 */
function sorted(names: Iterable<string>): readonly string[] {
  return [...names].sort(compareCodePoints);
}

/** What changed about one schema's behaviour and declarations between two versions. */
interface SchemaDiff extends ArtifactDiff {
  readonly schemaId: string;
  readonly fromVersion: number;
  readonly toVersion: number;
  /** Whether normalising the edition makes the two behaviour identities equal. */
  readonly versionOnly: boolean;
  /**
   * The rules whose declared vectors cover every branch their expression admits, so deleting a
   * whole suite is visible as declared evidence shrinking rather than only as a version bump.
   */
  readonly declaredBefore: number;
  readonly declaredAfter: number;
  readonly ruleCountBefore: number;
  readonly ruleCountAfter: number;
  /** The rules that had vectors before and have none after, in id order. */
  readonly rulesLosingVectors: readonly string[];
  /**
   * What this revision asks of the values recorded under the one it compares against. An author
   * reading the summary sees the migration a publish would need, not only the declarations that
   * moved.
   */
  readonly migrations: readonly RevisionMigration[];
  /**
   * The declarations that changed which array scope holds their value, which `EVOL-2.1.6` cannot
   * pair row for row: publishing would need the recorded value re-established by hand.
   */
  readonly rowsUnpaired: readonly string[];
  /** Whether the two named documents are the same document; see `isSameDocument`. */
  readonly identical: boolean;
}

/** The declared rules that carry no vector at all, so the proof suite can be compared. */
function rulesWithoutVectors(success: CompileSuccess): ReadonlySet<string> {
  return new Set(
    (success.schema.rules ?? [])
      .filter((rule) => (rule.testCases ?? []).length === 0)
      .map((rule) => rule.ruleId),
  );
}

/**
 * The rules whose declared evidence leaves no gap.
 *
 * Declared, never executed: a diff is about two documents, so the count says which rules' own
 * vectors state every branch publishing asks of them, and nothing about whether a case holds.
 */
function declaredCoverage(success: CompileSuccess): number {
  const unproven = new Set(
    success.declaredEvidence.gaps.flatMap((gap) => (gap.ruleId === undefined ? [] : [gap.ruleId])),
  );
  return (success.schema.rules ?? []).filter((rule) => !unproven.has(rule.ruleId)).length;
}

function diffSchemas(
  before: CompileSuccess,
  after: CompileSuccess,
  identical: boolean,
): SchemaDiff {
  const beforeVectors = rulesWithoutVectors(before);
  const afterVectors = rulesWithoutVectors(after);
  const classification = classifyArtifactDiff(before.schema, after.schema);
  const versionOnly =
    classification.behaviorChanged &&
    !classification.ruleChanged &&
    before.schema.schemaVersion !== after.schema.schemaVersion &&
    artifactBehaviour({
      ...before.schema,
      schemaVersion: after.schema.schemaVersion,
    }).behaviorHash === artifactBehaviour(after.schema).behaviorHash;
  const requirements = revisionRequirements(before.schema, after.schema);
  return {
    ...classification,
    schemaId: before.schema.schemaId,
    fromVersion: before.schema.schemaVersion,
    toVersion: after.schema.schemaVersion,
    versionOnly,
    declaredBefore: declaredCoverage(before),
    declaredAfter: declaredCoverage(after),
    ruleCountBefore: (before.schema.rules ?? []).length,
    ruleCountAfter: (after.schema.rules ?? []).length,
    rulesLosingVectors: sorted([...afterVectors].filter((id) => !beforeVectors.has(id))),
    migrations: requirements.migrations,
    rowsUnpaired: requirements.rowsUnpaired,
    // A summary claims equivalence by omission, so the claim rests on the documents the
    // caller named rather than on the artifact: authored expression text is compiled to an
    // AST, so two documents that spell one expression differently reach one artifact and
    // comparing it would call them unchanged.
    identical,
  };
}

/** One `label: a, b` line, written only when the category is not empty. */
function printList(label: string, names: readonly string[]): void {
  if (names.length === 0) return;
  printLine(`${label}: ${names.join(', ')}`);
}

function printSchemaDiff(diff: SchemaDiff): void {
  printLine(
    `schema ${diff.schemaId}: version ${String(diff.fromVersion)} -> ${String(diff.toVersion)}`,
  );
  // `schemaVersion` is part of the behaviour identity, so two published versions always differ
  // here. The classification says whether that difference is a rule change or the version alone,
  // so the line cannot read "changed" beside "no rule or field changes".
  const behaviour = !diff.behaviorChanged
    ? 'unchanged'
    : diff.ruleChanged
      ? 'changed (rules)'
      : diff.versionOnly
        ? 'changed (version only)'
        : 'changed';
  printLine(`behaviour hash: ${behaviour}`);
  // Declared evidence is not behaviour: deleting every vector leaves the hashes alone but leaves
  // branches of the rule list unstated. A summary that omitted it would call the deletion no
  // change. It is labelled as declared, never as a publish verdict: only an executed run decides
  // readiness.
  const declaredChanged =
    diff.declaredBefore !== diff.declaredAfter ||
    diff.ruleCountBefore !== diff.ruleCountAfter ||
    diff.rulesLosingVectors.length > 0;
  if (declaredChanged) {
    printLine(
      `declared evidence: ${String(diff.declaredBefore)} of ${counted(diff.ruleCountBefore, 'rule')} -> ${String(diff.declaredAfter)} of ${counted(diff.ruleCountAfter, 'rule')}`,
    );
  }
  printList('declared vectors lost', diff.rulesLosingVectors);
  const sections: readonly (readonly [string, readonly string[]])[] = [
    ['added rules', diff.addedRules],
    ['removed rules', diff.removedRules],
    ['changed rules', diff.changedRules],
    ['added fields', diff.addedFields],
    ['removed fields', diff.removedFields],
    ['changed fields', diff.changedFields],
  ];
  for (const [label, names] of sections) printList(label, names);
  // A migration is not a field or a rule: the revision can keep every declaration and still need
  // a value carried, a code mapped or a measurement re-stated. It is printed as its own section so
  // a summary that named only declarations would not look complete.
  for (const migration of diff.migrations) printList(migration.kind, migration.subjects);
  printList('unpairable rows', diff.rowsUnpaired);
  if (diff.identical) {
    printLine('no changes');
  } else if (
    sections.every(([, names]) => names.length === 0) &&
    diff.migrations.length === 0 &&
    diff.rowsUnpaired.length === 0
  ) {
    printLine('no rule or field changes');
  }
}

/** Which of the two documents a `diff` was handed, so the wrong pair is refused by name. */
type DocumentKind = 'schema' | 'dataset';

function documentKind(value: Record<string, unknown>): DocumentKind | undefined {
  if (typeof value['tableId'] === 'string') return 'dataset';
  if (typeof value['schemaId'] === 'string') return 'schema';
  return undefined;
}

type DocumentRead =
  | {
      readonly ok: true;
      readonly text: string;
      readonly document: unknown;
      readonly kind: DocumentKind;
      readonly format: DocumentFormat;
    }
  | { readonly ok: false; readonly exitCode: number };

/**
 * Whether two named documents are the same document, in canonical text.
 *
 * A summary claims equivalence by omission, so the claim rests on the documents the caller
 * named rather than on the declarations a summary happens to name: authored expression text is
 * compiled to an AST, so two documents that spell one expression differently reach one artifact,
 * and comparing artifacts would call them unchanged. Comparing the documents keeps the negative
 * claim true without requiring the list of named declarations to be exhaustive.
 */
function isSameDocument(before: unknown, after: unknown): boolean {
  return canonicalizeRestricted(before) === canonicalizeRestricted(after);
}

const DATASET_NAME_PATTERN = /(?:^|\.)dataset\.(?:json|ya?ml)$/u;

/** Whether a path follows the dataset naming convention (`dataset.*` or `*.dataset.*`). */
function isDatasetNamed(target: string): boolean {
  return DATASET_NAME_PATTERN.test(path.basename(target).toLowerCase());
}

async function readClassified(target: string, cap: DiagnosticCap): Promise<DocumentRead> {
  // Enforce the dataset input ceiling at stat or stream crossing for dataset-named paths while
  // keeping schema documents unbounded.
  const read = isDatasetNamed(target)
    ? await readText(target, {
        maxBytes: MAX_DATASET_INPUT_BYTES,
        boundsCode: 'DATASET_BOUNDS',
      })
    : await readText(target);
  if (!read.ok) return { ok: false, exitCode: read.exitCode };
  // A diff compares two documents the author wrote, so each is read by the front door its
  // extension names; the value is what the comparison classifies, and the format decides how
  // the same text is compiled further down.
  const format = documentFormatOf(target);
  const ingested = ingestDocument(read.text, format);
  if (!ingested.ok) {
    reportSchemaDiagnostics(displayPath(target), read.text, ingested.diagnostics, cap, { format });
    return { ok: false, exitCode: EXIT_FAILED };
  }
  const parsed = ingested.value;
  const kind = isRecord(parsed) ? documentKind(parsed) : undefined;
  if (kind === undefined) {
    printErrorLine(
      `${displayPath(target)}: neither a schema (schemaId) nor a dataset (tableId) document`,
    );
    return { ok: false, exitCode: EXIT_FAILED };
  }
  return { ok: true, text: read.text, document: parsed, kind, format };
}

const DIFF_OPTIONS = {
  ...DATASET_OPTIONS,
  ...MAX_DIAGNOSTICS_OPTION,
  ...HELP_OPTION,
} as const;

export async function runDiff(args: readonly string[]): Promise<number> {
  const parsed = parsedOrUsage(
    () => parseArgs({ args, options: DIFF_OPTIONS, ...COMMAND_PARSE }),
    USAGE.diff,
    DIFF_OPTIONS,
  );
  if (parsed === undefined) return EXIT_USAGE;
  const handled = handleUniversalOptions(parsed, DIFF_OPTIONS, USAGE.diff);
  if (handled !== undefined) return handled;
  const [beforePath, afterPath, ...rest] = parsed.positionals;
  if (beforePath === undefined || afterPath === undefined || rest.length > 0) {
    return refuseUsage(
      USAGE.diff,
      `two document arguments are accepted, but ${String(parsed.positionals.length)} were given`,
    );
  }
  const cap = readDiagnosticCap(parsed.values['max-diagnostics'], USAGE.diff);
  if (cap === undefined) return EXIT_USAGE;
  const before = await readClassified(beforePath, cap);
  if (!before.ok) return before.exitCode;
  const after = await readClassified(afterPath, cap);
  if (!after.ok) return after.exitCode;
  if (before.kind !== after.kind) {
    printErrorLine(
      `axiom-cli: ${displayPath(beforePath)} is a ${before.kind} and ${displayPath(afterPath)} is a ${after.kind}; a diff compares two versions of one kind of document`,
    );
    return EXIT_FAILED;
  }
  const identical = isSameDocument(before.document, after.document);

  if (before.kind === 'dataset') {
    // The dataset options supply the tables a *schema* names, so a pair of table documents has
    // nothing for them to do. Reading the files and reporting nothing from them would let the
    // summary look like it accounted for a catalog it never opened.
    const namesDatasets = (parsed.values.dataset ?? []).length > 0;
    const namesDeclarations = (parsed.values.declaration ?? []).length > 0;
    if (namesDatasets || namesDeclarations) {
      return refuseUsage(
        USAGE.diff,
        `--dataset and --declaration supply the tables a schema names, but ${displayPath(beforePath)} and ${displayPath(afterPath)} are dataset documents`,
      );
    }
    // A dataset document is a document like any other: a YAML spelling is read by the YAML
    // front door and handed to the dataset compiler as the JSON it denotes, so the table
    // contract is checked in one place.
    const previousText =
      before.format === 'json' ? before.text : canonicalizeRestricted(before.document);
    const nextText = after.format === 'json' ? after.text : canonicalizeRestricted(after.document);
    const previous = compileDataset({ format: 'json', text: previousText });
    if (!previous.ok) {
      reportDatasetDiagnostics(displayPath(beforePath), previous.diagnostics);
      return EXIT_FAILED;
    }
    const next = compileDataset({ format: 'json', text: nextText });
    if (!next.ok) {
      reportDatasetDiagnostics(displayPath(afterPath), next.diagnostics);
      return EXIT_FAILED;
    }
    const comparison = diffDatasets(previous.dataset.document, next.dataset.document);
    if (comparison.kind === 'refused') {
      reportDatasetDiagnostics(displayPath(afterPath), comparison.diagnostics);
      return EXIT_FAILED;
    }
    const diff = comparison.diff;
    printLine(
      `dataset ${diff.tableId}: version ${String(diff.fromVersion)} -> ${String(diff.toVersion)}`,
    );
    const sections: readonly (readonly [string, readonly string[]])[] = [
      ['added columns', diff.addedColumns],
      ['removed columns', diff.removedColumns],
      ['changed columns', diff.changedColumns],
      ['added rows', diff.addedRows],
      ['removed rows', diff.removedRows],
      ['changed rows', diff.changedRows],
      ['added values', diff.addedValues],
      ['removed values', diff.removedValues],
    ];
    for (const [label, names] of sections) printList(label, names);
    const flags: readonly (readonly [string, boolean])[] = [
      ['kind', diff.kindChanged],
      ['hit policy', diff.hitPolicyChanged],
      ['collect limit', diff.collectLimitChanged],
      ['effective window', diff.windowChanged],
    ];
    for (const [label, changed] of flags) if (changed) printLine(`${label}: changed`);
    const listed =
      sections.some(([, names]) => names.length > 0) || flags.some(([, changed]) => changed);
    // The members with no line of their own cannot move alone: the closed dataset metaschema
    // requires a `data` table to carry an effective window and forbids one on a `behavior`
    // table, so a binding change always moves the window line.
    if (identical) {
      printLine('no changes');
    } else if (!listed) {
      printLine('no column, row, value, policy or window changes');
    }
    return EXIT_OK;
  }

  const tables = await loadDatasets(
    parsed.values.dataset ?? [],
    parsed.values.declaration ?? [],
    USAGE.diff,
  );
  if (!tables.ok) return tables.exitCode;
  const declarations = tables.datasets.map((dataset) => dataset.declaration);
  const options: CompileOptions = declarations.length === 0 ? {} : { datasets: declarations };
  const previous = compileDocument(before.text, before.format, options);
  if (!previous.ok) {
    reportSchemaDiagnostics(displayPath(beforePath), before.text, previous.diagnostics, cap, {
      format: before.format,
      document: before.document,
    });
    return EXIT_FAILED;
  }
  // A warning belongs to the document that compiled, so it is reported as soon as that compile
  // succeeded: what the comparison decides afterwards — a refusal because the other document is
  // invalid, or because the two schema ids differ — is not a reason to withhold it. `loadSchema`
  // reports at the same point, so `diff` and `check` say the same thing about one document.
  if (previous.warnings.length > 0) reportCompileWarnings(beforePath, previous.warnings);
  const next = compileDocument(after.text, after.format, options);
  if (!next.ok) {
    reportSchemaDiagnostics(displayPath(afterPath), after.text, next.diagnostics, cap, {
      format: after.format,
      document: after.document,
    });
    return EXIT_FAILED;
  }
  if (next.warnings.length > 0) reportCompileWarnings(afterPath, next.warnings);
  if (previous.schema.schemaId !== next.schema.schemaId) {
    printErrorLine(
      `axiom-cli: a diff compares one schema with itself, but ${displayPath(beforePath)} is ${previous.schema.schemaId} and ${displayPath(afterPath)} is ${next.schema.schemaId}`,
    );
    return EXIT_FAILED;
  }
  printSchemaDiff(diffSchemas(previous, next, identical));
  return EXIT_OK;
}
