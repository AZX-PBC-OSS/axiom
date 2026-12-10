import { describe, expect, it } from 'vitest';
import { RUNGS, closureProblems } from '../../tools/check-ladder-bundles.js';

describe('the adoption ladder bundle closures', () => {
  it.each(RUNGS)('$id refuses the native renderer and its host UI framework', (rung) => {
    for (const name of ['@azx-pbc/axiom-native', 'react-native']) {
      const problems = closureProblems(rung, {
        packages: new Set([...rung.required, name]),
        text: '',
      });

      expect(problems, name).toContain(`${rung.id} carries ${name}, which is above this rung`);
    }
  });

  it.each(RUNGS.filter((rung) => rung.id === 'ladder-l2' || rung.id === 'ladder-l4'))(
    '$id keeps the DOM renderer out of the headless consumer',
    (rung) => {
      const problems = closureProblems(rung, {
        packages: new Set([...rung.required, 'react-dom']),
        text: '',
      });

      expect(problems).toContain(`${rung.id} carries react-dom, which is above this rung`);
    },
  );
});
