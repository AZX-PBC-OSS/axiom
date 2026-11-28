// @vitest-environment jsdom
import { FormProvider } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A record inside a record is a valid artifact and must not throw inside a render.
 *
 * The compiler and runtime admit a container member that is itself a container. The render tree
 * used to refuse it (`controlNode` threw), which is the one failure neither the artifact nor the
 * host can recover from. The tree now recurses, and this test paints the deepest field so the
 * recursion is proved by a leaf a reader can type into, not by a node shape alone.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const DOCUMENT: CompiledSchema = {
  schemaId: 'theme_nested_container',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_outer',
      primitive: 'record',
      labelKey: 'l.outer',
      fields: [
        {
          fieldId: 'f_inner',
          primitive: 'record',
          labelKey: 'l.inner',
          fields: [
            {
              fieldId: 'f_deep_note',
              primitive: 'string',
              control: 'text',
              labelKey: 'l.note',
            },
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
        {
          kind: 'group',
          titleKey: 'l.group',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_outer', colSpan: 1 }],
        },
      ],
    },
  ],
  messages: {
    'l.outer': { en: message('Outer record') },
    'l.inner': { en: message('Inner record') },
    'l.note': { en: message('Deep note') },
    'l.section': { en: message('Section') },
    'l.group': { en: message('Group') },
  },
};

const ACCESS = [
  { fieldId: 'f_outer', access: 'read_write' as const },
  { fieldId: 'f_inner', access: 'read_write' as const },
  { fieldId: 'f_deep_note', access: 'read_write' as const },
];

describe('a nested container', () => {
  it('renders the inner fields with session ids and no skipped heading', () => {
    render(
      <>
        <h1>Page</h1>
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_outer: { f_inner: { f_deep_note: 'nested' } } }}
          access={ACCESS}
          idPrefix="nested"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
        </FormProvider>
      </>,
    );

    const inner = document.querySelector('[data-binding="f_deep_note"] input');
    if (!(inner instanceof HTMLInputElement)) throw new Error('the deep note did not paint');
    expect(inner.value).toBe('nested');
    expect(inner.id.startsWith('nested-')).toBe(true);

    const innerRecord = document.querySelector('[data-record="f_inner"]');
    expect(innerRecord?.id).toBe('nested-f_inner');
    expect(document.querySelector('[data-record="f_outer"]')?.id).toBe('nested-f_outer');

    const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) =>
      Number(heading.tagName.slice(1)),
    );
    expect(levels).toEqual([1, 2, 3]);
    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index] ?? 0).toBeLessThanOrEqual((levels[index - 1] ?? 0) + 1);
    }
  });
});
