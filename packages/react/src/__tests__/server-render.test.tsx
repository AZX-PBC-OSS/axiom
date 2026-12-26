// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
// Type-only: erased at compile time, so importing it does not evaluate the fixture before the
// DOM globals are removed.
import type { CountedLoader, SsrFormProps } from './ssr-form.js';

/**
 * A host may render a form on the server and hydrate it.
 *
 * This case runs in the `node` environment, deletes every DOM global before the package's
 * module graph is evaluated, and then renders the whole control set to a string. It is the
 * proof that no component reads `window`, `document`, `matchMedia`, `localStorage` or
 * `requestAnimationFrame` during render or module init, and that every exported hook has a
 * server answer.
 *
 * The comparison against a browser's first render lives beside the hydration case
 * (`hydration.test.tsx`), which is the only place a DOM exists to compare with.
 */

const DOM_GLOBALS = ['window', 'document', 'matchMedia', 'localStorage', 'requestAnimationFrame'];

/**
 * A hang guard for evaluating a module graph, never a latency budget.
 *
 * The first `import` of `react-dom/server` and the fixture's hole graph compiles dozens of
 * modules; under a fully loaded pool that is an O(modules) cost the default 10 s hook budget
 * does not describe. It is stated on the hook, not raised globally, so an ordinary unit test
 * that takes ten seconds still fails.
 */
const MODULE_LOAD_HANG_GUARD_MS = 30_000;

type Removed = readonly [name: string, descriptor: PropertyDescriptor];

const removed: Removed[] = [];
let server: typeof import('react-dom/server');
let fixture: typeof import('./ssr-form.js');
let storeModule: typeof import('../../dist/form-store.js');

/**
 * Removes the host globals and records exactly what was there.
 *
 * Restoration is symmetric with this function: whatever the environment installed is put back,
 * and nothing the file did not remove is invented on the way out. The `try` in `beforeAll` is what
 * makes that true even when a module import throws: a worker that kept the deletion after a failed
 * hook would hand the next file a `globalThis` it never asked for.
 */
function removeDomGlobals(): void {
  for (const name of DOM_GLOBALS) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    if (descriptor !== undefined) removed.push([name, descriptor]);
    Reflect.deleteProperty(globalThis, name);
    expect(Reflect.has(globalThis, name), `${name} is still readable`).toBe(false);
  }
}

function restoreDomGlobals(): void {
  for (const [name, descriptor] of removed) {
    Object.defineProperty(globalThis, name, descriptor);
  }
  removed.length = 0;
}

beforeAll(async () => {
  removeDomGlobals();
  try {
    // Every module below is imported after the globals are gone, so module initialisation is part
    // of the proof and not a step that happened before it.
    server = await import('react-dom/server');
    fixture = await import('./ssr-form.js');
    storeModule = await import('../../dist/form-store.js');
  } catch (error) {
    restoreDomGlobals();
    throw error;
  }
}, MODULE_LOAD_HANG_GUARD_MS);

afterEach(() => {
  // A render or an effect that installed a host global would be the same leak in the other
  // direction. It is checked per case, so the case that did it is the one reported. This
  // throws rather than uses `expect`, because the lint gate rightly requires an assertion to
  // belong to a test and a hook is not one.
  const leaked = DOM_GLOBALS.filter((name) => Reflect.has(globalThis, name));
  if (leaked.length > 0) {
    throw new Error(`the case installed or left behind a host global: ${leaked.join(', ')}`);
  }
});

afterAll(restoreDomGlobals);

/** Props whose three option sources are one loader this case owns and can count. */
function countedOptionSources(loader: CountedLoader): NonNullable<SsrFormProps['optionSources']> {
  return { s_choice: loader.source, s_slots: loader.source, s_row_choice: loader.source };
}

