import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { excerptDocumentParses, reportSchemaDiagnostics } from '../cli/render.js';
import type { SchemaDiagnostic } from '../schema/validate.js';
import { removeScratchDirs, runAxiom, scratchDir, scratchFile } from './cli-harness.js';

/**
 * An expression diagnostic renders the slot excerpt under the path.
 *
 * An expression offset indexes the source in one slot, not the document the command read,
 * so the renderer draws the same clamped window over the slot text the path resolves to,
 * whether the document was authored in JSON or YAML. A path that names no string slot, or
 * a document that cannot be parsed, renders no excerpt; the diagnostic line above still
 * carries the path, the code and the repair. Offsets are never changed here: the excerpt
 * is display only.
 */

afterEach(async () => {
  vi.restoreAllMocks();
  await removeScratchDirs();
});

/** Captures the diagnostics stream while one report is written. */
function stderrOf(write: () => void): string {
  const lines: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  write();
  return lines.join('');
}

const EXPRESSION: SchemaDiagnostic = {
  code: 'EXPR_PARSE_ERROR',
  path: '$.rules[0].expr',
  detail: 'unexpected end of the expression',
  offset: 11,
  offsetSource: 'expression',
};

function sourceOf(slot: unknown): string {
  return JSON.stringify({ rules: [{ ruleId: 'r_check', expr: slot }] });
}

