// @vitest-environment jsdom

/**
 * Mounting a form on the client, run by `pnpm bench` (`vitest bench`).
 *
 * The former version of this file used `renderToStaticMarkup` and claimed it "subscribes every
 * binding". It does not: `useSyncExternalStore` takes its server snapshot there and never runs a
 * subscribe callback, so the claim was false. This bench mounts the same tree into a client root,
 * which registers every subscription, commits the first derive and mutates the DOM. It excludes
 * style, layout and paint, as a jsdom root does not perform them.
 *
 * A jsdom measurement is not a browser latency either. The browser adds style, layout, paint and a
 * device runtime; a host proving an interaction budget measures INP on its target. What this shows
 * is whether the client mount's derive, subscription and DOM work changed shape.
 */
import { test } from 'vitest';
import { reportBench } from './bench-report.js';
import { REACT_CONTROL_COUNTS } from './fixtures.js';
import { mountFormInDom } from './dom-mount.js';

for (const controlCount of REACT_CONTROL_COUNTS) {
  test(`client mount ${String(controlCount)} controls`, { timeout: 300_000 }, async ({ bench }) => {
    const result = await bench(`${String(controlCount)} controls`, () => {
      mountFormInDom(controlCount);
    }).run({ iterations: 20 });
    reportBench(`client mount ${String(controlCount)} controls`, result);
  });
}
