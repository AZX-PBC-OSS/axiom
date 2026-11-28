import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { workspacePackages } from '../../tools/workspace-packages.js';

/**
 * The render layer has no HTML sink.
 *
 * A record value is text. The React bindings hand it to React as a child (escaped by
 * construction), and no production source in `packages/` or `examples/` writes it through
 * `dangerouslySetInnerHTML`, `innerHTML` or a sibling API. Test files are excluded: they assign
 * `innerHTML` to assert what React serialised, which is the opposite direction.
 * `docs/integration/output-safety.md` states the host's half of the contract.
 *
 * The walk covers `.ts`, `.tsx`, `.js`, and `.mts` production files (including JavaScript entry
 * points such as `examples/mobile-rn-expo/index.js`) and asserts that every top-level root and
 * every workspace package root yields at least one scanned file so an empty or misrooted walk
 * fails closed rather than passing vacuously.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SOURCE_ROOTS = ['packages', 'examples'] as const;
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mts'] as const;

/** A DOM API that interprets its argument as markup. */
const HTML_SINK =
  /\b(dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|document\.write)\b/u;

const TEST_FILE_PATTERN = /\.(?:test|spec)\.(?:tsx?|js|mts)$/u;

/** Directories that hold generated build artifacts, dependencies, or transient test scratch. */
const EXCLUDED_DIRECTORIES: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  'storybook-static',
  'coverage',
  'reports',
  'test-results',
  'playwright-report',
  '.expo',
  '.vite',
]);

const TRANSIENT_PREFIXES = [
  '.harness-',
  '.ladder-',
  '.packed-consumer-',
  '.integration-docs-',
  '.adopter-',
  'coverage-',
] as const;

/** Whether a directory holds generated output or transient scratch rather than source code. */
function isExcludedDirectory(name: string): boolean {
  return (
    EXCLUDED_DIRECTORIES.has(name) || TRANSIENT_PREFIXES.some((prefix) => name.startsWith(prefix))
  );
}

/** Whether a path is production source rather than a test or a build artifact. */
function isProductionSource(file: string): boolean {
  const parts = file.split(path.sep);
  return (
    SOURCE_EXTENSIONS.some((extension) => file.endsWith(extension)) &&
    !parts.includes('__tests__') &&
    !parts.some((segment) => isExcludedDirectory(segment)) &&
    !TEST_FILE_PATTERN.test(file)
  );
}

function sourceFiles(directory: string): readonly string[] {
  if (!existsSync(directory)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (isExcludedDirectory(entry.name)) continue;
      files.push(...sourceFiles(full));
      continue;
    }
    if (isProductionSource(full)) files.push(full);
  }
  return files;
}

describe('the library and its examples', () => {
  it('never writes a record value through an HTML-parsing sink', () => {
    const expectedRoots = [...SOURCE_ROOTS, ...workspacePackages(ROOT).map((pkg) => pkg.directory)];

    const scanned: string[] = [];
    for (const root of expectedRoots) {
      const rootFiles = sourceFiles(path.join(ROOT, root));
      // Fail closed if any expected package or example source root yields zero files.
      expect(rootFiles.length, `expected production sources under ${root}`).toBeGreaterThan(0);
    }

    for (const root of SOURCE_ROOTS) {
      scanned.push(...sourceFiles(path.join(ROOT, root)));
    }

    const relativeScanned = scanned.map((file) =>
      path.relative(ROOT, file).split(path.sep).join('/'),
    );
    expect(relativeScanned.length).toBeGreaterThan(100);
    // JavaScript production entry points must be covered alongside TypeScript sources.
    expect(relativeScanned).toContain('examples/mobile-rn-expo/index.js');

    const offenders = scanned
      .filter((file) => HTML_SINK.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(ROOT, file).split(path.sep).join('/'));
    expect(offenders).toEqual([]);
  });

  it('planted: detects HTML sinks across .ts, .tsx, .js, and .mts production sources', () => {
    expect(isProductionSource(path.join('examples', 'mobile-rn-expo', 'index.js'))).toBe(true);
    expect(isProductionSource(path.join('examples', 'mobile-rn-expo', 'vitest.config.mts'))).toBe(
      true,
    );
    expect(isProductionSource(path.join('packages', 'web', 'src', 'controls.tsx'))).toBe(true);
    expect(isProductionSource(path.join('packages', 'runtime', 'src', 'index.ts'))).toBe(true);

    // Tests and generated build directories stay excluded.
    expect(isProductionSource(path.join('packages', 'web', 'src', '__tests__', 'x.test.tsx'))).toBe(
      false,
    );
    expect(
      isProductionSource(path.join('examples', 'storybook', 'storybook-static', 'app.js')),
    ).toBe(false);
    expect(isProductionSource(path.join('packages', 'web', 'dist', 'index.js'))).toBe(false);

    // Every sink API in the contract matches.
    expect(HTML_SINK.test('element.innerHTML = value;')).toBe(true);
    expect(HTML_SINK.test('<div dangerouslySetInnerHTML={{ __html: text }} />')).toBe(true);
    expect(HTML_SINK.test('document.write(text);')).toBe(true);
    expect(HTML_SINK.test('element.textContent = value;')).toBe(false);
  });
});
