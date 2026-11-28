// @vitest-environment jsdom
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileDocumentText, editableAccess } from '../compile';
import { PreviewApp } from '../app';
import { previewPage } from '../page';
import type { PreviewDocument } from '../protocol';
import { readPreviewDocument } from '../protocol';
import { PreviewCompileError, decideSubmit, startPreviewServer } from '../server';

/**
 * The three promises the preview makes to an author: every declared field has a control, a
 * refused submit states a sentence rather than an error code, and a document the compiler
 * refuses stops the server instead of painting a broken form.
 */

afterEach(cleanup);

/**
 * One document with a field of every family a text-first author uses, plus a repeating record.
 *
 * The labels are the words an author would write; the test asserts those words reach the page.
 */
const DOCUMENT = {
  schemaId: 's_preview_probe',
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
    'form.title': { en: 'Preview probe' },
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
    expect(read.artifact.schemaId).toBe('s_preview_probe');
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

describe('a document that does not compile', () => {
  it('stops the server and names the diagnostic', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'axiom-preview-'));
    const path = join(directory, 'broken.json');
    await writeFile(
      path,
      JSON.stringify({
        schemaId: 's_broken_preview',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.missing' },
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
  });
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
    expect(answer.report).toContain('"schemaId":"s_preview_probe"');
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
