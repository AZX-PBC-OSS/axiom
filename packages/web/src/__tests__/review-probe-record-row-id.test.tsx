// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A record member repeated inside an array row carries a row-scoped element id.
 *
 * `RenderNode` carries a member's `fieldId` and no row identity, so the DOM adapter derives the
 * row-scoped element id from `(idPrefix, fieldId, rowKey)`. Every painted record and every IDREF
 * inside it must resolve uniquely within its own row and form.
 */

const SOURCE = {
  schemaId: 's_review_probe_record_row_id',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_items',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      labelKey: 'l.items',
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'l.code' },
        {
          fieldId: 'f_dims',
          primitive: 'record',
          labelKey: 'l.dims',
          fields: [
            { fieldId: 'f_w', primitive: 'integer', control: 'integer', labelKey: 'l.w' },
            { fieldId: 'f_h', primitive: 'integer', control: 'integer', labelKey: 'l.h' },
          ],
        },
      ],
    },
  ],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_items', colSpan: 1 }],
    },
  ],
  messages: {
    'l.items': { en: 'Items' },
    'l.code': { en: 'Code' },
    'l.dims': { en: 'Dimensions' },
    'l.w': { en: 'Width' },
    'l.h': { en: 'Height' },
    'l.section': { en: 'Items' },
  },
};

afterEach(cleanup);

const ROWS: readonly WireValue[] = [
  { f_code: 'A', f_dims: { f_w: 1, f_h: 2 } },
  { f_code: 'B', f_dims: { f_w: 3, f_h: 4 } },
];

const ACCESS = [
  { fieldId: 'f_items', access: 'read_write' as const },
  { fieldId: 'f_code', access: 'read_write' as const },
  { fieldId: 'f_dims', access: 'read_write' as const },
  { fieldId: 'f_w', access: 'read_write' as const },
  { fieldId: 'f_h', access: 'read_write' as const },
];

describe('a record member repeated per row', () => {
  it('gives each painted record its own element id', () => {
    const result = compile(JSON.stringify(SOURCE));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
    const compiled = result.schema;
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_items: ROWS }}
        access={ACCESS}
        idPrefix="probe"
        idFactory={seededIdFactory(compiled.schemaId)}
        showErrors="touched"
      >
        <RenderedForm fields={compiled.fields} translate={(key) => key} />
      </FormProvider>,
    );
    const records = [...document.querySelectorAll<HTMLElement>('[data-record]')];
    expect(records).toHaveLength(2);
    // Each row's record is a different element and must therefore carry a different id; an id
    // repeated in one document resolves to the first row wherever it is named.
    const recordIds = records.map((element) => element.id);
    expect(new Set(recordIds).size).toBe(recordIds.length);
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });

  it('scopes repeated record ids and control IDREFs to their own row and form', () => {
    const result = compile(JSON.stringify(SOURCE));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
    const compiled = result.schema;
    render(
      <>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_items: ROWS }}
          access={ACCESS}
          idPrefix="form-a"
          idFactory={seededIdFactory('form-a')}
          showErrors="touched"
        >
          <RenderedForm fields={compiled.fields} translate={(key) => key} />
        </FormProvider>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_items: ROWS }}
          access={ACCESS}
          idPrefix="form-b"
          idFactory={seededIdFactory('form-b')}
          showErrors="touched"
        >
          <RenderedForm fields={compiled.fields} translate={(key) => key} />
        </FormProvider>
      </>,
    );

    const records = [...document.querySelectorAll<HTMLElement>('[data-record]')];
    expect(records).toHaveLength(4);
    expect(new Set(records.map((element) => element.id)).size).toBe(4);

    const allIds = [...document.querySelectorAll('[id]')].map((element) => element.id);
    expect(allIds.filter((id, index) => allIds.indexOf(id) !== index)).toEqual([]);

    for (const record of records) {
      const ownRow = record.closest('[data-row]');
      const ownForm = record.closest('[data-render-tree]');
      expect(ownRow).not.toBeNull();
      expect(ownForm).not.toBeNull();
      for (const element of record.querySelectorAll(
        '[for], [aria-labelledby], [aria-describedby]',
      )) {
        for (const attr of ['for', 'aria-labelledby', 'aria-describedby'] as const) {
          const value = element.getAttribute(attr);
          if (value === null) continue;
          for (const id of value.split(/\s+/u).filter((entry) => entry !== '')) {
            const target = document.getElementById(id);
            expect(target, `${attr}=${id}`).not.toBeNull();
            expect(target?.closest('[data-row]'), `${attr}=${id}`).toBe(ownRow);
            expect(target?.closest('[data-render-tree]'), `${attr}=${id}`).toBe(ownForm);
          }
        }
      }
    }
  });
});
