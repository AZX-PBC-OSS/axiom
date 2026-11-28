// @vitest-environment jsdom
import { FormProvider } from '@azx-pbc/axiom-react';
import type { RenderNode } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { LayoutTree, RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The heading outline and the session-scoped structural ids.
 *
 * The render tree starts at heading level 2, because the page owns the h1. A section is one
 * level below its parent container, a group one below that, and the two node kinds that carry no
 * level (SOP text and a summary card) take the level of the container they sit in. Two forms
 * over one artifact is a documented scenario, so every section, step, summary and records id is
 * prefixed with the provider's own id prefix; without that the second form's `aria-labelledby`
 * resolves to the first form's heading.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const MESSAGES = {
  'l.section': { en: message('Section') },
  'l.outer': { en: message('Outer group') },
  'l.inner': { en: message('Inner group') },
  'l.sop': { en: message('Procedure') },
  'l.summary': { en: message('Summary') },
  'l.field': { en: message('Note') },
};

const NESTED: CompiledSchema = {
  schemaId: 'theme_heading_outline',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.field' }],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [
        {
          kind: 'group',
          titleKey: 'l.outer',
          columns: 1,
          children: [
            {
              kind: 'group',
              titleKey: 'l.inner',
              columns: 1,
              children: [
                { kind: 'sop_block', titleKey: 'l.sop' },
                { kind: 'summary_card', titleKey: 'l.summary' },
                { kind: 'field', fieldId: 'f_note', colSpan: 1 },
              ],
            },
          ],
        },
      ],
    },
  ],
  messages: MESSAGES,
};

function rendered(prefix: string): ReactElement {
  return (
    <FormProvider compiled={NESTED} initialValues={{ f_note: '' }} idPrefix={prefix}>
      <RenderedForm fields={NESTED.fields} translate={(key) => key} />
    </FormProvider>
  );
}

describe('the heading outline', () => {
  it('descends one level per container and never skips a level', () => {
    render(
      <>
        <h1>Page</h1>
        {rendered('outline')}
      </>,
    );

    const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) =>
      Number(heading.tagName.slice(1)),
    );
    // The outline descends one level per container and never skips one. The SOP block and the
    // summary card are siblings in the inner group, so both say h5.
    expect(levels[0]).toBe(1);
    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index] ?? 0).toBeLessThanOrEqual((levels[index - 1] ?? 0) + 1);
    }
    expect(Math.max(...levels)).toBe(5);
    // One page title, and the form itself starts at h2.
    expect(levels.filter((level) => level === 1)).toHaveLength(1);
    expect(levels.filter((level) => level === 2)).toHaveLength(1);
  });

  it('resolves every aria-labelledby inside its own form', () => {
    render(rendered('relations'));
    const labels = [...document.querySelectorAll('[aria-labelledby]')].flatMap((element) =>
      (element.getAttribute('aria-labelledby') ?? '').split(' ').filter((id) => id !== ''),
    );
    expect(labels.length).toBeGreaterThan(0);
    for (const id of labels) expect(document.getElementById(id), id).not.toBeNull();
  });

  it('keeps the structural ids of two providers over one artifact distinct', () => {
    render(
      <>
        {rendered('form-a')}
        {rendered('form-b')}
      </>,
    );
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);

    for (const element of document.querySelectorAll('[aria-labelledby]')) {
      for (const id of (element.getAttribute('aria-labelledby') ?? '').split(' ')) {
        if (id === '') continue;
        const target = document.getElementById(id);
        expect(target, id).not.toBeNull();
        // The target belongs to the same provider as the element that names it.
        const owner = element.closest('[data-render-tree]');
        expect(target?.closest('[data-render-tree]')).toBe(owner);
      }
    }
  });

  it('paints the heading level each render node states instead of recomputing depth', () => {
    const customNodes: readonly RenderNode[] = [
      {
        kind: 'section',
        nodeId: 'sec_a',
        title: 'Section at 3',
        level: 3,
        columns: 1,
        collapsible: false,
        children: [
          {
            kind: 'group',
            nodeId: 'grp_a',
            title: 'Group at 5',
            level: 5,
            columns: 1,
            collapsible: false,
            children: [
              { kind: 'heading', nodeId: 'hdg_a', level: 4, title: 'Heading at 4' },
              { kind: 'sop_block', nodeId: 'sop_a', level: 6, title: 'Procedure at 6' },
              {
                kind: 'summary_card',
                nodeId: 'sum_a',
                level: 6,
                title: 'Summary at 6',
                readouts: [],
                fields: [],
              },
            ],
          },
        ],
      },
      {
        kind: 'wizard',
        nodeId: 'wiz_a',
        children: [
          {
            kind: 'step',
            nodeId: 'step_a',
            stepId: 's1',
            title: 'Step at 4',
            level: 4,
            columns: 1,
            children: [],
          },
        ],
      },
    ];
    render(
      <FormProvider compiled={NESTED} initialValues={{ f_note: '' }} idPrefix="levels">
        <LayoutTree
          nodes={customNodes}
          translate={(key) => key}
          layout={{
            section: ({ node, level, children }) => (
              <div data-slot-node={node.nodeId} data-slot-level={String(level)}>
                {children}
              </div>
            ),
            sop_block: ({ node, level, children }) => (
              <div data-slot-node={node.nodeId} data-slot-level={String(level)}>
                {children}
              </div>
            ),
          }}
        />
      </FormProvider>,
    );

    const painted = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((element) => ({
      tag: element.tagName,
      text: element.textContent,
    }));
    expect(painted).toEqual([
      { tag: 'H3', text: 'Section at 3' },
      { tag: 'H5', text: 'Group at 5' },
      { tag: 'H4', text: 'Heading at 4' },
      { tag: 'H6', text: 'Procedure at 6' },
      { tag: 'H6', text: 'Summary at 6' },
      { tag: 'H4', text: 'Step at 4' },
    ]);
    const slotLevels = [...document.querySelectorAll('[data-slot-node]')].map((element) => ({
      nodeId: element.getAttribute('data-slot-node'),
      level: Number(element.getAttribute('data-slot-level')),
    }));
    expect(slotLevels).toEqual([
      { nodeId: 'sec_a', level: 3 },
      { nodeId: 'sop_a', level: 6 },
    ]);
  });
});