describe('an expression diagnostic excerpt', () => {
  it('draws the clamped window over the slot text the path names', () => {
    const output = stderrOf(() => {
      reportSchemaDiagnostics('schema.json', sourceOf('f_amount + '), [EXPRESSION], 'all');
    });
    expect(output).toContain('schema.json: $.rules[0].expr: EXPR_PARSE_ERROR:');
    expect(output).toContain('line 1, column 12');
    expect(output).toContain('f_amount +');
    expect(output).toContain('^');
  });

  it('renders no excerpt when the path names no string slot', () => {
    const output = stderrOf(() => {
      reportSchemaDiagnostics(
        'schema.json',
        sourceOf('f_amount + '),
        [{ ...EXPRESSION, path: '$.rules[0]' }],
        'all',
      );
    });
    expect(output).toContain('$.rules[0]: EXPR_PARSE_ERROR:');
    expect(output).not.toContain('line 1, column');
  });

  it('renders the same excerpt for a YAML document as for JSON', () => {
    const output = stderrOf(() => {
      reportSchemaDiagnostics(
        'schema.yaml',
        'rules:\n  - expr: "f_amount + "\n',
        [EXPRESSION],
        'all',
      );
    });
    expect(output).toContain('schema.yaml: $.rules[0].expr: EXPR_PARSE_ERROR:');
    expect(output).toContain('line 1, column 12');
    expect(output).toContain('f_amount +');
    expect(output).toContain('^');
  });

  it('renders no excerpt when the document cannot be parsed', () => {
    const badJson = stderrOf(() => {
      reportSchemaDiagnostics('schema.json', '{', [EXPRESSION], 'all');
    });
    expect(badJson).toContain('$.rules[0].expr: EXPR_PARSE_ERROR:');
    expect(badJson).not.toContain('line 1, column');

    const badYaml = stderrOf(() => {
      reportSchemaDiagnostics('schema.yaml', 'rules: [\n', [EXPRESSION], 'all');
    });
    expect(badYaml).toContain('$.rules[0].expr: EXPR_PARSE_ERROR:');
    expect(badYaml).not.toContain('line 1, column');
  });

  it('clamps an offset past the end of the slot instead of failing', () => {
    const output = stderrOf(() => {
      reportSchemaDiagnostics(
        'schema.json',
        sourceOf('f_amount + '),
        [{ ...EXPRESSION, offset: 9999 }],
        'all',
      );
    });
    expect(output).toContain('column 12');
  });

  it('still draws a document offset over the document text', () => {
    const output = stderrOf(() => {
      reportSchemaDiagnostics(
        'schema.json',
        '{"schemaId": "x"}',
        [
          {
            code: 'SCHEMA_INVALID',
            path: '$',
            detail: 'a fact the excerpt locates',
            offset: 1,
            offsetSource: 'document',
          },
        ],
        'all',
      );
    });
    expect(output).toContain('line 1, column 2');
    expect(output).toContain('^');
  });

  it('parses the source document at most once across multiple expression diagnostics', () => {
    const diagnostics: readonly SchemaDiagnostic[] = [
      { ...EXPRESSION, path: '$.rules[0].expr', offset: 11 },
      { ...EXPRESSION, path: '$.rules[1].expr', offset: 9 },
      { ...EXPRESSION, path: '$.rules[2].expr', offset: 7 },
    ];

    const jsonSource = JSON.stringify({
      rules: [{ expr: 'f_amount + ' }, { expr: 'f_age ===' }, { expr: 'f_x && ' }],
    });
    const beforeJson = excerptDocumentParses();
    const jsonOutput = stderrOf(() => {
      reportSchemaDiagnostics('schema.json', jsonSource, diagnostics, 'all');
    });
    expect(excerptDocumentParses() - beforeJson).toBe(1);
    expect(jsonOutput).toContain('f_amount +');
    expect(jsonOutput).toContain('f_age ===');
    expect(jsonOutput).toContain('f_x &&');

    const yamlSource = [
      'rules:',
      '  - expr: "f_amount + "',
      '  - expr: "f_age ==="',
      '  - expr: "f_x && "',
      '',
    ].join('\n');
    const beforeYaml = excerptDocumentParses();
    const yamlOutput = stderrOf(() => {
      reportSchemaDiagnostics('schema.yaml', yamlSource, diagnostics, 'all');
    });
    expect(excerptDocumentParses() - beforeYaml).toBe(1);
    expect(yamlOutput).toContain('f_amount +');
    expect(yamlOutput).toContain('f_age ===');
    expect(yamlOutput).toContain('f_x &&');

    // A caller that already ingested the document triggers zero re-parses.
    const beforePreparsed = excerptDocumentParses();
    const preparsedOutput = stderrOf(() => {
      reportSchemaDiagnostics('schema.yaml', yamlSource, diagnostics, 'all', {
        format: 'yaml',
        document: {
          rules: [{ expr: 'f_amount + ' }, { expr: 'f_age ===' }, { expr: 'f_x && ' }],
        },
      });
    });
    expect(excerptDocumentParses() - beforePreparsed).toBe(0);
    expect(preparsedOutput).toContain('f_amount +');

    // Unparseable text is also attempted at most once per report.
    const beforeBroken = excerptDocumentParses();
    stderrOf(() => {
      reportSchemaDiagnostics('schema.json', '{', diagnostics, 'all');
    });
    expect(excerptDocumentParses() - beforeBroken).toBe(1);

    // Document-offset diagnostics never parse the document for expression slots.
    const beforeDocOffset = excerptDocumentParses();
    stderrOf(() => {
      reportSchemaDiagnostics(
        'schema.json',
        jsonSource,
        [
          {
            code: 'SCHEMA_INVALID',
            path: '$',
            detail: 'a document-offset diagnostic',
            offset: 1,
            offsetSource: 'document',
          },
        ],
        'all',
      );
    });
    expect(excerptDocumentParses() - beforeDocOffset).toBe(0);
  });

  it('refuses prototype property names as expression slots', () => {
    const output = stderrOf(() => {
      reportSchemaDiagnostics(
        'schema.json',
        sourceOf('f_amount + '),
        [{ ...EXPRESSION, path: '$.rules[0].toString' }],
        'all',
      );
    });
    expect(output).not.toContain('line 1, column');
  });
});

function brokenExpressionYaml(expr: string): string {
  return [
    'schemaId: demo_yaml_excerpt',
    'schemaVersion: 1',
    'exprVersion: 1',
    'fields:',
    '  - fieldId: f_amount',
    '    primitive: integer',
    '    control: integer',
    'messages:',
    '  validate.amount:',
    '    en: Amount must be valid.',
    'rules:',
    '  - ruleId: r_amount',
    '    kind: validate',
    '    scope: field',
    '    fieldId: f_amount',
    '    severity: block',
    '    evaluateOn: client',
    '    messageKey: validate.amount',
    `    expr: ${JSON.stringify(expr)}`,
    '',
  ].join('\n');
}

