// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { RenderedForm } from '@azx-pbc/axiom-web';
import { admittedControls, mountChoice, mountControl, schemaFor } from './control-harness.js';
import { message } from './compiled-message.js';

afterEach(cleanup);

/**
 * Every IDREF a control emits resolves inside the tree that emits it.
 *
 * `aria-describedby`, `aria-errormessage`, `aria-labelledby` and `aria-controls` are promises the
 * markup makes to assistive technology. axe checks `aria-describedby` only partially and does not
 * check `aria-controls` at all, so a control can point at an element it does not render and the
 * automated gate stays green: a screen reader then reads nothing, or reads whatever later takes
 * that id. The invariant is cheap and total, so it runs over every admitted control.
 */

const IDREF_ATTRIBUTES = [
  'aria-describedby',
  'aria-errormessage',
  'aria-labelledby',
  'aria-controls',
] as const;

/** Every id an element inside `root` declares, as a set. */
function declaredIds(root: HTMLElement): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const element of root.querySelectorAll('[id]')) {
    const id = element.getAttribute('id');
    if (id !== null && id !== '') ids.add(id);
  }
  return ids;
}

/** Every IDREF one element states, split on whitespace as the ARIA attribute grammar says. */
function idrefsOf(element: Element, attribute: string): readonly string[] {
  const value = element.getAttribute(attribute);
  if (value === null) return [];
  return value.split(/\s+/u).filter((entry) => entry !== '');
}

describe('every control keeps every IDREF it states', () => {
  it.each([...admittedControls()])('%s points only at elements it renders', (control, fixture) => {
    // A rule makes the error relation conditional even though its live region stays mounted: the
    // control states `errorId` only when the failure is painted.
    const schema = schemaFor(control, fixture, {
      rules: [
        {
          ruleId: 'r_idref_check',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_value',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.idref_check',
          expr: {
            kind: 'compare',
            op: '!=',
            args: [
              { kind: 'path', path: 'f_value' },
              { kind: 'literal', domain: 'string', value: 'never-this' },
            ],
          },
        },
      ],
    });
    // `submit` paints no failure until an attempt. The live region stays mounted, so an error
    // relation is no longer a dangling IDREF; the reveal-policy absence assertion lives in the
    // media IDREF suite, while this sweep checks every id the control actually states.
    const { container } = mountControl(control, fixture, { schema, showErrors: 'submit' });
    const ids = declaredIds(container);
    const dangling: string[] = [];
    for (const element of container.querySelectorAll('*')) {
      for (const attribute of IDREF_ATTRIBUTES) {
        for (const idref of idrefsOf(element, attribute)) {
          if (!ids.has(idref)) dangling.push(`${attribute}="${idref}"`);
        }
      }
    }
    expect(dangling).toEqual([]);
  });

  it('is checked against a schema whose failure is not painted', () => {
    // The negative case: a rule exists and the control is untouched, so no control is marked
    // invalid. The sweep above therefore runs against a tree whose failure is still unrevealed.
    const schema = schemaFor('text', { primitive: 'string' }, {});
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_value: null }}
        access={[{ fieldId: 'f_value', access: 'read_write' }]}
        showErrors="submit"
        idPrefix="idref"
        idFactory={seededIdFactory('idref')}
      >
        <RenderedForm fields={schema.fields} translate={(key) => key} />
      </FormProvider>,
    );
    expect(container.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
  });

  it('names the reason an option states from its own name, and the failure the field states', () => {
    // The choice list is the one place a control names an element it built per option: the
    // sentence explaining why a code may not be chosen. The sentence is part of the option's
    // name, so an IDREF that names nothing would leave a reader with a refusal and no words for
    // it; the audit runs over that tree.
    const { container } = mountChoice({
      initialValues: { f_cpu: 'r24' },
      rules: [
        {
          ruleId: 'r_ram_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_ram',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
    });
    const options = [...container.querySelectorAll('[role="option"]')];
    expect(options.filter((option) => option.getAttribute('aria-disabled') === 'true')).not.toEqual(
      [],
    );
    const reasoned = options.filter(
      (option) => option.querySelector('[data-option-reason]') !== null,
    );
    expect(reasoned).not.toEqual([]);
    for (const option of reasoned) {
      const reason = option.querySelector('[data-option-reason]');
      const labelledBy = (option.getAttribute('aria-labelledby') ?? '').split(' ');
      expect(reason?.id).toBeDefined();
      expect(labelledBy).toContain(reason?.id);
    }

    const ids = declaredIds(container);
    const dangling: string[] = [];
    for (const element of container.querySelectorAll('*')) {
      for (const attribute of IDREF_ATTRIBUTES) {
        for (const idref of idrefsOf(element, attribute)) {
          if (!ids.has(idref)) dangling.push(`${attribute}="${idref}"`);
        }
      }
    }
    expect(dangling).toEqual([]);
  });
});

