import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import { isEntryPoint, repoRootFrom } from './cli.js';

/**
 * The Native UI modules the device lane measures, stated once.
 *
 * Most Native UI modules import `react-native`, whose Flow syntax only the device lane can execute
 * under its `react-native-web` alias, and the remaining entries are mounted-only helpers and
 * contexts reached only through those mounted components. The root lane therefore excludes each
 * one from coverage and the device lane includes it. Keeping the module set in one place prevents
 * the two configurations from drifting apart, and `checkNativeCoverageModules` verifies the list
 * against the emitted `packages/native/dist` tree so renamed, missing, or newly added
 * `react-native` importers cannot silently fall out of coverage.
 */

/** Each Native UI module measured in the device lane, relative to `packages/native/dist`. */
const NATIVE_DEVICE_MODULES: readonly string[] = [
  'capture',
  'configurator',
  'controls',
  'display',
  'fields',
  'fields/capture',
  'fields/choice',
  'fields/composite-buffered',
  'fields/control',
  'fields/list-rank',
  'fields/options-shared',
  'fields/shared',
  'host',
  'input-chain',
  'theme',
  'render/layout',
  'render/tree',
  'render/viewport',
];

/**
 * Native modules that directly import `react-native` yet stay measured in the root lane.
 *
 * `render/focus` exercises cross-platform `Platform.OS` branches in
 * `packages/native/src/__tests__/render-focus.test.ts`, whereas the device lane's
 * `react-native-web` alias only exercises the `'web'` branch.
 */
export const ROOT_LANE_NATIVE_MODULES: readonly string[] = ['render/focus'];

/** The root lane's coverage exclusions, one emitted module each. */
export function rootNativeExclusions(): readonly string[] {
  return NATIVE_DEVICE_MODULES.map((module) => `packages/native/dist/${module}.js`);
}

/**
 * The device lane's coverage includes, as one brace glob.
 *
 * The device lane resolves through a symlinked `node_modules`, so the pattern allows any directory
 * prefix; the module ids inside the braces are the same set the root lane excludes.
 */
export function deviceNativeIncludes(): readonly string[] {
  return [`**/packages/native/dist/{${NATIVE_DEVICE_MODULES.join(',')}}.js`];
}

function isReactNativeSpecifier(specifier: string): boolean {
  return specifier === 'react-native' || specifier.startsWith('react-native/');
}

/** Every emitted `.js` module under `packages/native/dist`, as sorted POSIX relative module ids. */
function emittedNativeModules(distDir: string): readonly string[] {
  return readdirSync(distDir, { recursive: true, encoding: 'utf8' })
    .filter((entry) => entry.endsWith('.js'))
    .map((entry) => entry.split(path.sep).join('/').slice(0, -'.js'.length))
    .sort();
}

/** Whether one emitted ES module directly imports or re-exports from `react-native`. */
function directlyImportsReactNative(filePath: string): boolean {
  const text = readFileSync(filePath, 'utf8');
  const ast = parse(text, { sourceType: 'module' });
  for (const statement of ast.program.body) {
    if (statement.type === 'ImportDeclaration' || statement.type === 'ExportAllDeclaration') {
      if (isReactNativeSpecifier(statement.source.value)) return true;
    } else if (
      statement.type === 'ExportNamedDeclaration' &&
      statement.source !== null &&
      statement.source !== undefined
    ) {
      if (isReactNativeSpecifier(statement.source.value)) return true;
    }
  }
  return false;
}

/**
 * Verifies that the native coverage module lists match the emitted `packages/native/dist` tree.
 *
 * Returns an empty list when every entry exists with no duplicates or overlap, every emitted
 * direct `react-native` importer belongs to one of the two lists, and every root-lane exception
 * still directly imports `react-native`.
 */
