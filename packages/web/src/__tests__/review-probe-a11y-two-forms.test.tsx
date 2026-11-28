// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import { RenderedForm } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * Probe: two forms over one artifact on one page.
 *
 * Every relation a control advertises (`htmlFor`, `aria-describedby`, `aria-labelledby`,
 * `aria-controls`) is an IDREF. Two sessions that declare the same ids make the accessibility
 * tree resolve one form's relation to the other form's element, so the ids must be unique per
 * session for the shipped DOM adapter, not only for the bindings.
 */

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const FIELDS = [
  {
    fieldId: 'f_name',
    primitive: 'string',
    control: 'text',
    labelKey: 'l.name',
    descriptionKey: 'l.help',
  },
  {
    fieldId: 'f_lines',
    primitive: 'array',
    rowKey: { mode: 'assigned' as const },
    labelKey: 'l.lines',
    fields: [{ fieldId: 'f_line', primitive: 'string', control: 'text', labelKey: 'l.line' }],
  },
] as const;

const DOC: CompiledSchema = {
  schemaId: 'shared_two_forms',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...FIELDS],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [
        { kind: 'field' as const, fieldId: 'f_name', colSpan: 1 },
        { kind: 'field' as const, fieldId: 'f_lines', colSpan: 1 },
      ],
    },
  ],
  messages: {
    'l.section': { en: message('Details') },
    'l.name': { en: message('Name') },
    'l.help': { en: message('Help') },
    'l.lines': { en: message('Lines') },
    'l.line': { en: message('Line') },
  },
};

const ACCESS = [
  { fieldId: 'f_name', access: 'read_write' as const },
  { fieldId: 'f_lines', access: 'read_write' as const },
  { fieldId: 'f_line', access: 'read_write' as const },
];
const TRANSLATE = (key: string): string =>
  ({
    'l.section': 'Details',
    'l.name': 'Name',
    'l.help': 'Help',
    'l.lines': 'Lines',
    'l.line': 'Line',
  })[key] ?? key;

function mount(prefix: string): void {
  render(
    <FormProvider
      compiled={DOC}
      initialValues={{ f_name: 'Ada', f_lines: [{ f_line: 'first' }] }}
      access={ACCESS}
      idPrefix={prefix}
      idFactory={seededIdFactory(prefix)}
      showErrors="touched"
    >
      <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
    </FormProvider>,
  );
}

describe('two sessions over one artifact on one page', () => {
  it('declares no id twice', () => {
    mount('one');
    mount('two');
    const seen = new Map<string, number>();
    for (const element of document.body.querySelectorAll('[id]')) {
      const id = element.getAttribute('id') ?? '';
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
    const repeated = [...seen.entries()].filter(([, count]) => count > 1).map(([id]) => id);
    expect(repeated).toEqual([]);
  });

  it('resolves every IDREF inside the form that states it', () => {
    mount('one');
    mount('two');
    const broken: string[] = [];
    for (const element of document.body.querySelectorAll(
      '[for], [aria-describedby], [aria-labelledby], [aria-controls], [aria-errormessage]',
    )) {
      const attrs = [
        'for',
        'aria-describedby',
        'aria-labelledby',
        'aria-controls',
        'aria-errormessage',
      ] as const;
      for (const attr of attrs) {
        const value = element.getAttribute(attr);
        if (value === null) continue;
        for (const id of value.split(/\s+/u).filter((entry) => entry !== '')) {
          if (document.getElementById(id) === null) broken.push(`${attr}=${id}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});
