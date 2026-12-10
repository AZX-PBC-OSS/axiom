// @vitest-environment jsdom
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isRecord } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileDocumentText, editableAccess, formatDiagnostic } from '../compile';
import { PreviewApp } from '../app';
import { previewPage } from '../page';
import type { PreviewDocument } from '../protocol';
import { readPreviewDocument } from '../protocol';
import { PreviewCompileError, decideSubmit, startPreviewServer } from '../server';
import type { PreviewServer } from '../server';
import { terminalText } from '../terminal';

/**
 * The three promises the preview makes to an author: every declared field has a control, a
 * refused submit states a sentence rather than an error code, and a document the compiler
 * refuses stops the server instead of painting a broken form.
 */

afterEach(cleanup);

/**
 * A hang guard for the two suites that spawn a preview process, not a latency budget.
 *
 * Each child carries its own 30-second budget, so the suite's default guard would kill the case
 * before the child's own bound could ever be reached.
 */
const CHILD_PROCESS_HANG_GUARD_MS = 60_000;

/**
 * One document with a field of every family a text-first author uses, plus a repeating record.
 *
 * The labels are the words an author would write; the test asserts those words reach the page.
 */
const DOCUMENT = {
  schemaId: 's_preview_demo',
  schemaVersion: 1,
  exprVersion: 1,
  titleKey: 'form.title',
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.name' },
    { fieldId: 'f_email', primitive: 'string', control: 'email', labelKey: 'field.email' },
    { fieldId: 'f_phone', primitive: 'string', control: 'phone', labelKey: 'field.phone' },
    { fieldId: 'f_note', primitive: 'string', control: 'textarea', labelKey: 'field.note' },
    { fieldId: 'f_count', primitive: 'integer', control: 'integer', labelKey: 'field.count' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox', labelKey: 'field.flag' },
    {
      fieldId: 'f_grade',
      primitive: 'string',
      control: 'radio',
      labelKey: 'field.grade',
      options: [
        { code: 'a', labelKey: 'option.a' },
        { code: 'b', labelKey: 'option.b' },
      ],
    },
    {
      fieldId: 'f_extras',
      primitive: 'array',
      control: 'multiselect',
      labelKey: 'field.extras',
      items: { primitive: 'string' },
      options: [
        { code: 'x', labelKey: 'option.x' },
        { code: 'y', labelKey: 'option.y' },
      ],
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      labelKey: 'field.rows',
      rowKey: { mode: 'natural', fieldId: 'f_row_id' },
      fields: [
        { fieldId: 'f_row_id', primitive: 'string', control: 'text', labelKey: 'field.row_id' },
        {
          fieldId: 'f_row_value',
          primitive: 'integer',
          control: 'integer',
          labelKey: 'field.row_value',
        },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_name_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_name',
      evaluateOn: 'client',
      expr: 'true',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.section',
      columns: 2,
      children: [
        { kind: 'field', fieldId: 'f_name', colSpan: 1 },
        { kind: 'field', fieldId: 'f_email', colSpan: 1 },
        { kind: 'field', fieldId: 'f_phone', colSpan: 1 },
        { kind: 'field', fieldId: 'f_note', colSpan: 1 },
        { kind: 'field', fieldId: 'f_count', colSpan: 1 },
        { kind: 'field', fieldId: 'f_flag', colSpan: 1 },
        { kind: 'field', fieldId: 'f_grade', colSpan: 1 },
        { kind: 'field', fieldId: 'f_extras', colSpan: 1 },
        { kind: 'field', fieldId: 'f_rows', colSpan: 2 },
      ],
    },
  ],
  messages: {
    'form.title': { en: 'Preview demo' },
    'layout.section': { en: 'All the fields' },
    'field.name': { en: 'Full name' },
    'field.email': { en: 'Email address' },
    'field.phone': { en: 'Mobile number' },
    'field.note': { en: 'Notes' },
    'field.count': { en: 'Count' },
    'field.flag': { en: 'Flag' },
    'field.grade': { en: 'Grade' },
    'field.extras': { en: 'Extras' },
    'field.rows': { en: 'Rows' },
    'field.row_id': { en: 'Row id' },
    'field.row_value': { en: 'Row value' },
    'option.a': { en: 'A' },
    'option.b': { en: 'B' },
    'option.x': { en: 'X' },
    'option.y': { en: 'Y' },
  },
};

function documentOf(source: unknown): PreviewDocument {
  const compiled = compileDocumentText(JSON.stringify(source));
  if (!compiled.ok) {
    throw new Error(`the test document did not compile: ${JSON.stringify(compiled.diagnostics)}`);
  }
  return {
    documentPath: 'test.json',
    artifact: compiled.artifact,
    access: editableAccess(compiled.artifact),
  };
}

describe('the embedded document', () => {
  it('reads back through the runtime artifact door after one JSON round trip', () => {
    const preview = documentOf(DOCUMENT);
    const parsed: unknown = JSON.parse(JSON.stringify(preview));
    const read = readPreviewDocument(parsed);
    expect(read.artifact.schemaId).toBe('s_preview_demo');
    expect(read.access).toHaveLength(preview.access.length);
    expect(read.access.every((entry) => entry.access === 'read_write')).toBe(true);
  });
});

describe('the preview page', () => {
  it('escapes a title and a payload that would otherwise close the page markup', () => {
    const html = previewPage({
      title: '</title><script>alert(1)</script>',
      payload: { note: '</script><img src=x onerror=alert(1)>' },
      style: '',
    });
    // The title is text in `<title>`; the payload is JSON in a data block, so neither can end
    // the element it sits in or open another one.
    expect(html).not.toContain('</title><script>');
    expect(html).toContain('&lt;/title&gt;');
    expect(html).not.toContain('</script><img');
    expect(html).toContain('\\u003c/script>');
  });

  it('paints a control for every declared field, the record members included', () => {
    const preview = documentOf(DOCUMENT);
    render(<PreviewApp document={preview} />);

    for (const field of preview.artifact.fields) {
      // Only an array of records is painted as a row list; a scalar list is one control.
      if (field.primitive === 'array' && field.fields !== undefined) {
        expect(
          globalThis.document.querySelectorAll(`[data-records="${field.fieldId}"]`).length,
          `${field.fieldId} has no record control`,
        ).toBe(1);
        continue;
      }
      expect(
        globalThis.document.querySelectorAll(`[data-binding="${field.fieldId}"]`).length,
        `${field.fieldId} has no control`,
      ).toBe(1);
    }

    // A record's members are declared fields too, and appear once the author adds a row.
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    for (const member of ['f_row_id', 'f_row_value']) {
      expect(
        globalThis.document.querySelectorAll(`[data-binding="${member}"]`).length,
        `${member} has no control inside the row`,
      ).toBe(1);
    }
  });

  it('states a required failure as the sentence the catalogue writes, not the code', async () => {
    render(<PreviewApp document={documentOf(DOCUMENT)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const summary = await screen.findByRole('alert');
    const items = [...summary.querySelectorAll('li')].map((item) => item.textContent ?? '');
    expect(items).toContain('Full name is required');
    expect(items).not.toContain('required');
    expect(summary.textContent).not.toContain('required,');
  });

  it('shows the verdict the server decided, and the report it printed', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ kind: 'report', report: '{"status":"PASS"}', verdict: 'PASS' }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    render(<PreviewApp document={documentOf(DOCUMENT)} />);
    fireEvent.change(screen.getByLabelText(/Full name/u), { target: { value: 'Marisol Ortega' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(document.querySelector('[data-verdict="PASS"]')).not.toBeNull();
    });
    expect(screen.getByTestId('preview-report').textContent).toBe('{"status":"PASS"}');
    expect(fetchMock).toHaveBeenCalledWith('/submit', expect.objectContaining({ method: 'POST' }));
    fetchMock.mockRestore();
  });
});

describe('a document that does not compile', { timeout: CHILD_PROCESS_HANG_GUARD_MS }, () => {
  it('stops the server and names the diagnostic', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'axiom-preview-'));
    try {
      const path = join(directory, 'broken.json');
      await writeFile(
        path,
        JSON.stringify({
          schemaId: 's_broken_preview',
          schemaVersion: 1,
          exprVersion: 1,
          fields: [
            {
              fieldId: 'f_note',
              primitive: 'string',
              control: 'text',
              labelKey: 'field.missing',
            },
          ],
        }),
        'utf8',
      );

      const started = startPreviewServer({
        documentPath: path,
        write: () => undefined,
        log: () => undefined,
      });
      await expect(started).rejects.toBeInstanceOf(PreviewCompileError);
      await expect(started).rejects.toThrow(/UNRESOLVED_MESSAGE_KEY/u);
      await expect(started).rejects.toThrow(/field\.missing/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  // Two sequential `node --import tsx` child runs, each with a 30-second budget; the outer ceiling
  // exceeds both combined so a stalled child reports its own timeout error first.
  it('escapes terminal control and bidi sequences in refusal diagnostics and stderr', async () => {
    const hostileMember = '\x1b]8;;https://evil.example\x07click\x1b]8;;\x07\u202e\nforged';
    const brokenDocument = {
      schemaId: 's_hostile_preview',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
      [hostileMember]: true,
    };

    const compiled = compileDocumentText(JSON.stringify(brokenDocument));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    const first = compiled.diagnostics[0];
    expect(first).toBeDefined();
    if (first === undefined) return;

    const line = formatDiagnostic(first);
    expect(line).not.toContain('\x1b');
    expect(line).not.toContain('\x07');
    expect(line).not.toContain('\u202e');
    expect(line).not.toContain('\n');
    expect(line).toContain('<1b>');
    expect(line).toContain('<07>');
    expect(line).toContain('<202e>');
    expect(line).toContain('<0a>');

    const directory = await mkdtemp(join(tmpdir(), 'axiom-preview-'));
    try {
      const path = join(directory, 'bad-\u202e-doc.json');
      await writeFile(path, JSON.stringify(brokenDocument), 'utf8');

      const rejected = await startPreviewServer({
        documentPath: path,
        write: () => undefined,
        log: () => undefined,
      }).catch((error: unknown) => error);
      expect(rejected).toBeInstanceOf(PreviewCompileError);
      if (!(rejected instanceof PreviewCompileError)) return;
      const rejectedHeader = rejected.message.split('\n')[0] ?? '';
      expect(rejectedHeader).toContain('bad-<202e>-doc.json');
      expect(rejected.message).not.toContain('\x1b');
      expect(rejected.message).not.toContain('\x07');
      expect(rejected.message).not.toContain('\u202e');
      expect(rejected.message).toContain('<1b>');
      expect(rejected.message).toContain('<07>');
      expect(rejected.message).toContain('<202e>');
      expect(rejected.message).toContain('<0a>');

      const mainEntry = resolve(import.meta.dirname, '..', 'main.ts');
      const refusedRun = spawnSync(process.execPath, ['--import', 'tsx', mainEntry, path], {
        encoding: 'utf8',
        timeout: 30_000,
      });
      if (refusedRun.error !== undefined) throw refusedRun.error;
      expect(refusedRun.status).toBe(1);
      const stderrHeader = refusedRun.stderr.split('\n')[0] ?? '';
      expect(stderrHeader).toContain('bad-<202e>-doc.json');
      expect(refusedRun.stderr).not.toContain('\x1b');
      expect(refusedRun.stderr).not.toContain('\x07');
      expect(refusedRun.stderr).not.toContain('\u202e');
      expect(refusedRun.stderr).toContain('<1b>');
      expect(refusedRun.stderr).toContain('<07>');
      expect(refusedRun.stderr).toContain('<202e>');
      expect(refusedRun.stderr).toContain('<0a>');

      const missingPath = join(
        directory,
        '\x1b]8;;https://evil.example\x07missing\x1b]8;;\x07\u202e.json',
      );
      const startupRun = spawnSync(process.execPath, ['--import', 'tsx', mainEntry, missingPath], {
        encoding: 'utf8',
        timeout: 30_000,
      });
      if (startupRun.error !== undefined) throw startupRun.error;
      expect(startupRun.status).toBe(1);
      expect(startupRun.stderr).not.toContain('\x1b');
      expect(startupRun.stderr).not.toContain('\x07');
      expect(startupRun.stderr).not.toContain('\u202e');
      expect(startupRun.stderr).toContain('<1b>');
      expect(startupRun.stderr).toContain('<07>');
      expect(startupRun.stderr).toContain('<202e>');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 65_000);
});

describe('terminal output escaping', { timeout: CHILD_PROCESS_HANG_GUARD_MS }, () => {
  it('escapes bidi control sequences in the preview startup banner', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'axiom-preview-'));
    let preview: PreviewServer | undefined;
    try {
      const validPath = join(directory, 'good-\u202e-doc.json');
      await writeFile(validPath, JSON.stringify(DOCUMENT), 'utf8');
      const logged: string[] = [];
      preview = await startPreviewServer({
        documentPath: validPath,
        port: 0,
        write: () => undefined,
        log: (text) => {
          logged.push(text);
        },
      });
      const banner = logged.join('');
      const firstLine = banner.split('\n')[0] ?? '';
      expect(firstLine.startsWith('Axiom preview (development aid): ')).toBe(true);
      expect(firstLine).toContain('good-<202e>-doc.json');
      expect(banner).not.toContain('\u202e');
    } finally {
      if (preview !== undefined) await preview.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  // One `axiom check` child run with a 30-second budget; the outer ceiling exceeds it so a stalled
  // child reports its own timeout error first.
  it('matches axiom-cli terminal escaping across C0, C1, DEL, and Unicode bidi controls', async () => {
    const controls: readonly string[] = [
      '\u0000',
      '\u0007',
      '\u001b',
      '\u000a',
      '\u007f',
      '\u0085',
      '\u009b',
      '\u061c',
      '\u200e',
      '\u200f',
      '\u202a',
      '\u202e',
      '\u2066',
      '\u2069',
    ];
    const marker = `m_${controls.join('_')}_z`;
    const previewEncoded = terminalText(marker);

    const directory = await mkdtemp(join(tmpdir(), 'axiom-preview-'));
    try {
      const docPath = join(directory, 'parity.json');
      await writeFile(
        docPath,
        JSON.stringify({
          schemaId: 's_terminal_parity',
          schemaVersion: 1,
          exprVersion: 1,
          fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
          [marker]: true,
        }),
        'utf8',
      );
      const axiomCli = resolve(
        import.meta.dirname,
        '..',
        '..',
        '..',
        '..',
        'packages',
        'compiler',
        'dist',
        'cli.js',
      );
      const cliRun = spawnSync(process.execPath, [axiomCli, 'check', docPath], {
        encoding: 'utf8',
        timeout: 30_000,
      });
      if (cliRun.error !== undefined) throw cliRun.error;
      expect(cliRun.status).toBe(1);
      expect(cliRun.stderr).toContain(`\`${previewEncoded}\``);
      for (const control of controls) {
        const expectedToken = terminalText(control);
        expect(expectedToken).toMatch(/^<[0-9a-f]{2,4}>$/u);
        expect(cliRun.stderr).toContain(expectedToken);
        if (control !== '\u000a') {
          expect(cliRun.stderr).not.toContain(control);
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 40_000);
});

describe('the submit decision', () => {
  it('prints a canonical report whose status is the verdict', () => {
    const preview = documentOf(DOCUMENT);
    const answer = decideSubmit(
      preview.artifact,
      JSON.stringify({ values: { f_name: 'Marisol Ortega', f_count: 3 } }),
      preview.access,
    );
    expect(answer.kind).toBe('report');
    if (answer.kind !== 'report') return;
    expect(answer.verdict).toBe('PASS');
    // Restricted canonical JSON: no whitespace, keys in code-point order.
    expect(answer.report).toBe(answer.report.trim());
    expect(answer.report.startsWith('{')).toBe(true);
    expect(answer.report).toContain('"schemaId":"s_preview_demo"');
  });

  it('escapes hostile DEL, C1, and bidi controls in terminal report output while keeping HTTP JSON canonical', async () => {
    const hostileValue = 'a\u007fb\u0085c\u009bd\u061ce\u200ef\u200fg\u202ah\u202ei\u2066j\u2069k';
    const echoDocument = {
      schemaId: 's_preview_submit_escape',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.name' }],
      rules: [
        {
          ruleId: 'r_echo_name',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_name',
          severity: 'block',
          evaluateOn: 'client',
          expr: 'false',
          messageKey: 'validate.echo',
          params: { entered: 'f_name' },
        },
      ],
      messages: {
        'field.name': { en: 'Full name' },
        'validate.echo': { en: 'Rejected: {entered}' },
      },
    };
    const directory = await mkdtemp(join(tmpdir(), 'axiom-preview-'));
    let preview: PreviewServer | undefined;
    try {
      const docPath = join(directory, 'echo.json');
      await writeFile(docPath, JSON.stringify(echoDocument), 'utf8');
      const written: string[] = [];
      preview = await startPreviewServer({
        documentPath: docPath,
        port: 0,
        write: (text) => {
          written.push(text);
        },
        log: () => undefined,
      });

      const requestBody = JSON.stringify({ values: { f_name: hostileValue } });
      const httpResponse = await new Promise<{ readonly status: number; readonly body: string }>(
        (resolveResponse, rejectResponse) => {
          const req = httpRequest(
            {
              host: '127.0.0.1',
              port: preview?.port,
              path: '/submit',
              method: 'POST',
              headers: {
                'content-type': 'application/json; charset=utf-8',
                'content-length': Buffer.byteLength(requestBody, 'utf8'),
              },
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on('data', (chunk: Buffer) => chunks.push(chunk));
              res.on('end', () => {
                resolveResponse({
                  status: res.statusCode ?? 0,
                  body: Buffer.concat(chunks).toString('utf8'),
                });
              });
              res.on('error', rejectResponse);
            },
          );
          req.on('error', rejectResponse);
          req.end(requestBody);
        },
      );

      expect(httpResponse.status).toBe(200);
      const parsedBody: unknown = JSON.parse(httpResponse.body);
      expect(isRecord(parsedBody)).toBe(true);
      if (!isRecord(parsedBody)) return;
      expect(parsedBody['kind']).toBe('report');
      expect(parsedBody['verdict']).toBe('FAIL');
      const httpReport = parsedBody['report'];
      expect(typeof httpReport).toBe('string');
      if (typeof httpReport !== 'string') return;

      // (a) HTTP body stays exact canonical JSON carrying the raw value bytes.
      const compiledDoc = documentOf(echoDocument);
      const expected = decideSubmit(compiledDoc.artifact, requestBody, compiledDoc.access);
      expect(expected.kind).toBe('report');
      if (expected.kind !== 'report') return;
      expect(httpReport).toBe(expected.report);
      expect(httpReport).toContain(hostileValue);

      // (b) Terminal output parses back as valid JSON with the original hostile value intact.
      const terminalOutput = written.join('');
      const parsedTerminal: unknown = JSON.parse(terminalOutput.trim());
      const parsedCanonical: unknown = JSON.parse(httpReport);
      expect(parsedTerminal).toEqual(parsedCanonical);
      expect(isRecord(parsedTerminal)).toBe(true);
      if (!isRecord(parsedTerminal)) return;
      const rules = parsedTerminal['rules'];
      expect(Array.isArray(rules)).toBe(true);
      if (!Array.isArray(rules)) return;
      const firstRule: unknown = rules[0];
      expect(isRecord(firstRule)).toBe(true);
      if (!isRecord(firstRule)) return;
      const params = firstRule['params'];
      expect(isRecord(params)).toBe(true);
      if (!isRecord(params)) return;
      expect(params['entered']).toBe(hostileValue);

      // (c) Terminal output contains zero raw DEL, C1, or bidi control bytes.
      expect(
        /[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(terminalOutput),
      ).toBe(false);
      expect(terminalOutput).toContain('\\u007f');
      expect(terminalOutput).toContain('\\u0085');
      expect(terminalOutput).toContain('\\u009b');
      expect(terminalOutput).toContain('\\u061c');
      expect(terminalOutput).toContain('\\u200e');
      expect(terminalOutput).toContain('\\u200f');
      expect(terminalOutput).toContain('\\u202a');
      expect(terminalOutput).toContain('\\u202e');
      expect(terminalOutput).toContain('\\u2066');
      expect(terminalOutput).toContain('\\u2069');
    } finally {
      if (preview !== undefined) await preview.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('the YAML authoring spelling', () => {
  it('compiles a YAML draft into the artifact the preview serves', () => {
    const compiled = compileDocumentText(
      [
        '# Comments are allowed in the draft.',
        'schemaId: s_preview_yaml',
        'schemaVersion: 1',
        'exprVersion: 1',
        'fields:',
        '  - fieldId: f_note',
        '    primitive: string',
        '    control: text',
        '',
      ].join('\n'),
      'yaml',
    );
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    expect(compiled.artifact.schemaId).toBe('s_preview_yaml');
    expect(compiled.artifact.fields).toHaveLength(1);
  });
});
