/// <reference types="node" />
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The demo's shape contract, read from the sheets the demo ships.
 *
 * Shape is a token axis, not a preference: every corner is `var(--ax-radius-*)` or a deliberate
 * zero, so a host restates one token and the demo follows. Nothing is raised by a shadow; a
 * hairline and a background step are the only elevation. A hand-written `border-radius: 0.5rem` in
 * a later rule would be a corner the token scale cannot reach, and a `box-shadow` would
 * reintroduce depth the hairline replaces, so both are asserted against the built stylesheet when
 * a build exists, and always against the three source sheets that compose it.
 */

const ROOT = process.cwd();
const SOURCES = [
  'packages/web/src/theme/tokens.css',
  'packages/web/src/theme/base.css',
  'examples/web/src/app.css',
] as const;
const DIST = path.join(ROOT, 'examples/web/dist/assets');

/** The native-aligned radius scale `tokens.css` declares. */
const RADIUS_SCALE: ReadonlyMap<string, string> = new Map([
  ['--ax-radius-0', '0px'],
  ['--ax-radius-xs', '2px'],
  ['--ax-radius-sm', '4px'],
  ['--ax-radius-md', '8px'],
  ['--ax-radius-lg', '12px'],
  ['--ax-radius-full', '9999px'],
]);

const CORNER_PROPERTIES = [
  'border-radius',
  'border-start-start-radius',
  'border-start-end-radius',
  'border-end-start-radius',
  'border-end-end-radius',
] as const;

/** The radius tokens one sheet declares. */
function radiusTokens(tokens: string): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  for (const match of tokens.matchAll(/(--ax-radius-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined) values.set(name, value.trim());
  }
  return values;
}

function declarations(css: string, property: string): readonly string[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found: string[] = [];
  const pattern = new RegExp(`(?:^|[;{])\\s*${property}\\s*:\\s*([^;}]+)`, 'g');
  for (const match of source.matchAll(pattern)) {
    const value = match[1];
    if (value !== undefined) found.push(value.trim());
  }
  return found;
}

/** The sheets under test: the three authored sheets, plus the built demo CSS when it exists. */
function sheets(): readonly { readonly file: string; readonly css: string }[] {
  const files = SOURCES.map((relative) => ({
    file: relative,
    css: readFileSync(path.join(ROOT, relative), 'utf8'),
  }));
  if (!existsSync(DIST)) {
    if (process.env['AXIOM_REQUIRE_WEB_DIST'] === '1') {
      throw new Error('examples/web/dist/assets must exist when AXIOM_REQUIRE_WEB_DIST=1');
    }
    return files;
  }
  const built = readdirSync(DIST)
    .filter((name) => name.endsWith('.css'))
    .map((name) => ({
      file: path.join('examples/web/dist/assets', name),
      css: readFileSync(path.join(DIST, name), 'utf8'),
    }));
  return [...files, ...built];
}

const TOKENS = readFileSync(path.join(ROOT, SOURCES[0]), 'utf8');

describe('the demo shape contract', () => {
  it('declares the native-aligned radius scale', () => {
    const radii = radiusTokens(TOKENS);
    for (const [name, value] of RADIUS_SCALE) {
      expect(radii.get(name), `${name} default`).toBe(value);
    }
  });

  it('rounds every corner through a radius token or a deliberate zero', () => {
    for (const sheet of sheets()) {
      for (const property of CORNER_PROPERTIES) {
        for (const value of declarations(sheet.css, property)) {
          for (const part of value.split(/\s+/)) {
            const length = part.trim();
            if (length === '' || length === 'inherit') continue;
            const reference = /^var\(\s*(--ax-radius-[a-z0-9-]+)\s*\)$/u.exec(length);
            if (reference !== null) {
              const name = reference[1] ?? '';
              expect(RADIUS_SCALE.has(name), `${sheet.file} ${property} names ${name}`).toBe(true);
              continue;
            }
            expect(
              /^0(?:px|rem|em)?$/u.test(length),
              `${sheet.file} ${property}: ${value} is a hand-written corner`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it('raises nothing with a shadow: a hairline and a background step are the only elevation', () => {
    for (const sheet of sheets()) {
      for (const value of declarations(sheet.css, 'box-shadow')) {
        expect(value.trim(), `${sheet.file} box-shadow`).toBe('none');
      }
    }
  });
});
