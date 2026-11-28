import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  evaluate,
  evaluateForm,
  exportSubmission,
  parseRestrictedJson,
  projectSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * Output safety: a record value is data, and an export path returns it unchanged.
 *
 * A host may paste what these paths return into a spreadsheet cell, an HTML node or a CSV its
 * own writer builds. None of those sinks is this library's: the projection and the canonical
 * report are byte-exact reproductions, so escaping belongs to the consumer. This suite pins
 * that contract for the values an injection test cares about. The CSV artifact the library
 * itself writes is covered separately in the compiler's `scenario-csv.test.ts`, where the
 * spreadsheet neutralisation lives.
 */

/**
 * Values whose first character, quote or line break is meaningful to a spreadsheet, an HTML
 * parser, a terminal or a bidi-aware renderer.
 *
 * `non-BMP` is a surrogate pair and `rtl` is U+202E RIGHT-TO-LEFT OVERRIDE. Both are legal
 * text in a record and must survive the wire and the report intact.
 */
const HOSTILE_VALUES: readonly string[] = [
  "=cmd|' /C calc'!A0",
  '+1+1',
  '-1+1',
  '@SUM(A1)',
  '\tleading tab',
  '\rleading CR',
  'quote" and \nnewline',
  '<script>alert(1)</script>',
  'non-BMP 😀 𝄞',
  'rtl \u202Eoverride',
];

const TEXT: CompiledField = { fieldId: 'f_text', primitive: 'string', control: 'text' };
const COPY: CompiledField = { fieldId: 'f_copy', primitive: 'string', control: 'text' };

/** A compute rule copies the record's text into a second field, so the report states it too. */
const COPY_RULE: CompiledRule = {
  ruleId: 'r_copy',
  kind: 'compute',
  scope: 'field',
  fieldId: 'f_copy',
  evaluateOn: 'client',
  expr: { kind: 'path', path: 'f_text' },
};

const REPORT_SCHEMA: CompiledSchema = {
  schemaId: 'output_safety_report',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [TEXT, COPY],
  rules: [COPY_RULE],
};

/**
 * A hidden field under the document policy `exclude`, which is the projection path a host
 * submits. The hidden member's text never reaches the caller; the visible member's does.
 */
const EXCLUDE_SCHEMA: CompiledSchema = {
  schemaId: 'output_safety_exclude',
  schemaVersion: 1,
  exprVersion: 1,
  onHide: 'exclude',
  fields: [TEXT, { fieldId: 'f_hidden', primitive: 'string', control: 'text' }],
  rules: [
    {
      ruleId: 'r_hidden_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_hidden',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
  ],
};

describe('the submission projection is byte-exact', () => {
  it.each(HOSTILE_VALUES)('returns %j unchanged from exportSubmission', (value) => {
    const exported = exportSubmission(REPORT_SCHEMA, { values: { f_text: value } }, {});
    expect(exported['f_text']).toBe(value);
    // A writer-owned value travels under its own field id; it is not rewritten either.
    expect(exported['f_copy']).toBe(value);
  });

  it.each(HOSTILE_VALUES)('returns %j unchanged from projectSubmission', (value) => {
    const input = { values: { f_text: value } };
    const snapshot = evaluateForm(REPORT_SCHEMA, input, {});
    const projected = projectSubmission(REPORT_SCHEMA, input, {
      report: snapshot.report,
      access: snapshot.access.snapshotAccess(),
    });
    expect(projected['f_text']).toBe(value);
    expect(projected['f_copy']).toBe(value);
  });

  it.each(HOSTILE_VALUES)(
    'keeps %j and drops the excluded member under onHide exclude',
    (value) => {
      const decision = submissionVerdict(EXCLUDE_SCHEMA, {
        values: { f_text: value, f_hidden: 'hidden =cmd| /C calc' },
      });
      expect(decision.outcome).toBe('SUBMIT');
      if (decision.outcome !== 'SUBMIT') return;
      expect(decision.values).toEqual({ f_text: value });
      expect(canonicalizeRestricted(decision.values)).not.toContain('hidden =cmd');
    },
  );
});

describe('the canonical report is byte-exact', () => {
  it.each(HOSTILE_VALUES)('states %j as the computed value it is', (value) => {
    const report = evaluate(REPORT_SCHEMA, { values: { f_text: value } }, {});
    expect(report.rules[0]?.value).toBe(value);

    // Canonical text is a lossless JSON spelling, not an HTML or spreadsheet spelling. The
    // value round-trips to the same canonical bytes; a consumer that renders it must escape.
    const text = canonicalizeRestricted(report);
    expect(canonicalizeRestricted(parseRestrictedJson(text))).toBe(text);
    expect(text).toContain(JSON.stringify(value));
  });

  it('keeps a formula lead inside the canonical text rather than neutralising it', () => {
    const value = "=cmd|' /C calc'!A0";
    const report = evaluate(REPORT_SCHEMA, { values: { f_text: value } }, {});
    const text = canonicalizeRestricted(report);
    // The report's whole point is exact reproduction, so it must not carry the CSV prefix.
    expect(text).toContain(JSON.stringify(value));
    expect(text).not.toContain(`"value":"'=`);
  });
});