function brokenExpressionJson(expr: string): string {
  return `${JSON.stringify(
    {
      schemaId: 'demo_yaml_excerpt',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_amount', primitive: 'integer', control: 'integer' }],
      messages: { 'validate.amount': { en: 'Amount must be valid.' } },
      rules: [
        {
          ruleId: 'r_amount',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_amount',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.amount',
          expr,
        },
      ],
    },
    null,
    2,
  )}\n`;
}

describe('YAML expression excerpts through the emitted CLI', () => {
  it('prints the same line, column, quoted slot and caret for .yaml and .yml as for .json', async () => {
    const cwd = await scratchDir();
    const expr = 'f_amount ===';
    await writeFile(path.join(cwd, 'bad.json'), brokenExpressionJson(expr), 'utf8');
    await writeFile(path.join(cwd, 'bad.yaml'), brokenExpressionYaml(expr), 'utf8');
    await writeFile(path.join(cwd, 'bad.yml'), brokenExpressionYaml(expr), 'utf8');

    const jsonRun = runAxiom(['check', 'bad.json'], { cwd });
    expect(jsonRun.status).toBe(1);
    const jsonLines = jsonRun.stderr.split('\n');

    for (const file of ['bad.yaml', 'bad.yml']) {
      const yamlRun = runAxiom(['check', file], { cwd });
      expect(yamlRun.status, file).toBe(1);
      expect(yamlRun.stderr, file).toContain('line 1, column 13');
      expect(yamlRun.stderr, file).toContain('  f_amount ===');
      expect(yamlRun.stderr, file).toContain('              ^');
      // After the filename prefix on line 0, every excerpt line matches the JSON spelling.
      expect(yamlRun.stderr.split('\n').slice(1), file).toEqual(jsonLines.slice(1));
    }
  });

  it('prints expression excerpts for YAML documents on compile and diff', async () => {
    const cwd = await scratchDir();
    const expr = 'f_amount ===';
    const validYaml = brokenExpressionYaml('f_amount >= 0');
    const badYaml = brokenExpressionYaml(expr);
    await writeFile(path.join(cwd, 'valid.yaml'), validYaml, 'utf8');
    await writeFile(path.join(cwd, 'bad.yaml'), badYaml, 'utf8');

    const compileRun = runAxiom(['compile', 'bad.yaml'], { cwd });
    expect(compileRun.status).toBe(1);
    expect(compileRun.stderr).toContain('line 1, column 13');
    expect(compileRun.stderr).toContain('  f_amount ===');
    expect(compileRun.stderr).toContain('^');

    const diffBefore = runAxiom(['diff', 'bad.yaml', 'valid.yaml'], { cwd });
    expect(diffBefore.status).toBe(1);
    expect(diffBefore.stderr).toContain('line 1, column 13');
    expect(diffBefore.stderr).toContain('  f_amount ===');
    expect(diffBefore.stderr).toContain('^');

    const diffAfter = runAxiom(['diff', 'valid.yaml', 'bad.yaml'], { cwd });
    expect(diffAfter.status).toBe(1);
    expect(diffAfter.stderr).toContain('line 1, column 13');
    expect(diffAfter.stderr).toContain('  f_amount ===');
    expect(diffAfter.stderr).toContain('^');
  });

  it('escapes terminal and bidi controls inside YAML expression excerpts', async () => {
    const file = await scratchFile(
      'hostile.yaml',
      brokenExpressionYaml('f_amount === "\u001b[31m\u202ebad'),
    );
    const run = runAxiom(['check', file]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('line 1, column');
    expect(run.stderr).toContain('<1b>');
    expect(run.stderr).toContain('<202e>');
    expect(run.stderr).not.toContain('\u001b');
    expect(run.stderr).not.toContain('\u202e');
  });
});
