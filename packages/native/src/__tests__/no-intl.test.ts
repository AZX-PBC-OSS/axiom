/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HOST_COPY_LOCALES, hostCopy } from '@azx-pbc/axiom-native/copy';
import { columnStyle, controlA11yProps, toNativeProps } from '@azx-pbc/axiom-native/projection';

const PACKAGE_DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

/** Every JavaScript module the package emits, at any depth. */
function shippedModules(directory: string): readonly string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...shippedModules(entryPath));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(entryPath);
    }
  }
  return files;
}

/**
 * The module with its comments removed, so prose naming a formatter or forbidden package is not
 * mistaken for an executable reference.
 */
function executableText(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .split('\n')
    .filter((line) => !/^\s*\/\//u.test(line))
    .join('\n');
}

describe('the shipped @azx-pbc/axiom-native package', () => {
  it('ships no Intl, locale formatter, DOM, compiler, web, or Node built-in in any dist module', () => {
    expect(existsSync(PACKAGE_DIST), 'build packages/native before running this case').toBe(true);
    const files = existsSync(PACKAGE_DIST) ? shippedModules(PACKAGE_DIST) : [];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = executableText(readFileSync(file, 'utf8'));
      expect(text, file).not.toMatch(/\bIntl\b/u);
      expect(text, file).not.toContain('toLocaleString');
      expect(text, file).not.toContain('toLocaleDateString');
      expect(text, file).not.toContain('toLocaleTimeString');
      expect(text, file).not.toContain('@azx-pbc/axiom-compiler');
      expect(text, file).not.toContain('@azx-pbc/axiom-web');
      expect(text, file).not.toContain('react-dom');
      expect(text, file).not.toMatch(/['"]node:/u);
    }
  });

  it('exposes the pure copy and projection doors without loading react-native', () => {
    expect(HOST_COPY_LOCALES).toHaveLength(9);
    expect(hostCopy('es').attachMedia()).toBe('Adjuntar archivo');
    expect(columnStyle(2, 1)).toEqual({ width: '50%' });
    const projected = toNativeProps({
      kind: 'divider',
      nodeId: 'layout[0]',
    });
    expect(controlA11yProps(projected)).toEqual({ accessibilityLabel: '' });
  });
});
