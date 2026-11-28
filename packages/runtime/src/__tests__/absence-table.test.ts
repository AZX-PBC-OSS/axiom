import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, EvaluationReport } from '@azx-pbc/axiom-runtime';

/**
 * The five absences an author meets, executed against a real artifact.
 *
 * `docs/authoring/absence.md` publishes this table, and this case is what makes the page a claim
 * rather than a description: it compiles one artifact, evaluates the same five checks over the
 * same five records, and then reads the page's markdown table back and asserts the two are the
 * same table. A cell that changed in the engine fails here naming the case and the check; a cell
 * that drifted on the page fails here naming the row.
 *
 * The distinction the table exists for is the one an author gets wrong: `""` is *present*, an
 * explicit `null` is present-but-empty, a path the record never stated is *absent*, and a value
 * the host withheld is not absence at all — it is `DEFERRED`, which is why all three value tests
 * answer `DEFERRED` rather than `UNKNOWN` on that row.
 */

const CHECKS = [
  { id: 'r_present', column: 'present(x)', expr: 'present(f_note)' },
  { id: 'r_absent', column: 'absent(x)', expr: 'absent(f_note)' },
  { id: 'r_empty', column: 'empty(x)', expr: 'empty(f_note)' },
  { id: 'r_null', column: 'x == null', expr: 'f_note == null' },
  { id: 'r_len', column: 'len(x) == 0', expr: 'len(f_note) == 0' },
] as const;

/** The four states a check can answer, as the report spells them. */
type Outcome = 'PASS' | 'FAIL' | 'UNKNOWN' | 'DEFERRED';

/** The report's status as the table's word: a failed check is the expression's `false`. */
const RENDER: Readonly<Record<Outcome, string>> = {
  PASS: 'true',
  FAIL: 'false',
  UNKNOWN: 'UNKNOWN',
  DEFERRED: 'DEFERRED',
};

interface AbsenceCase {
  /** The row label the page publishes, verbatim. */
  readonly holds: string;
  /** The record the host hands the artifact. */
  readonly input: EvaluationInput;
  /** One outcome per `CHECKS` entry, in column order. */
  readonly expected: readonly [Outcome, Outcome, Outcome, Outcome, Outcome];
}

const NEVER_CAPTURED: EvaluationInput = { values: {} };

const CASES: readonly AbsenceCase[] = [
  {
    holds: 'a value `"hello"`',
    input: { values: { f_note: 'hello' } },
    expected: ['PASS', 'FAIL', 'FAIL', 'FAIL', 'FAIL'],
  },
  {
    holds: 'an empty string `""`',
    input: { values: { f_note: '' } },
    expected: ['PASS', 'FAIL', 'PASS', 'FAIL', 'PASS'],
  },
  {
    holds: 'an explicit `null`',
    input: { values: { f_note: null } },
    expected: ['FAIL', 'FAIL', 'PASS', 'PASS', 'UNKNOWN'],
  },
  {
    holds: 'a reading never captured',
    input: NEVER_CAPTURED,
    expected: ['FAIL', 'PASS', 'PASS', 'UNKNOWN', 'UNKNOWN'],
  },
  {
    holds: 'a value the host withheld',
    input: { values: {}, redacted: [{ fieldId: 'f_note' }] },
    expected: ['FAIL', 'FAIL', 'DEFERRED', 'DEFERRED', 'DEFERRED'],
  },
];

/** One artifact with the five checks as validate rules, so a report states every answer. */
function absenceArtifact(): CompiledSchema {
  const document = {
    schemaId: 's_absence_table',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' }],
    rules: CHECKS.map((check) => ({
      ruleId: check.id,
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: check.expr,
    })),
    messages: { 'm.check': { en: 'The check did not hold.' }, 'field.note': { en: 'Note' } },
  };
  const compiled = compile(JSON.stringify(document));
  if (!compiled.ok) {
    throw new Error(
      `the absence fixture did not compile: ${compiled.diagnostics
        .map((entry) => `${entry.code} at ${entry.path} — ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return compiled.schema;
}

/** Each check's status, in column order. A rule the report omits is a defect, not a `false`. */
function statuses(report: EvaluationReport): readonly Outcome[] {
  return CHECKS.map((check) => {
    const rule = report.rules.find((entry) => entry.ruleId === check.id);
    if (rule === undefined) throw new Error(`the report does not state \`${check.id}\``);
    return rule.status;
  });
}

/** The published table's rows, as the page and this test must both state them. */
function publishedRows(): readonly (readonly string[])[] {
  return CASES.map((entry) => [
    entry.holds.replaceAll('`', ''),
    ...entry.expected.map((status) => RENDER[status]),
  ]);
}

/**
 * The markdown table under the page's first prose heading.
 *
 * The header row names the columns; the separator row is skipped; the five data rows are read
 * until the table ends. Backticks are stripped so a page can keep its inline code and still be
 * compared with the label this test holds.
 */
function pageRows(): readonly (readonly string[])[] {
  const path = join(import.meta.dirname, '..', '..', '..', '..', 'docs', 'authoring', 'absence.md');
  const lines = readFileSync(path, 'utf8').split('\n');
  const start = lines.findIndex((line) => line.includes('the record holds'));
  if (start < 0) throw new Error(`${path} has no absence table`);
  const rows: string[][] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.trimStart().startsWith('|')) break;
    rows.push(
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.replaceAll('`', '').trim()),
    );
  }
  return rows;
}

