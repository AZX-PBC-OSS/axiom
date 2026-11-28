import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The package states that its surfaces never read `Intl`, a browser setting or a user profile.
 *
 * A locale-dependent fold resolves against the host's default locale, so the same query matches
 * different fields on different machines. The contract is about the shipped source, not about a
 * locale this process happens to run under, so the proof reads the modules themselves.
 */
const SOURCE_ROOT = join(import.meta.dirname, '..', '..');

function shippedSourceFiles(directory: string): readonly string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === '__tests__') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...shippedSourceFiles(path));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      files.push(path);
    }
  }
  return files;
}

describe('the package never reads a locale the host did not pass', () => {
  it('keeps locale-dependent folds and Intl out of the shipped source', () => {
    const offenders = shippedSourceFiles(SOURCE_ROOT).filter((file) => {
      const text = readFileSync(file, 'utf8');
      return text.includes('toLocale') || /\bIntl\./.test(text);
    });
    expect(offenders.map((file) => file.slice(SOURCE_ROOT.length + 1))).toEqual([]);
  });
});
