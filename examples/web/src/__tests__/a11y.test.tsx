// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FormProvider } from '@azx-pbc/axiom-react';
import type { CompiledSchema, CompiledMessage } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { clearHostState, openFixture } from './open-fixture';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The announced structure of the served page.
 *
 * Two facts the renderer's callers depend on: a container the artifact leaves untitled is not
 * announced as a heading (a group's `titleKey` is optional in the metaschema, so this is a
 * document an author may legally write), and a blocking reason is announced once rather than
 * twice when the host's own copy already names the field.
 */

afterEach(() => {
  cleanup();
  clearHostState();
});

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const UNTITLED: CompiledSchema = {
  schemaId: 's_untitled',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'l.a' }],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [
        {
          kind: 'group',
          columns: 2,
          children: [{ kind: 'field', fieldId: 'f_a', colSpan: 1 }],
        },
      ],
    },
  ],
  messages: { 'l.a': { en: message('A') }, 'l.section': { en: message('Section') } },
};

describe('a container the artifact leaves untitled', () => {
  it('paints no empty heading and names no region after one', () => {
    render(
      <FormProvider compiled={UNTITLED} initialValues={{ f_a: 'x' }}>
        <RenderedForm fields={UNTITLED.fields} translate={(key) => key} />
      </FormProvider>,
    );
    const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')];
    expect(headings.map((heading) => (heading.textContent ?? '').trim())).toEqual(['l.section']);

    // Every `aria-labelledby` in the page must resolve to element text a reader can hear.
    const referenced = [...document.querySelectorAll('[aria-labelledby]')].map(
      (element) => element.getAttribute('aria-labelledby') ?? '',
    );
    expect(referenced.length).toBeGreaterThan(0);
    for (const id of referenced) {
      expect(document.getElementById(id)?.textContent?.trim() ?? '').not.toBe('');
    }
    // The control itself is still painted under the untitled container.
    expect(screen.getByLabelText('l.a')).toBeDefined();
  });
});

describe('the announced summary of a refused submit', () => {
  it('names the missing field once', async () => {
    render(<App />);
    openFixture('signup');
    const name = screen.getByLabelText(/Full name/);
    fireEvent.change(name, { target: { value: '' } });
    fireEvent.blur(name);
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const summary = await screen.findByRole('alert');
    const items = [...summary.querySelectorAll('li')].map((item) => item.textContent ?? '');
    expect(items).toContain('Full name is required');
    expect(items.filter((item) => item.startsWith('Full name: Full name'))).toEqual([]);
  });

  it('links every announced reason to the element it names', async () => {
    render(<App />);
    openFixture('signup');
    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText(/Full name/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const summary = await screen.findByRole('alert');
    const links = [...summary.querySelectorAll('a')];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      const id = (link.getAttribute('href') ?? '').replace(/^#/, '');
      // A link that resolves is the whole point: the reader reaches the control from the summary.
      expect(id).not.toBe('');
      expect(document.getElementById(id)).not.toBeNull();
    }
  });

  it('describes the refused control by the element its failure renders into', async () => {
    render(<App />);
    openFixture('signup');
    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText(/Full name/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByRole('alert');
    const control = screen.getByLabelText(/Full name/);
    const describedBy = control.getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    // The IDREF resolves to the element carrying the failure, not to a ghost.
    const described = document.getElementById(String(describedBy));
    expect(described?.textContent).toContain('Full name is required');
    expect(control.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('a section the artifact declares collapsible', () => {
  const COLLAPSIBLE: CompiledSchema = {
    schemaId: 's_collapsible',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'l.a' }],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 2,
        collapsible: true,
        defaultExpanded: false,
        children: [{ kind: 'field', fieldId: 'f_a', colSpan: 1 }],
      },
    ],
    messages: { 'l.a': { en: message('A') }, 'l.section': { en: message('Section') } },
  };

  it('hides its body on first paint and shows it when the toggle is used', () => {
    render(
      <FormProvider compiled={COLLAPSIBLE} initialValues={{ f_a: 'x' }}>
        <RenderedForm fields={COLLAPSIBLE.fields} translate={(key) => key} />
      </FormProvider>,
    );
    // jsdom does not apply the UA rule `[hidden] { display: none }`, so the attribute alone would
    // pass while a browser shows the panel: this asserts the inline display that outranks it.
    const body = () => document.querySelector<HTMLElement>('[data-node] > div[id$=".children"]');
    expect(body()?.hidden).toBe(true);
    expect(body()?.style.display).toBe('none');

    fireEvent.click(screen.getByRole('button', { name: /l\.section|l\.show|show/i }));
    expect(body()?.hidden).toBe(false);
    expect(body()?.style.display).toBe('grid');
  });
});
