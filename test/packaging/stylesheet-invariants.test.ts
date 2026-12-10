import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SHEETS,
  buildStyles,
  bundleStyles,
  sheetProblems,
  stylesOutputPath,
} from '../../tools/build-package-styles.js';
import type { SheetBuild } from '../../tools/build-package-styles.js';
import { ROOT } from './support.js';

/**
 * The stylesheet builder's door invariants and file write/check shell, exercised against its real
 * composition and synthetic temporary roots.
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

function writeFile(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function withSyntheticStylesRoot(test: (root: string) => void): void {
  const root = mkdtempSync(path.join(os.tmpdir(), 'axiom-styles-'));
  try {
    writeFile(
      path.join(root, 'packages/web/src/theme/tokens.css'),
      [
        ':root { --ax-focus-ring: 0 0 0 2px; --ax-fg-on-accent: #ffffff; }',
        '[data-ax-scheme="dark"] { --ax-fg-on-accent: #000000; }',
        '',
      ].join('\n'),
    );
    writeFile(path.join(root, 'packages/web/src/theme/base.css'), '.ax-form { display: block; }\n');
    writeFile(
      path.join(root, 'packages/form-builder/src/styles/rules.css'),
      '.axb-rule-builder { display: grid; }\n',
    );
    writeFile(
      path.join(root, 'packages/form-builder/src/styles/index.css'),
      "@import '../../../web/src/theme/tokens.css';\n@import './rules.css';\n",
    );
    test(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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

describe('the stylesheet build and check shell', () => {
  const builderRules = sheetAt('packages/form-builder', 'dist/rules.css');

  it('writes every configured sheet and passes check mode once written', () => {
    withSyntheticStylesRoot((root) => {
      // Missing outputs fail check mode before writing.
      const before = buildStyles(root, true);
      expect(before).toHaveLength(SHEETS.length);
      for (const sheet of SHEETS) {
        expect(existsSync(stylesOutputPath(root, sheet))).toBe(false);
      }

      // Write mode emits all sheets and check mode then passes cleanly.
      expect(buildStyles(root, false)).toEqual([]);
      for (const sheet of SHEETS) {
        const output = stylesOutputPath(root, sheet);
        expect(existsSync(output)).toBe(true);
        expect(readFileSync(output, 'utf8')).toBe(bundleStyles(root, sheet));
      }
      expect(buildStyles(root, true)).toEqual([]);
    });
  });

  it('detects stale output in check mode without overwriting it', () => {
    withSyntheticStylesRoot((root) => {
      expect(buildStyles(root, false)).toEqual([]);
      const rulesOutput = stylesOutputPath(root, builderRules);
      writeFileSync(rulesOutput, '/* hand edited */\n', 'utf8');

      const problems = buildStyles(root, true);
      expect(problems).toEqual([
        'packages/form-builder/dist/rules.css is not the stylesheet src/styles/rules.css describes; run `pnpm packages:styles`',
      ]);
      expect(readFileSync(rulesOutput, 'utf8')).toBe('/* hand edited */\n');
    });
  });

  it('refuses a violating stylesheet before writing, leaving output absent or unchanged', () => {
    withSyntheticStylesRoot((root) => {
      const rulesOutput = stylesOutputPath(root, builderRules);

      // When no prior output exists, a violation leaves the output absent.
      writeFile(
        path.join(root, 'packages/form-builder/src/styles/rules.css'),
        '.axb-rule-builder { color: black; }\n:root { --ax-fg: black; }\n',
      );
      const firstRefusal = buildStyles(root, false);
      expect(firstRefusal.join('\n')).toContain('the host owns the cascade root');
      expect(existsSync(rulesOutput)).toBe(false);

      // When a valid prior output exists, introducing a violation leaves the existing copy intact.
      writeFile(
        path.join(root, 'packages/form-builder/src/styles/rules.css'),
        '.axb-rule-builder { display: grid; }\n',
      );
      expect(buildStyles(root, false)).toEqual([]);
      const priorGood = readFileSync(rulesOutput, 'utf8');

      writeFile(
        path.join(root, 'packages/form-builder/src/styles/rules.css'),
        '.axb-rule-builder { display: grid; }\n:root { --ax-fg: black; }\n',
      );
      const secondRefusal = buildStyles(root, false);
      expect(secondRefusal.join('\n')).toContain('the host owns every token declaration');
      expect(readFileSync(rulesOutput, 'utf8')).toBe(priorGood);
    });
  });

  it('refuses a duplicate token contract under packages/form-builder in both modes', () => {
    withSyntheticStylesRoot((root) => {
      expect(buildStyles(root, false)).toEqual([]);
      writeFile(
        path.join(root, 'packages/form-builder/src/styles/tokens.css'),
        ':root { --ax-fg: black; }\n',
      );

      for (const check of [false, true]) {
        expect(buildStyles(root, check)).toContain(
          'packages/form-builder/src/styles/tokens.css is a second copy of the token contract; the builder imports packages/web/src/theme/tokens.css instead',
        );
      }
    });
  });
});
