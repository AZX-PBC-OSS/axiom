import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertNativeCoverageModules,
  checkNativeCoverageModules,
} from '../../tools/native-coverage.js';

/**
 * Unit tests for the native coverage manifest check over synthetic `packages/native/dist` trees.
 */

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function createSyntheticRoot(modules?: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'axiom-native-coverage-'));
  tempDirs.push(root);
  if (modules !== undefined) {
    const distDir = path.join(root, 'packages/native/dist');
    mkdirSync(distDir, { recursive: true });
    for (const [relative, content] of Object.entries(modules)) {
      const target = path.join(distDir, relative);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content, 'utf8');
    }
  }
  return root;
}

describe('checkNativeCoverageModules', () => {
  it('accepts a synthetic layout with device importers, mounted-only helpers, root-lane importers, and plain modules', () => {
    const root = createSyntheticRoot({
      'theme.js':
        "import { useColorScheme } from 'react-native';\nexport const getTheme = () => useColorScheme();\n",
      'fields/control.js': "export { View } from 'react-native/Libraries/Components/View';\n",
      'display.js': 'export const formatDisplay = (value) => String(value);\n',
      'render/focus.js':
        "import { AccessibilityInfo } from 'react-native';\nexport const focus = () => AccessibilityInfo;\n",
      'copy.js': "export const DEFAULT_LOCALE = 'en';\n",
      'copy.d.ts': 'export declare const DEFAULT_LOCALE: string;\n',
    });

    const problems = checkNativeCoverageModules(
      root,
      ['theme', 'fields/control', 'display'],
      ['render/focus'],
    );

    expect(problems).toEqual([]);
  });

  it('rejects a missing packages/native/dist directory with an actionable message', () => {
    const root = createSyntheticRoot();

    const problems = checkNativeCoverageModules(root, ['theme'], ['render/focus']);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/packages\/native\/dist.*pnpm typecheck/);
    expect(() => assertNativeCoverageModules(root)).toThrow(
      /packages\/native\/dist.*pnpm typecheck/,
    );
  });

  it('rejects stale or renamed entries in deviceModules and rootLaneModules', () => {
    const root = createSyntheticRoot({
      'theme.js': "import { View } from 'react-native';\nexport { View };\n",
    });

    const problems = checkNativeCoverageModules(root, ['theme', 'fields/renamed'], ['render/gone']);

    expect(problems).toEqual([
      'NATIVE_DEVICE_MODULES lists `fields/renamed`, but packages/native/dist/fields/renamed.js does not exist',
      'ROOT_LANE_NATIVE_MODULES lists `render/gone`, but packages/native/dist/render/gone.js does not exist',
    ]);
  });

  it.each([
    ['import from react-native', "import { Text } from 'react-native';\nexport { Text };\n"],
    [
      'import from react-native subpath',
      "import { View } from 'react-native/Libraries/Components/View';\nexport { View };\n",
    ],
    ['named re-export from react-native', "export { Text } from 'react-native';\n"],
    ['namespace re-export from react-native subpath', "export * from 'react-native/index';\n"],
  ])('rejects an unlisted module that uses %s', (_label, source) => {
    const root = createSyntheticRoot({
      'fields/unlisted.js': source,
    });

    const problems = checkNativeCoverageModules(root, [], []);

    expect(problems).toEqual([
      'packages/native/dist/fields/unlisted.js directly imports `react-native`, but `fields/unlisted` is in neither NATIVE_DEVICE_MODULES nor ROOT_LANE_NATIVE_MODULES',
    ]);
  });

  it('rejects a stale rootLaneModules entry that no longer directly imports react-native', () => {
    const root = createSyntheticRoot({
      'render/focus.js': 'export const focus = () => undefined;\n',
    });

    const problems = checkNativeCoverageModules(root, [], ['render/focus']);

    expect(problems).toEqual([
      'ROOT_LANE_NATIVE_MODULES lists `render/focus`, but packages/native/dist/render/focus.js does not directly import `react-native`',
    ]);
  });

  it('rejects duplicate entries and overlap between deviceModules and rootLaneModules', () => {
    const root = createSyntheticRoot({
      'theme.js': "import { useColorScheme } from 'react-native';\nexport { useColorScheme };\n",
      'render/focus.js':
        "import { AccessibilityInfo } from 'react-native';\nexport { AccessibilityInfo };\n",
    });

    const problems = checkNativeCoverageModules(
      root,
      ['theme', 'theme', 'render/focus'],
      ['render/focus', 'render/focus'],
    );

    expect(problems).toEqual([
      'NATIVE_DEVICE_MODULES lists duplicate entry `theme`',
      '`render/focus` appears in both NATIVE_DEVICE_MODULES and ROOT_LANE_NATIVE_MODULES',
      'ROOT_LANE_NATIVE_MODULES lists duplicate entry `render/focus`',
    ]);
  });

  it('reports an emitted module that cannot be parsed as ES module syntax', () => {
    const root = createSyntheticRoot({
      'broken.js': 'export const = ;\n',
    });

    const problems = checkNativeCoverageModules(root, [], []);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(
      /packages\/native\/dist\/broken\.js: emitted module could not be parsed/,
    );
  });
});