export function checkNativeCoverageModules(
  root: string,
  deviceModules: readonly string[] = NATIVE_DEVICE_MODULES,
  rootLaneModules: readonly string[] = ROOT_LANE_NATIVE_MODULES,
): readonly string[] {
  const distDir = path.join(root, 'packages/native/dist');
  if (!existsSync(distDir)) {
    return [
      'packages/native/dist does not exist; native coverage modules can only be checked against emitted modules. Run `pnpm typecheck` first.',
    ];
  }

  const problems: string[] = [];
  const emittedList = emittedNativeModules(distDir);
  const emittedSet = new Set(emittedList);

  const deviceSet = new Set<string>();
  for (const moduleId of deviceModules) {
    if (deviceSet.has(moduleId)) {
      problems.push(`NATIVE_DEVICE_MODULES lists duplicate entry \`${moduleId}\``);
      continue;
    }
    deviceSet.add(moduleId);
    if (!emittedSet.has(moduleId)) {
      problems.push(
        `NATIVE_DEVICE_MODULES lists \`${moduleId}\`, but packages/native/dist/${moduleId}.js does not exist`,
      );
    }
  }

  const rootLaneSet = new Set<string>();
  for (const moduleId of rootLaneModules) {
    if (rootLaneSet.has(moduleId)) {
      problems.push(`ROOT_LANE_NATIVE_MODULES lists duplicate entry \`${moduleId}\``);
      continue;
    }
    rootLaneSet.add(moduleId);
    if (deviceSet.has(moduleId)) {
      problems.push(
        `\`${moduleId}\` appears in both NATIVE_DEVICE_MODULES and ROOT_LANE_NATIVE_MODULES`,
      );
    }
    if (!emittedSet.has(moduleId)) {
      problems.push(
        `ROOT_LANE_NATIVE_MODULES lists \`${moduleId}\`, but packages/native/dist/${moduleId}.js does not exist`,
      );
    }
  }

  for (const moduleId of emittedList) {
    const filePath = path.join(distDir, `${moduleId}.js`);
    let importsReactNative: boolean;
    try {
      importsReactNative = directlyImportsReactNative(filePath);
    } catch (error) {
      const cause = error instanceof Error ? `: ${error.message}` : '';
      problems.push(
        `packages/native/dist/${moduleId}.js: emitted module could not be parsed${cause}`,
      );
      continue;
    }
    if (importsReactNative && !deviceSet.has(moduleId) && !rootLaneSet.has(moduleId)) {
      problems.push(
        `packages/native/dist/${moduleId}.js directly imports \`react-native\`, but \`${moduleId}\` is in neither NATIVE_DEVICE_MODULES nor ROOT_LANE_NATIVE_MODULES`,
      );
    }
    if (!importsReactNative && rootLaneSet.has(moduleId)) {
      problems.push(
        `ROOT_LANE_NATIVE_MODULES lists \`${moduleId}\`, but packages/native/dist/${moduleId}.js does not directly import \`react-native\``,
      );
    }
  }

  return problems;
}

/** Throws if `tools/native-coverage.ts` disagrees with the emitted `packages/native/dist` tree. */
export function assertNativeCoverageModules(root: string): void {
  const problems = checkNativeCoverageModules(root);
  if (problems.length === 0) return;
  throw new Error(
    [
      'tools/native-coverage.ts does not match packages/native/dist:',
      ...problems.map((problem) => `  - ${problem}`),
    ].join('\n'),
  );
}

if (isEntryPoint(import.meta.url)) {
  const root = repoRootFrom(import.meta.url);
  try {
    const problems = checkNativeCoverageModules(root);
    if (problems.length === 0) {
      console.log(
        `native-coverage: ${String(NATIVE_DEVICE_MODULES.length)} device modules and ${String(ROOT_LANE_NATIVE_MODULES.length)} root-lane react-native module(s) match packages/native/dist`,
      );
    } else {
      for (const problem of problems) console.error(`native-coverage: ${problem}`);
      process.exitCode = 1;
    }
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    console.error(`native-coverage: ${cause}`);
    process.exitCode = 1;
  }
}
