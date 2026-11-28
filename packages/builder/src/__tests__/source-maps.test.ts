import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';

/**
 * The builder's emitted source maps resolve to the hand-written sources.
 *
 * Every translation unit the package ships is emitted with a map beside it — the build inherits
 * `sourceMap` and `declarationMap` from `tsconfig.base.json`, and the builder memory audit found
 * nothing in its own `tsconfig.json` weakening that. A stack from a consumer's process under
 * `--enable-source-maps` therefore names `packages/builder/src/store/store.ts` and the line in it,
 * not the emitted `dist` file, which is what makes a failure in the authoring store read as one.
 *
 * The gate lives here because it is a property of this package's build: a later tsconfig edit that
 * sets `sourceMap: false` for the builder, or an `exclude` that drops a unit from the program,
 * leaves a dist file without a resolvable map and fails the case that walks them.
 */

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../../dist');

/** Every file under `dist` with this suffix, as paths relative to `dist`. */
function emitted(suffix: string): readonly string[] {
  const found: string[] = [];
  const visit = (directory: string, prefix: readonly string[]): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const parts = [...prefix, entry.name];
      if (entry.isDirectory()) visit(resolve(directory, entry.name), parts);
      else if (entry.name.endsWith(suffix)) found.push(parts.join('/'));
    }
  };
  visit(dist, []);
  return found.sort();
}

/** One emitted source map, narrowed to the members this gate reads. */
interface EmittedMap {
  readonly version: number;
  readonly file?: string;
  readonly sources: readonly string[];
  readonly mappings: string;
}

function mapOf(file: string): EmittedMap {
  const parsed: unknown = JSON.parse(readFileSync(resolve(dist, `${file}.map`), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null)
    throw new Error(`${file}.map is not an object`);
  const candidate = parsed as Record<string, unknown>;
  const { version, sources, mappings } = candidate;
  if (typeof version !== 'number' || !Array.isArray(sources) || typeof mappings !== 'string') {
    throw new Error(`${file}.map is not a source map`);
  }
  return {
    version,
    ...(typeof candidate['file'] === 'string' ? { file: candidate['file'] } : {}),
    sources: sources.filter((source): source is string => typeof source === 'string'),
    mappings,
  };
}

/** The source a map entry names, resolved beside the map, or a failure that prints the entry. */
function sourceOf(file: string, source: string): string {
  const resolved = resolve(dist, dirname(file), source);
  if (!resolved.startsWith(`${resolve(dist, '../src')}/`)) {
    throw new Error(
      `${file}.map states \`${source}\`, which resolves outside packages/builder/src`,
    );
  }
  return resolved;
}

/** The emitted JavaScript without its map link, for the units that compile to nothing. */
function emittedBodyOf(file: string): string {
  return readFileSync(resolve(dist, file), 'utf8')
    .replace(/\/\/# sourceMappingURL=.*$/m, '')
    .replace(/export\s*\{\s*\}\s*;?/g, '')
    .trim();
}

describe('the builder ships source-mapped stacks', () => {
  it('emits a map beside every JavaScript file and resolves it to a source in this package', () => {
    const files = emitted('.js');
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const map = mapOf(file);
      // `version: 3` is what Node, Chrome and the coverage remap read; the mappings are the map.
      expect(map.version, file).toBe(3);
      // A type-only unit emits `export {};` and has nothing to map; any unit with a statement
      // must state where that statement came from.
      if (emittedBodyOf(file) !== '') expect(map.mappings, file).not.toBe('');
      expect(map.sources, file).not.toHaveLength(0);
      for (const source of map.sources) {
        // The source exists beside `dist`, under `src`, and is the TS file a stack should name.
        expect(sourceOf(file, source), file).toMatch(/\/src\/.*\.ts$/);
        expect(
          () => readFileSync(sourceOf(file, source), 'utf8'),
          `${file} :: ${source}`,
        ).not.toThrow();
      }
    }
  });

  it('emits a declaration map beside every declaration', () => {
    const files = emitted('.d.ts');
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const map = mapOf(file);
      expect(map.version, file).toBe(3);
      expect(map.sources.length, file).toBeGreaterThan(0);
      for (const source of map.sources) {
        expect(sourceOf(file, source), file).toMatch(/\/src\/.*\.ts$/);
      }
    }
  });

  it('maps a thrown builder error back to its source line, not to the emitted file', () => {
    const sourceMaps = process.sourceMapsEnabled;
    process.setSourceMapsEnabled(true);
    let stack = '';
    try {
      const document = createEmptySchema({ schemaId: 'source_map_probe', defaultLocale: 'en' });
      // The store refuses an older draft than the baseline it was opened with, which throws from
      // `store.ts` — a frame the emitted map must name at its source file and line.
      createAuthoringStore(document, { published: { schemaVersion: 2, fields: [] } });
    } catch (error) {
      stack = error instanceof Error ? (error.stack ?? '') : String(error);
    } finally {
      process.setSourceMapsEnabled(sourceMaps);
    }

    expect(stack).toMatch(/packages\/builder\/src\/store\/store\.ts:\d+:\d+/);
    expect(stack).not.toContain('packages/builder/dist/');
  });
});
