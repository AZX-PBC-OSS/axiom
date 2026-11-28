/**
 * The engine session a control's keystroke commits against, run by `pnpm bench` (`vitest bench`).
 *
 * This benchmarks `@azx-pbc/axiom-runtime`'s incremental engine session alone: one `setValue`,
 * then reading the edited binding, the two bindings its rules read, and `getFormState` (not a
 * stateless re-derive). It mounts no React tree and constructs no `FormStore`: React
 * `FormStore.publish` overhead sits above this layer (`docs/architecture/quality-plan.md` §4.2
 * tracks that gap beside browser INP, and `packages/react/src/__tests__/render-budget.test.tsx`
 * bounds render counts). A fresh engine per call would measure the open pass, so each test opens
 * one session and keys against it, alternating the value because a write of the value a binding
 * already holds is a no-op the engine is entitled to skip.
 *
 * A DOM-free engine measurement is not a browser latency. The browser adds `FormStore.publish`,
 * React reconciliation, style, layout and paint, and a phone's engine is a different JavaScript
 * runtime; a host proving an interaction budget measures INP on its target device. What this
 * shows is whether the engine session path's cost changed shape.
 */
import { test } from 'vitest';
import { reportBench } from './bench-report.js';
import { REACT_CONTROL_COUNTS, engineOf, keystroke } from './fixtures.js';

for (const controlCount of REACT_CONTROL_COUNTS) {
  // One session per count, opened once: a fresh engine per call would time the mount.
  const session = engineOf(controlCount);
  test(`keystroke ${String(controlCount)} controls`, { timeout: 300_000 }, async ({ bench }) => {
    let tick = 0;
    const result = await bench(`${String(controlCount)} controls`, () => {
      tick += 1;
      keystroke(session, String(10 + (tick % 89)), controlCount);
    }).run({ iterations: 200 });
    reportBench(`keystroke ${String(controlCount)} controls`, result);
  });
}
