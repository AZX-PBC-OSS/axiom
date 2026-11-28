// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SsrForm } from './ssr-form.js';
import { FormStore } from '../../dist/form-store.js';

// React's own `act` reads this flag; Testing Library sets it around its calls, but the roots
// here are created and unmounted directly so the whole case must be an act environment.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * The server string, the browser's first render and a hydration replay must agree.
 *
 * React treats any difference between the string and the first client render as a hydration
 * mismatch, and recovers by discarding the server markup — which is a visible flash and, in a
 * form, a lost entry. So the three facts are asserted together: the client's fresh render
 * matches the server's string node for node and attribute for attribute, hydrating that string
 * reports nothing to the console, and hydrating commits no write. The keystroke case then proves the hydrated tree
 * keeps behaving like one the browser rendered itself.
 */

const roots: Root[] = [];

function container(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

function renderClient(props: Parameters<typeof SsrForm>[0] = {}): HTMLElement {
  const element = container();
  const root = createRoot(element);
  roots.push(root);
  act(() => {
    root.render(<SsrForm {...props} />);
  });
  return element;
}

function renderServer(props: Parameters<typeof SsrForm>[0] = {}): string {
  return renderToString(<SsrForm {...props} />);
}

function hydrate(markup: string, props: Parameters<typeof SsrForm>[0] = {}): HTMLElement {
  const element = container();
  element.innerHTML = markup;
  let root: Root | undefined;
  act(() => {
    root = hydrateRoot(element, <SsrForm {...props} />);
  });
  if (root === undefined) throw new Error('hydration produced no root');
  roots.push(root);
  return element;
}

type Shape =
  | string
  | {
      readonly tag: string;
      readonly attrs: readonly (readonly [string, string])[];
      readonly children: readonly Shape[];
    };

/**
 * The attributes an effect owns after a commit, not the render.
 *
 * An option page is loaded by a host after mount, so a client root reports `loading` where the
 * server string reports the idle state. React reconciles that as an update; it is not a
 * hydration mismatch, and comparing raw strings would call it one. Every other attribute and
 * every node is compared, including the element order and text.
 */
const EFFECT_OWNED_ATTRIBUTES = new Set(['data-loading', 'data-error']);

/**
 * The attributes whose rendered *state* is a property rather than an attribute.
 *
 * A server string writes `value="4"` and `selected=""`; the browser's first render sets the
 * same facts as properties, and React's hydration reconciles properties. Comparing the live
 * property against the parsed attribute compares what the user sees rather than which spelling
 * of it the DOM happens to serialise.
 */
const STATE_ATTRIBUTES = new Set(['value', 'selected', 'checked']);

/** One DOM subtree as comparable data, with attribute order normalised. */
function shapeOf(node: Node): Shape | undefined {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? '';
  if (node.nodeType !== Node.ELEMENT_NODE) return undefined;
  const element = node as Element;
  const attrs: [string, string][] = [...element.attributes]
    .filter(
      (attribute) =>
        !EFFECT_OWNED_ATTRIBUTES.has(attribute.name) && !STATE_ATTRIBUTES.has(attribute.name),
    )
    .map((attribute) => [attribute.name, attribute.value]);
  if (element instanceof HTMLInputElement) {
    attrs.push(['value', element.value]);
    if (element.type === 'checkbox' || element.type === 'radio') {
      attrs.push(['checked', String(element.checked)]);
    }
  } else if (element instanceof HTMLSelectElement) {
    attrs.push(['value', element.value]);
  }
  attrs.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  const children = [...element.childNodes]
    .map(shapeOf)
    .filter((child): child is Shape => child !== undefined);
  return { tag: element.tagName.toLowerCase(), attrs, children };
}

function shapeOfHtml(markup: string): Shape | undefined {
  const host = document.createElement('div');
  host.innerHTML = markup;
  return shapeOf(host);
}

function parsedShape(markup: string): Shape {
  const shape = shapeOfHtml(markup);
  if (shape === undefined) throw new Error('the server string parsed to no element');
  return shape;
}

function inputIn(element: HTMLElement, fieldId: string): HTMLInputElement {
  const input = element.querySelector<HTMLInputElement>(`[data-control="${fieldId}"] input`);
  if (input === null) throw new Error(`no input for ${fieldId}`);
  return input;
}

function controlShape(element: HTMLElement, fieldId: string): Shape {
  const control = element.querySelector(`[data-control="${fieldId}"]`);
  if (control === null) throw new Error(`no control for ${fieldId}`);
  const shape = shapeOf(control);
  if (shape === undefined) throw new Error(`no shape for ${fieldId}`);
  return shape;
}

function stateAttribute(element: HTMLElement, attribute: string): string {
  return element.querySelector(`dd[${attribute}]`)?.getAttribute(attribute) ?? '';
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => {
      root.unmount();
    });
  }
  document.body.replaceChildren();
});

