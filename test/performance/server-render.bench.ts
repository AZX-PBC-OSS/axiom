/**
 * Server rendering a mounted form, run by `pnpm bench` (`vitest bench`).
 *
 * `renderToStaticMarkup` runs the provider's first derive and walks the control tree, producing the
 * markup a server sends before hydration. It does **not** subscribe the bindings —
 * `useSyncExternalStore` takes its server snapshot and never runs a subscribe callback — so this
 * is the server-render cost alone, and `ssr.bench.ts` measures the client mount that does
 * subscribe. The two are separate numbers on purpose; a claim about subscriptions belongs to the
 * client lane.
 *
 * A DOM-free measurement is not a browser latency either. What this shows is whether the server
 * render's derive and tree walk changed shape.
 */
import { test } from 'vitest';
import { reportBench } from './bench-report.js';
import { REACT_CONTROL_COUNTS, mountForm } from './fixtures.js';

for (const controlCount of REACT_CONTROL_COUNTS) {
  test(`renderToStaticMarkup ${String(controlCount)} controls`, { timeout: 300_000 }, async ({
    bench,
  }) => {
    const result = await bench(`${String(controlCount)} controls`, () => {
      mountForm(controlCount);
    }).run({ iterations: 20 });
    reportBench(`renderToStaticMarkup ${String(controlCount)} controls`, result);
  });
}