/** The document two sessions and one repeated record member are painted from. */
const ROW_DOCUMENT: CompiledSchema = {
  schemaId: 'idref_row_identity',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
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
      rowKey: { mode: 'assigned' },
      labelKey: 'l.lines',
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'l.code' },
        {
          fieldId: 'f_dims',
          primitive: 'record',
          labelKey: 'l.dims',
          fields: [
            { fieldId: 'f_w', primitive: 'integer', control: 'integer', labelKey: 'l.dims' },
            { fieldId: 'f_h', primitive: 'integer', control: 'integer', labelKey: 'l.dims' },
          ],
        },
      ],
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_name', colSpan: 1 },
        { kind: 'field', fieldId: 'f_lines', colSpan: 1 },
      ],
    },
  ],
  messages: Object.fromEntries(
    ['l.section', 'l.name', 'l.help', 'l.lines', 'l.code', 'l.dims'].map((key) => [
      key,
      { en: message(key) },
    ]),
  ),
  locales: ['en'],
  defaultLocale: 'en',
};

const ROW_ACCESS = [
  { fieldId: 'f_name', access: 'read_write' as const },
  { fieldId: 'f_lines', access: 'read_write' as const },
  { fieldId: 'f_code', access: 'read_write' as const },
  { fieldId: 'f_dims', access: 'read_write' as const },
  { fieldId: 'f_w', access: 'read_write' as const },
  { fieldId: 'f_h', access: 'read_write' as const },
];

const ROW_VALUES: Readonly<Record<string, WireValue>> = {
  f_name: 'Ada',
  f_lines: [
    { f_code: 'A', f_dims: { f_w: 1, f_h: 2 } },
    { f_code: 'B', f_dims: { f_w: 3, f_h: 4 } },
  ],
};

/** One session over the row document, with the id factory the case names. */
function mountRowDocument(prefix: string): HTMLElement {
  const { container } = render(
    <FormProvider
      compiled={ROW_DOCUMENT}
      initialValues={ROW_VALUES}
      access={ROW_ACCESS}
      idPrefix={prefix}
      idFactory={seededIdFactory(prefix)}
      showErrors="touched"
    >
      <RenderedForm fields={ROW_DOCUMENT.fields} translate={(key) => key} />
    </FormProvider>,
  );
  return container;
}

/** Every id the document declares, and every IDREF it states, as one sweep. */
function idrefsResolve(root: ParentNode): readonly string[] {
  const ids = new Set<string>();
  for (const element of root.querySelectorAll('[id]')) {
    const id = element.getAttribute('id');
    if (id !== null && id !== '') ids.add(id);
  }
  const broken: string[] = [];
  for (const element of root.querySelectorAll(
    '[for], [aria-describedby], [aria-labelledby], [aria-controls], [aria-errormessage]',
  )) {
    for (const attribute of ['for', ...IDREF_ATTRIBUTES] as const) {
      for (const idref of idrefsOf(element, attribute)) {
        if (!ids.has(idref)) broken.push(`${attribute}="${idref}"`);
      }
    }
  }
  return broken;
}

describe('one artifact painted twice on one page', () => {
  it('declares no id twice and resolves every IDREF it states', () => {
    mountRowDocument('one');
    mountRowDocument('two');

    const seen = new Map<string, number>();
    for (const element of document.body.querySelectorAll('[id]')) {
      const id = element.getAttribute('id') ?? '';
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
    const repeated = [...seen.entries()].filter(([, count]) => count > 1).map(([id]) => id);
    expect(repeated).toEqual([]);
    expect(idrefsResolve(document.body)).toEqual([]);
  });

  it('scopes a repeated record member and its IDREFs to its own row and form', () => {
    const first = mountRowDocument('form-a');
    mountRowDocument('form-b');

    const records = [...document.querySelectorAll<HTMLElement>('[data-record]')];
    expect(records).toHaveLength(4);
    // Ids a reader can see in a DOM dump must be unique per row: a repeated id resolves to the
    // first row wherever it is named.
    expect(new Set(records.map((record) => record.id)).size).toBe(4);

    for (const record of records) {
      const ownRow = record.closest('[data-row]');
      const ownForm = record.closest('[data-render-tree]');
      expect(ownRow).not.toBeNull();
      expect(ownForm).not.toBeNull();
      for (const element of record.querySelectorAll(
        '[for], [aria-labelledby], [aria-describedby]',
      )) {
        for (const attribute of ['for', 'aria-labelledby', 'aria-describedby'] as const) {
          for (const idref of idrefsOf(element, attribute)) {
            const target = document.getElementById(idref);
            expect(target, `${attribute}="${idref}"`).not.toBeNull();
            expect(target?.closest('[data-row]'), `${attribute}="${idref}"`).toBe(ownRow);
            expect(target?.closest('[data-render-tree]'), `${attribute}="${idref}"`).toBe(ownForm);
          }
        }
      }
    }
    expect(first.querySelectorAll('[id]').length).toBeGreaterThan(0);
  });
});

describe('a row control’s label', () => {
  it('names its own row’s control, once, for every painted row', () => {
    mountRowDocument('labels');
    const relations = [
      ...document.querySelectorAll<HTMLElement>('[data-records] [data-row] input'),
    ].map((input) => ({
      input,
      labels: [...document.querySelectorAll(`label[for="${input.id}"]`)],
    }));
    expect(relations.length).toBeGreaterThan(0);
    for (const { input, labels } of relations) {
      expect(input.id).not.toBe('');
      expect(labels, `${input.id} is named ${String(labels.length)} times`).toHaveLength(1);
      // The label that names this control belongs to this row, not to the first one painted.
      expect(labels[0]?.closest('[data-row]')).toBe(input.closest('[data-row]'));
    }
  });
});
