import { describe, expect, it } from 'vitest';
import { RUNGS, closureProblems } from '../../tools/check-ladder-bundles.js';

describe('the adoption ladder bundle closures', () => {
  it.each(RUNGS)(
    '$id accepts a bundle carrying only its required packages and clean bytes',
    (rung) => {
      expect(
        closureProblems(rung, {
          packages: new Set(rung.required),
          text: 'export const ok = 1;',
        }),
      ).toEqual([]);
    },
  );

  it.each(RUNGS)('$id refuses a bundle missing any required package', (rung) => {
    for (const missing of rung.required) {
      const remaining = new Set(rung.required.filter((name) => name !== missing));
      const problems = closureProblems(rung, {
        packages: remaining,
        text: '',
      });

      expect(problems, missing).toContain(
        `${rung.id} carries no module of ${missing}, so the build did not exercise it`,
      );
    }
  });

  it.each(RUNGS)('$id refuses the native renderer and its host UI framework', (rung) => {
    for (const name of ['@azx-pbc/axiom-native', 'react-native']) {
      const problems = closureProblems(rung, {
        packages: new Set([...rung.required, name]),
        text: '',
      });

      expect(problems, name).toContain(`${rung.id} carries ${name}, which is above this rung`);
    }
  });

  it.each(RUNGS)(
    '$id refuses prefix-matched design-system packages while allowing unrelated deps',
    (rung) => {
      for (const name of ['@mantine/core', '@radix-ui/react-dialog', 'lucide-react']) {
        const problems = closureProblems(rung, {
          packages: new Set([...rung.required, name]),
          text: '',
        });

        expect(problems, name).toContain(`${rung.id} carries ${name}, which is above this rung`);
      }

      expect(
        closureProblems(rung, {
          packages: new Set([...rung.required, 'date-fns']),
          text: '',
        }),
      ).toEqual([]);
    },
  );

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

  it.each(RUNGS.filter((rung) => rung.forbiddenText.length > 0))(
    '$id refuses emitted renderer design tokens',
    (rung) => {
      for (const token of ['--ax-', '--ui-']) {
        const problems = closureProblems(rung, {
          packages: new Set(rung.required),
          text: `.x { color: var(${token}fg); }`,
        });

        expect(problems, token).toContain(
          `${rung.id} emits ${JSON.stringify(token)}, which belongs to a higher rung`,
        );
      }
    },
  );

  it('allows emitted renderer design tokens on the web renderer rung (ladder-l3)', () => {
    const webRung = RUNGS.find((rung) => rung.id === 'ladder-l3');
    if (webRung === undefined) throw new Error('ladder-l3 is not registered');

    expect(
      closureProblems(webRung, {
        packages: new Set(webRung.required),
        text: ':root { --ax-fg: #111; --ui-gap: 4px; }',
      }),
    ).toEqual([]);
  });
});
