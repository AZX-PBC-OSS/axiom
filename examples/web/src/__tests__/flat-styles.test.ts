/// <reference types="node" />
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The flat editorial system, read from the sheets the demo ships.
 *
 * Shape is a contract here, not a preference: every corner is square except the 2px tick/focus
 * chip, and nothing is raised by a shadow. A single stray `border-radius: 0.5rem` in a later rule
 * reintroduces the rounded-card look the owner objected to, and a `box-shadow` reintroduces depth
 * that the hairline/background step is meant to replace — so both are asserted against the built
 * stylesheet when a build exists, and always against the three source sheets that compose it.
 */

const ROOT = process.cwd();
const SOURCES = [
  'packages/web/src/theme/tokens.css',
  'packages/web/src/theme/base.css',
  'examples/web/src/app.css',
] as const;
const DIST = path.join(ROOT, 'examples/web/dist/assets');

/** Every radius token, resolved from the token sheet so `var(--ax-radius-…)` is not a loophole. */
function radiusTokens(tokens: string): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  for (const match of tokens.matchAll(/(--ax-radius-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined) values.set(name, value.trim());
  }
  return values;
}

/** A radius expression as its component lengths, with `var()` resolved through the token map. */
function radiusLengths(value: string, tokens: ReadonlyMap<string, string>): readonly string[] {
  let resolved = value.trim();
  for (let round = 0; round < 4; round += 1) {
    const variable = /var\(\s*(--ax-radius-[a-z0-9-]+)\s*\)/.exec(resolved);
    if (variable === null) break;
    const name = variable[1];
    const replacement = name === undefined ? undefined : tokens.get(name);
    if (replacement === undefined) break;
    resolved = `${resolved.slice(0, variable.index)}${replacement}${resolved.slice(
      variable.index + variable[0].length,
    )}`;
  }
  return resolved
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/** A length is allowed only when it is 0 or exactly 2px; a percentage is never a corner here. */
function allowed(length: string): boolean {
  if (length === 'inherit') return true;
  if (/^0(?:px|rem|em)?$/.test(length)) return true;
  return length === '2px';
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
const RADII = radiusTokens(TOKENS);

describe('the flat editorial system', () => {
  it('declares no corner above 2px anywhere in the demo stylesheet', () => {
    for (const sheet of sheets()) {
      for (const value of declarations(sheet.css, 'border-radius')) {
        for (const length of radiusLengths(value, RADII)) {
          expect(allowed(length), `${sheet.file} border-radius: ${value}`).toBe(true);
        }
      }
      for (const property of [
        'border-start-start-radius',
        'border-start-end-radius',
        'border-end-start-radius',
        'border-end-end-radius',
      ]) {
        for (const value of declarations(sheet.css, property)) {
          for (const length of radiusLengths(value, RADII)) {
            expect(allowed(length), `${sheet.file} ${property}: ${value}`).toBe(true);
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

  it('still permits the two ticks: the token sheet states exactly 0 and 2px', () => {
    expect(RADII.get('--ax-radius-0')).toBe('0px');
    expect(RADII.get('--ax-radius-xs')).toBe('2px');
    expect([...RADII.values()].filter((value) => !allowed(value))).toEqual([]);
  });
});