describe('a server render with no DOM globals', () => {
  it('renders the full control set to a string and reads no host API', () => {
    const errorSpy = vi.spyOn(console, 'error');
    const warnSpy = vi.spyOn(console, 'warn');
    // The counter belongs to this case, so a client render in another case cannot move it.
    const loader = fixture.countedLoader();

    const html = server.renderToString(
      <fixture.SsrForm optionSources={countedOptionSources(loader)} />,
    );

    expect(html).toContain('data-form="ssr-control-set"');
    // Every scalar control, the array rows, the buffered decimal and both host-loaded pickers.
    for (const fieldId of [
      'f_line',
      'f_count',
      'f_price',
      'f_phone',
      'f_date',
      'f_kind',
      'f_choice',
      'f_other',
      'f_tags',
      'f_slot',
    ]) {
      expect(html).toContain(`data-control="${fieldId}"`);
    }
    expect(html).toContain('data-array="f_rows" data-rows="20"');
    expect(html).toContain('data-buffer="f_amount"');
    expect(html).toContain('data-options="f_choice"');
    expect(html).toContain('data-options="f_slot"');
    // The chrome channels: layout, section, wizard, gate, form state and the error summary.
    expect(html).toContain('data-layout="section,section,summary_card,wizard"');
    expect(html).toContain('data-step="w_one"');
    expect(html).toContain('data-gate="g_line"');
    expect(html).toContain('data-summary="2">error_summary</dd>');
    // The publish snapshot is defined on the server: sequence 0 and the empty trace.
    expect(html).toContain('data-publish="0" data-publish-record-changed="false"');
    // The values the record starts with are the values the string carries.
    expect(html).toContain('value="4"');
    expect(html).toContain('value="note"');

    // An effect that loaded options or subscribed to the store would have run here.
    expect(loader.count()).toBe(0);
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });

  it('subscribes nothing and mounts nothing before the commit phase', () => {
    // The witness: `preview` runs during render, so a spy on it proves this prototype is the
    // class the provider under test constructed. Without it, the zeros below could be a spy on
    // a module instance React never used.
    const preview = vi.spyOn(storeModule.FormStore.prototype, 'preview');
    const subscribe = vi.spyOn(storeModule.FormStore.prototype, 'subscribe');
    const subscribeArray = vi.spyOn(storeModule.FormStore.prototype, 'subscribeArray');
    const subscribeForm = vi.spyOn(storeModule.FormStore.prototype, 'subscribeForm');
    const subscribeLayout = vi.spyOn(storeModule.FormStore.prototype, 'subscribeLayout');
    const subscribePublish = vi.spyOn(storeModule.FormStore.prototype, 'subscribePublish');
    const observe = vi.spyOn(storeModule.FormStore.prototype, 'observePublishes');
    const mount = vi.spyOn(storeModule.FormStore.prototype, 'mount');
    const retain = vi.spyOn(storeModule.FormStore.prototype, 'retainOptions');
    const publish = vi.spyOn(storeModule.FormStore.prototype, 'publish');

    server.renderToString(<fixture.SsrForm />);

    expect(preview).toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(subscribeArray).not.toHaveBeenCalled();
    expect(subscribeForm).not.toHaveBeenCalled();
    expect(subscribeLayout).not.toHaveBeenCalled();
    expect(subscribePublish).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
    expect(mount).not.toHaveBeenCalled();
    expect(retain).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('produces the same markup on a second render', () => {
    const first = server.renderToString(<fixture.SsrForm />);
    const second = server.renderToString(<fixture.SsrForm />);
    expect(first).toBe(second);
  });

  /**
   * The order-independence check.
   *
   * `hydration.test.tsx` renders the same tree in a DOM, which exercises the option loaders. If
   * the fixture kept its request count at module scope, that earlier file (or an earlier case in
   * this one) would decide what the next server render's "started no request" assertion means.
   * Running the two halves in this order — exercise a loader, then render with a fresh one —
   * proves the claim does not depend on the graph's history.
   */
  it('starts no request after a loader was exercised earlier in the same graph', async () => {
    const warm = fixture.countedLoader();
    await warm.source();
    expect(warm.count()).toBe(1);

    const fresh = fixture.countedLoader();
    server.renderToString(<fixture.SsrForm optionSources={countedOptionSources(fresh)} />);
    expect(fresh.count()).toBe(0);
  });
});
