import { describe, expect, it } from 'vitest';
import { SHEETS, bundleStyles, sheetProblems } from '../../tools/build-package-styles.js';
import type { SheetBuild } from '../../tools/build-package-styles.js';
import { ROOT } from './support.js';

/**
 * The stylesheet builder's door invariants, exercised against its real composition and synthetic
 * violations. The escrow and packed-consumer lanes execute the packaging path itself; no case here
 * reads their scripts or manifest text.
 */

/** One published sheet, named by the package and output it owns. */
function sheetAt(packageDirectory: string, output: string): SheetBuild {
  const sheet = SHEETS.find(
    (entry) => entry.package === packageDirectory && entry.output === output,
  );
  if (sheet === undefined)
    throw new Error(`${packageDirectory}/${output} is not a published sheet`);
  return sheet;
}

describe('the published stylesheet invariants', () => {
  const builderStyles = sheetAt('packages/form-builder', 'dist/styles.css');
  const builderRules = sheetAt('packages/form-builder', 'dist/rules.css');
  const webTokens = sheetAt('packages/web', 'dist/tokens.css');

  it('accepts every sheet the tree builds', () => {
    for (const sheet of SHEETS) {
      const where = `${sheet.package}/${sheet.output}`;
      expect(sheetProblems(ROOT, sheet, bundleStyles(ROOT, sheet)), where).toEqual([]);
    }
  });

  it('refuses a builder stylesheet that dropped a canonical token', () => {
    const problems = sheetProblems(ROOT, builderStyles, ':root { --ax-color-fg: black; }');

    // The synthetic text carries none of the contract, so the refusal names the properties the
    // shipped sheet lost rather than only counting them.
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toContain('--ax-focus-ring');
    expect(problems.join('\n')).toContain('does not carry');
  });

  it('refuses a canonical token that survives only in a comment', () => {
    const problems = sheetProblems(
      ROOT,
      builderStyles,
      ':root { --ax-color-fg: black; }\n/*\n--ax-focus-ring: 0 0 0 2px;\n*/',
    );

    expect(problems.join('\n')).toContain('does not carry --ax-focus-ring,');
  });

  it('does not let string values impersonate required selectors or declarations', () => {
    const selectorProblems = sheetProblems(
      ROOT,
      builderRules,
      '.host { content: ".axb-rule-builder"; }',
    );
    const declarationProblems = sheetProblems(
      ROOT,
      builderStyles,
      ':root { --ax-color-fg: black; content: "--ax-focus-ring:"; }',
    );

    expect(selectorProblems.join('\n')).toContain('does not state');
    expect(declarationProblems.join('\n')).toContain('does not carry --ax-focus-ring,');
  });

  it('refuses a token-free door that opens a cascade root or declares a token', () => {
    const problems = sheetProblems(
      ROOT,
      builderRules,
      '.axb-rule-builder { color: var(--ax-fg); }\n:root { --ax-fg: black; }',
    );

    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toContain('the host owns the cascade root');
    expect(problems.join('\n')).toContain('the host owns every token declaration');
  });

  it('requires the rule-builder class itself, not only a modifier of it', () => {
    const problems = sheetProblems(ROOT, builderRules, '.axb-rule-builder__footer { }');

    expect(problems.join('\n')).toContain('does not state');
  });

  it('refuses the token sheet when the dark scheme or the focus ring is gone', () => {
    const withoutDark = sheetProblems(
      ROOT,
      webTokens,
      '--ax-focus-ring: 0 0 0 2px; --ax-fg-on-accent: white;',
    );
    expect(withoutDark.join('\n')).toContain('data-ax-scheme');

    const withoutFocus = sheetProblems(
      ROOT,
      webTokens,
      '[data-ax-scheme="dark"] { } --ax-fg-on-accent: white; --ax-focus-ring-width: 2px; --ax-focus-ring-offset: 2px;',
    );
    expect(withoutFocus.join('\n')).toContain('--ax-focus-ring');

    const complete = sheetProblems(
      ROOT,
      webTokens,
      '[data-ax-scheme="dark"] { --ax-focus-ring : 0 0 0 2px; --ax-fg-on-accent\t: white; }',
    );
    expect(complete).toEqual([]);
  });
});