describe('a server-rendered form in the browser', () => {
  it("matches the browser's first render for the same values", () => {
    const serverHtml = renderServer();
    const client = renderClient();

    expect(shapeOf(client)).toStrictEqual(parsedShape(serverHtml));
    // The values the record starts with are on both sides.
    expect(inputIn(client, 'f_line').value).toBe('4');
    expect(inputIn(client, 'f_other').value).toBe('note');
  });

  it('hydrates the string without a mismatch and commits no write', () => {
    const errorSpy = vi.spyOn(console, 'error');
    const warnSpy = vi.spyOn(console, 'warn');
    // The witness: `preview` runs during render, so these spies are on the class the provider
    // constructs. `write` is the single private door every value, null and remove operation
    // reaches, so a commit during hydration would pass through it.
    const preview = vi.spyOn(FormStore.prototype, 'preview');
    const internals = FormStore.prototype as unknown as {
      write: (...args: readonly unknown[]) => void;
      structural: (...args: readonly unknown[]) => void;
    };
    const write = vi.spyOn(internals, 'write');
    const structural = vi.spyOn(internals, 'structural');

    const serverHtml = renderServer();
    const hydrated = hydrate(serverHtml);

    // React reports a mismatch through `console.error`; a clean replay says nothing.
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
    // The markup survived the replay, so the browser adopted the server's tree rather than
    // discarding it and re-rendering.
    expect(shapeOf(hydrated)).toStrictEqual(parsedShape(serverHtml));
    expect(preview).toHaveBeenCalled();
    // The two write doors: a value write and a structural array mutation.
    expect(write).not.toHaveBeenCalled();
    expect(structural).not.toHaveBeenCalled();
    // The value and its baseline are the ones the server delivered.
    expect(inputIn(hydrated, 'f_line').value).toBe('4');
    expect(stateAttribute(hydrated, 'data-dirty')).toBe('false');
  });

  it('takes a keystroke after hydration exactly as a client-rendered form does', () => {
    const serverHtml = renderServer();
    const hydrated = hydrate(serverHtml);
    const client = renderClient();

    act(() => {
      fireEvent.change(inputIn(hydrated, 'f_line'), { target: { value: '5' } });
    });
    act(() => {
      fireEvent.change(inputIn(client, 'f_line'), { target: { value: '5' } });
    });

    expect(inputIn(hydrated, 'f_line').value).toBe('5');
    expect(inputIn(hydrated, 'f_line').value).toBe(inputIn(client, 'f_line').value);
    expect(controlShape(hydrated, 'f_line')).toStrictEqual(controlShape(client, 'f_line'));
    expect(stateAttribute(hydrated, 'data-dirty')).toBe('true');
    expect(stateAttribute(hydrated, 'data-dirty')).toBe(stateAttribute(client, 'data-dirty'));
    expect(stateAttribute(hydrated, 'data-valid')).toBe(stateAttribute(client, 'data-valid'));
    expect(hydrated.querySelector('[data-gate]')?.textContent).toBe(
      client.querySelector('[data-gate]')?.textContent,
    );
  });
});
