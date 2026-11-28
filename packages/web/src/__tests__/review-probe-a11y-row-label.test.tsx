// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import { RenderedForm } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * The class that hides a repeating row's accessible name is declared in the shipped stylesheet.
 *
 * A repeating record's row is a `role="group"` named by a visually-hidden span, and the visible
 * natural key beside it is `aria-hidden`. The span's classes must exist in the sheet a host
 * imports (`@azx-pbc/axiom-web/styles.css`) so the sentence is not painted visibly beside the
 * visible key.
 */

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const FIELDS = [
  {
    fieldId: 'f_lines',
    primitive: 'array',
    rowKey: { mode: 'assigned' as const },
    labelKey: 'l.lines',
    fields: [{ fieldId: 'f_line', primitive: 'string', control: 'text', labelKey: 'l.line' }],
  },
] as const;

const DOC: CompiledSchema = {
  schemaId: 'shared_row_label',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...FIELDS],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field' as const, fieldId: 'f_lines', colSpan: 1 }],
    },
  ],
  messages: {
    'l.section': { en: message('Details') },
    'l.lines': { en: message('Lines') },
    'l.line': { en: message('Line') },
  },
};

const ACCESS = [
  { fieldId: 'f_lines', access: 'read_write' as const },
  { fieldId: 'f_line', access: 'read_write' as const },
];
const TRANSLATE = (key: string): string =>
  ({ 'l.section': 'Details', 'l.lines': 'Lines', 'l.line': 'Line' })[key] ?? key;

/** The shipped stylesheet a host imports, as text. */
const SHIPPED = readFileSync(path.resolve(process.cwd(), 'packages/web/dist/styles.css'), 'utf8');

/** Whether the sheet declares a rule for one class name. */
function declares(sheet: string, className: string): boolean {
  return new RegExp(`\\.${className}(?![\\w-])`, 'u').test(sheet);
}

/** The declaration block one class's first rule carries, or `undefined`. */
function ruleOf(sheet: string, className: string): string | undefined {
  const pattern = new RegExp(`\\.${className}(?![\\w-])[^{}]*\\{([^{}]*)\\}`, 'u');
  return pattern.exec(sheet)?.[1];
}

describe("a record row's accessible name", () => {
  it('is hidden by a class the shipped stylesheet defines as visually hidden', () => {
    render(
      <FormProvider
        compiled={DOC}
        initialValues={{ f_lines: [{ f_line: 'first' }, { f_line: 'second' }] }}
        access={ACCESS}
        idPrefix="rows"
        idFactory={seededIdFactory('rows')}
        showErrors="touched"
      >
        <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
      </FormProvider>,
    );
    const group = document.querySelector('[role="group"]');
    expect(group).not.toBeNull();
    const label = group?.querySelector('span[id]');
    expect(label).not.toBeNull();
    const classes = (label?.getAttribute('class') ?? '').split(/\s+/u).filter((c) => c !== '');
    expect(classes.length).toBeGreaterThan(0);
    const hidden = classes.filter((className) => {
      const rule = ruleOf(SHIPPED, className);
      return rule !== undefined && /position:\s*absolute/u.test(rule) && /clip/u.test(rule);
    });
    // At least one class on the element must be a visually-hidden utility the host's sheet
    // defines; otherwise the sentence is painted.
    expect(hidden).toEqual(expect.arrayContaining([expect.any(String)]));
    for (const className of classes) {
      expect(declares(SHIPPED, className), `${className} is not in the shipped sheet`).toBe(true);
    }
  });
});
