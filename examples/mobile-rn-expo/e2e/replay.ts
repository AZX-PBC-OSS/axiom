import { FIXTURES } from '../src/artifacts';
import { admitFixture, evaluateAdmitted } from '../src/readiness';

/**
 * The two host hooks the replay reaches: Hermes provides `print`, Node provides `console`.
 * Both are declared locally because the ES2023 floor this module is checked against carries
 * no host globals and the bundle must carry no host API — the same seam `tools/hermes-corpus.ts`
 * uses, so the bytes are the same artifact on both engines.
 */
declare const print: ((text: string) => void) | undefined;
declare const console: { readonly log: (text: string) => void };

/**
 * The client replay: every sealed corpus fixture, admitted and evaluated exactly as the app does.
 *
 * The example's own demonstration forms are served by the screen but not replayed here: they have
 * no sealed answer for this lane to compare against, and this module's subject is the corpus the
 * device and the browser both ship.
 *
 * This module is the bundle's whole subject. `tools/build-client-e2e.ts` bundles it
 * compiler-free, and `tools/hermes-ci.sh` runs the same bytes on Node 26 and on the Hermes V1
 * the React Native release pins: a 0-byte stdout diff is the proof that the device engine
 * reproduces the report the browser and Node produce. The code path is the application's own
 * admission gate and evaluator — not a parallel one written for the lane.
 */
export function replayLines(): readonly string[] {
  const lines: string[] = [];
  for (const source of FIXTURES) {
    const admission = admitFixture(source);
    if (admission.kind === 'refused') {
      throw new Error(
        `${source.name}: the device refused the fixture (${admission.refusal.reason})`,
      );
    }
    if (admission.kind === 'malformed') {
      throw new Error(`${source.name}: the fixture is not readable (${admission.detail})`);
    }
    lines.push(`${source.name} ${evaluateAdmitted(admission, admission.vector.input.values)}`);
  }
  return lines;
}

/** Writes the replay to stdout, one line per fixture. */
export function emitReplay(lines: readonly string[]): void {
  for (const line of lines) {
    if (typeof print === 'function') print(line);
    else console.log(line);
  }
}
