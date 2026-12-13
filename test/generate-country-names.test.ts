import { describe, expect, it } from 'vitest';
import { RELEASE_ICU, RELEASE_NODE, writeRefusal } from '../tools/generate-country-names.js';

/**
 * The country-name generator's write guard.
 *
 * `--check` proves the committed region tables are the pinned ICU release's, and the byte
 * comparison is that gate's job. What `--check` can never prove is the other half of the pair:
 * that `--write` refuses to replace nine committed modules with a table some other ICU answered,
 * under a header that names the pin. That refusal is the only thing standing between an
 * off-pin runner and a data change nobody reviewed, so it is asserted here rather than left to
 * the gate that never writes.
 */
describe('the country-name generator', () => {
  it('writes on the pinned ICU and refuses every other one', () => {
    expect(writeRefusal(RELEASE_ICU)).toBeUndefined();

    for (const runnerIcu of ['77.1', '78.4', 'unknown', '']) {
      const refusal = writeRefusal(runnerIcu);
      expect(refusal, `ICU ${runnerIcu}`).toBeDefined();
      expect(refusal, `ICU ${runnerIcu} names the runner`).toContain(`ICU ${runnerIcu}`);
      expect(refusal, `ICU ${runnerIcu} names the pin`).toContain(`ICU ${RELEASE_ICU}`);
      expect(refusal, `ICU ${runnerIcu} names the release lane`).toContain(`Node ${RELEASE_NODE}`);
    }
  });
});