describe('the absence table is executed, not described', () => {
  const schema = absenceArtifact();

  it.each(CASES)('$holds answers the published row', (entry) => {
    const report = evaluate(schema, entry.input, { tier: 'client' });
    expect(report.diagnostics).toEqual([]);
    expect(statuses(report)).toEqual(entry.expected);
  });

  it('publishes the same table the artifact answers', () => {
    expect(pageRows()).toEqual(publishedRows());
  });
});

/**
 * `empty` asks about content, and content is a property of every domain, not only text.
 *
 * The table above is the five *absences*; these cases hold the member fixed as present and vary
 * the value's domain, because `""` and `[]` have no content while `0` and `false` are values.
 */
const CONTENT_RULES = [
  { ruleId: 'r_text', fieldId: 'f_text', expr: 'empty(f_text)' },
  { ruleId: 'r_count', fieldId: 'f_count', expr: 'empty(f_count)' },
  { ruleId: 'r_flag', fieldId: 'f_flag', expr: 'empty(f_flag)' },
  { ruleId: 'r_rows', fieldId: 'f_rows', expr: 'empty(f_rows)' },
] as const;

const CONTENT_LABELS: Readonly<Record<string, { readonly en: string }>> = {
  'field.text': { en: 'Text' },
  'field.count': { en: 'Count' },
  'field.flag': { en: 'Flag' },
  'field.rows': { en: 'Rows' },
  'field.member': { en: 'Member' },
};

function contentArtifact(): CompiledSchema {
  const document = {
    schemaId: 's_empty_content',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_text', primitive: 'string', control: 'text', labelKey: 'field.text' },
      { fieldId: 'f_count', primitive: 'integer', control: 'integer', labelKey: 'field.count' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox', labelKey: 'field.flag' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        labelKey: 'field.rows',
        rowKey: { mode: 'natural', fieldId: 'f_member' },
        fields: [
          { fieldId: 'f_member', primitive: 'string', control: 'text', labelKey: 'field.member' },
        ],
      },
    ],
    rules: CONTENT_RULES.map((rule) => ({
      ruleId: rule.ruleId,
      kind: 'validate',
      scope: 'field',
      fieldId: rule.fieldId,
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: rule.expr,
    })),
    messages: { 'm.check': { en: 'The check did not hold.' }, ...CONTENT_LABELS },
  };
  const compiled = compile(JSON.stringify(document));
  if (!compiled.ok) {
    throw new Error(
      `the content fixture did not compile: ${compiled.diagnostics
        .map((entry) => `${entry.code} at ${entry.path} — ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return compiled.schema;
}

/** Each content check's status, in `CONTENT_RULES` order. */
function contentStatuses(report: EvaluationReport): readonly Outcome[] {
  return CONTENT_RULES.map((check) => {
    const rule = report.rules.find((entry) => entry.ruleId === check.ruleId);
    if (rule === undefined) throw new Error(`the report does not state \`${check.ruleId}\``);
    return rule.status;
  });
}

const CONTENT_CASES = [
  {
    holds: 'empty text, a zero, a false and an empty list',
    input: { values: { f_text: '', f_count: 0, f_flag: false, f_rows: [] } },
    expected: ['PASS', 'FAIL', 'FAIL', 'PASS'],
  },
  {
    holds: 'content in every field',
    input: { values: { f_text: 'x', f_count: 1, f_flag: true, f_rows: [{ f_member: 'x' }] } },
    expected: ['FAIL', 'FAIL', 'FAIL', 'FAIL'],
  },
  {
    holds: 'an explicit null in every field',
    input: { values: { f_text: null, f_count: null, f_flag: null, f_rows: null } },
    expected: ['PASS', 'PASS', 'PASS', 'PASS'],
  },
  {
    holds: 'a reading never captured',
    input: { values: {} },
    expected: ['PASS', 'PASS', 'PASS', 'PASS'],
  },
  {
    holds: 'values the host withheld',
    input: { values: {}, redacted: CONTENT_RULES.map((rule) => ({ fieldId: rule.fieldId })) },
    expected: ['DEFERRED', 'DEFERRED', 'DEFERRED', 'DEFERRED'],
  },
] as const satisfies readonly {
  readonly holds: string;
  readonly input: EvaluationInput;
  readonly expected: readonly Outcome[];
}[];

describe('empty asks about content, not about the member', () => {
  const schema = contentArtifact();

  it.each(CONTENT_CASES)('$holds answers the content rule', (entry) => {
    const report = evaluate(schema, entry.input, { tier: 'client' });
    expect(report.diagnostics).toEqual([]);
    expect(contentStatuses(report)).toEqual(entry.expected);
  });
});
