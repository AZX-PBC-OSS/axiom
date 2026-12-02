// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterAll, afterEach, expect, it, vi } from 'vitest';

const renderCounts = new Map<string, number>();

// Instrument the real control at the module `render/dom` imports it from, not at the package
// index: `RenderedForm` renders `Control` from `../controls` internally, so a mock of the index
// export never sees a render and every count below would be zero. A wrapper render is a
// *parent-driven* render: a subscription inside the control repaints the control without
// reaching this wrapper, which is exactly the distinction the isolation contract is about.
// A worker keeps one mock registry across files when isolation is off. Resetting the module
// graph around `doMock` keeps earlier cached modules from shadowing the mock and hands the real
// module to whatever runs next.
afterAll(() => {
  vi.doUnmock('../../../../packages/web/dist/controls.js');
  vi.resetModules();
});

vi.resetModules();
vi.doMock('../../../../packages/web/dist/controls.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../packages/web/dist/controls.js')>();
  const RealControl = actual.Control;
  function CountingControl(props: Parameters<typeof RealControl>[0]): ReactElement {
    const key = `${props.node.fieldId}@${String(props.rowKey)}`;
    renderCounts.set(key, (renderCounts.get(key) ?? 0) + 1);
    return <RealControl {...props} />;
  }
  return { ...actual, Control: CountingControl };
});

const { App } = await import('../App');
// The same module graph `App` runs in: `clearHostState` must forget submissions from the
// `rememberedSubmissions` map this graph writes, not the one cached before `resetModules`.
const { clearHostState, openFixture } = await import('./open-fixture');

afterEach(() => {
  cleanup();
  renderCounts.clear();
  clearHostState();
});

const goToStep = (label: string): void => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const target = [...document.querySelectorAll<HTMLElement>('[data-stepper-step]')].find(
      (candidate) => (candidate.textContent ?? '').includes(label),
    );
    if (target === undefined) throw new Error(`no ${label} step`);
    if (target.dataset['stepState'] === 'current') return;
    if (target.tagName === 'BUTTON') {
      fireEvent.click(target);
      return;
    }
    const next = document.querySelector<HTMLElement>('[data-wizard-next]');
    if (next === null) throw new Error(`no Next control to reach ${label}`);
    fireEvent.click(next);
  }
  throw new Error(`the wizard could not reach ${label}`);
};

const inputFor = (binding: string): HTMLInputElement => {
  const input = document.querySelector(`[data-binding="${binding}"] input`);
  if (!(input instanceof HTMLInputElement)) throw new Error(`no ${binding} input`);
  return input;
};

/**
 * A keystroke repaints its own binding and nothing else.
 *
 * Two observations make the claim falsifiable. The edited binding repaints through its own
 * subscription — the validate failure appears, which only a render of that control can produce —
 * and no control is re-rendered from above, which a summary-driven tree rebuild would do to every
 * one of them.
 */
it('repaints the edited binding without re-rendering the form', () => {
  render(<App />);
  openFixture('signup');
  // The wrapper is the instrument; if the mock stopped matching the module the application
  // imports, every count below would be zero and "no parent-driven render" would be vacuous.
  expect(renderCounts.size, 'the instrumented control never rendered').toBeGreaterThan(0);
  renderCounts.clear();

  fireEvent.change(inputFor('f_email'), { target: { value: 'not-an-email' } });

  expect(document.querySelector('[data-binding="f_email"]')?.textContent).toContain(
    'Enter an email address like name@example.com.',
  );
  expect([...renderCounts.keys()]).toEqual([]);
});

/** One row's value edit must not reach its siblings, and must survive a remount. */
it('keeps a sibling row out of one measure edit', () => {
  render(<App />);
  openFixture('home-inspection');
  goToStep('Safety checks');
  goToStep('Measures');
  // Prove the wrapper counted the rows before an empty map is read as isolation.
  expect(renderCounts.size, 'the instrumented control never rendered').toBeGreaterThan(0);
  renderCounts.clear();

  fireEvent.change(inputFor('f_measure_value'), { target: { value: '13.5' } });
  fireEvent.blur(inputFor('f_measure_value'));

  // No parent-driven render at all: not the edited row, not its sibling.
  expect([...renderCounts.keys()].filter((key) => key.endsWith('@garage'))).toEqual([]);
  expect([...renderCounts.keys()]).toEqual([]);

  // The edit landed: the row it belongs to reads it back after the list is rebuilt.
  goToStep('Safety checks');
  goToStep('Measures');
  expect(inputFor('f_measure_value').value).toBe('13.5');
});
