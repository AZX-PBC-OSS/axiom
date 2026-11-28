/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PACKAGE_DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

/** Every JavaScript module the package emits, at any depth. */
function shippedModules(directory: string): readonly string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...shippedModules(path));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(path);
    }
  }
  return files;
}

/**
 * The module with its comments removed, so prose that names a formatter is not mistaken for a
 * call to one. The shipped code is what the gate is about; a comment cannot format a value.
 */
function executableText(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .split('\n')
    .filter((line) => !/^\s*\/\//u.test(line))
    .join('\n');
}

/**
 * The built package consults no locale-sensitive formatter in its own modules.
 *
 * The source could avoid the name while a dependency or a helper reintroduced it, and a control
 * outside the `format` module can carry the same call: `controls.js` shipped an
 * `Intl.NumberFormat` while this case scanned only `dist/format`. The proof is therefore every
 * `.js` module under `packages/web/dist`, read recursively. The case fails rather than skips when
 * the build is absent, because a missing dist is not evidence that the package is clean.
 *
 * This scans our bytes only, so it cannot see a dependency's own `Intl` call.
 * `picker-locale.test.tsx` covers that boundary by stubbing `Intl` while rendering the Chinese
 * picker.
 */
describe('the shipped package', () => {
  it('ships no locale-sensitive formatter in any module', () => {
    expect(existsSync(PACKAGE_DIST), 'build packages/web before running this case').toBe(true);
    const files = existsSync(PACKAGE_DIST) ? shippedModules(PACKAGE_DIST) : [];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = executableText(readFileSync(file, 'utf8'));
      expect(text, file).not.toMatch(/\bIntl\b/u);
      expect(text, file).not.toContain('toLocaleString');
      expect(text, file).not.toContain('toLocaleDateString');
      expect(text, file).not.toContain('toLocaleTimeString');
    }
  });
});
