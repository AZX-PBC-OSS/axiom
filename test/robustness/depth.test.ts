import { describe, expect, it } from 'vitest';
import { compile, compileDocument, compileYaml } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  JsonIngestError,
  canonicalizeRestricted,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import {
  duplicateKeyInSequenceYamlText,
  duplicateKeyYamlText,
  nestedArray,
  nestedArrayText,
  nestedObject,
  nestedObjectText,
  nestedYamlSequenceText,
  nestedYamlText,
} from './support.js';

/**
 * The published restricted-JSON profile nesting bound (128 containers), pinned directly against
 * the built runtime and compiler package doors so any drift in the shipped code fails here.
 */
const MAX_NESTING_DEPTH = 128;

/**
 * A hostile nesting is a structured refusal, not a stack overflow.
 *
 * The profile's reader and its defensive copy are both recursive, so the depth bound has to be
 * checked where a container is opened rather than after its children are read. A 10,000-deep
 * document is the case the bound exists for: the JSON front door must answer with a diagnostic
 * that names nesting, and the canonical copier must refuse with its own `AxiomError`, long
 * before the call stack is at risk. The boundary cases below pin the bound itself (128 admitted,
 * 129 refused), so a change that silently widens it fails here rather than in a live process.
 *
 * The YAML front door is measured separately, because the `yaml` parser recurses while it builds
 * its own syntax tree and can be exhausted before this repository sees a node. Two answers are
 * therefore pinned: whatever the parser manages to build is refused by the front door's own
 * 128-container bound, with the container it crosses named by source offset, and a document deep
 * enough to exhaust the parser is still answered as nesting rather than as a host `RangeError`.
 */

const DEEP = 10_000;

/** The refusal sentence a YAML mapping with a repeated `k` key earns. */
const DUPLICATE_KEY_DETAIL = 'duplicate object member "k"';

/**
 * The one diagnostic a refused YAML document carries, read through the compiler's published
 * door so these cases assert what a caller sees rather than an internal shape.
 */
function yamlRefusal(source: string): {
  readonly path: string;
  readonly detail: string;
  readonly offset: number | undefined;
} {
  const result = compileYaml(source);
  if (result.ok) throw new Error('the document compiled, but the case expected a refusal');
  expect(result.diagnostics).toHaveLength(1);
  const [diagnostic] = result.diagnostics;
  if (diagnostic === undefined) throw new Error('the refusal carries no diagnostic');
  expect(diagnostic.code).toBe('YAML_INGEST_ERROR');
  return { path: diagnostic.path, detail: diagnostic.detail, offset: diagnostic.offset };
}

describe('a deeply nested document', () => {
  it('is refused by the JSON compiler with a nesting diagnostic', () => {
    for (const text of [nestedObjectText(DEEP), nestedArrayText(DEEP)]) {
      const result = compile(text);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      const [diagnostic] = result.diagnostics;
      expect(diagnostic).toBeDefined();
      expect(diagnostic?.code).toBe('JSON_INGEST_ERROR');
      expect(diagnostic?.detail).toMatch(/nesting/u);
    }
  });

  it('is refused by the JSON document compiler door with a nesting diagnostic', () => {
    const result = compileDocument(nestedObjectText(DEEP), 'json');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe('JSON_INGEST_ERROR');
    expect(diagnostic?.detail).toMatch(/nesting/u);
  });

  it('raises the restricted reader own ingest error, with the nesting reason', () => {
    for (const text of [nestedObjectText(DEEP), nestedArrayText(DEEP)]) {
      let thrown: unknown;
      try {
        parseRestrictedJson(text);
      } catch (error) {
        thrown = error;
      }
      expect(thrown instanceof JsonIngestError, 'the reader threw no JsonIngestError').toBe(true);
      if (thrown instanceof JsonIngestError) expect(thrown.reason).toBe('nesting');
    }
  });

  it('is refused by the canonical copier before the call stack is exhausted', () => {
    for (const deep of [nestedObject(DEEP), nestedArray(DEEP)]) {
      expect(() => canonicalizeRestricted(deep)).toThrow(AxiomError);
    }
    let thrown: unknown;
    try {
      canonicalizeRestricted(nestedObject(DEEP));
    } catch (error) {
      thrown = error;
    }
    expect(thrown instanceof AxiomError).toBe(true);
    if (thrown instanceof AxiomError) {
      expect(thrown.code).toBe('ENGINE_ERROR');
      expect(thrown.message).toMatch(/nesting/u);
    }
  });

  it('admits exactly the published bound and refuses one level more', () => {
    expect(() => canonicalizeRestricted(nestedObject(MAX_NESTING_DEPTH))).not.toThrow();
    expect(() => canonicalizeRestricted(nestedObject(MAX_NESTING_DEPTH + 1))).toThrow(AxiomError);
    expect(parseRestrictedJson(nestedObjectText(MAX_NESTING_DEPTH))).toBeDefined();
    expect(() => parseRestrictedJson(nestedObjectText(MAX_NESTING_DEPTH + 1))).toThrow(
      JsonIngestError,
    );
  });

  it('is answered by the YAML door with the profile’s nesting refusal, never an escaping exception', () => {
    // The `yaml` parser recurses while it builds its syntax tree, so a document deep enough to
    // exhaust the host stack never reaches the profile's own value walk. The front door maps
    // that cutoff to the profile's `nesting` reason: a refusal an author can act on, not a host
    // stack message reported as a syntax error.
    for (const text of [nestedObjectText(DEEP), nestedArrayText(DEEP), nestedYamlText(DEEP)]) {
      let thrown: unknown;
      let result: CompileResult | undefined;
      try {
        result = compileYaml(text);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, 'the YAML door let an exception escape').toBeUndefined();
      expect(result?.ok).toBe(false);
      if (result === undefined || result.ok) continue;
      const [diagnostic] = result.diagnostics;
      expect(diagnostic?.code).toBe('YAML_INGEST_ERROR');
      expect(diagnostic?.detail).toMatch(/nesting/u);
      expect(diagnostic?.path.startsWith('$')).toBe(true);
    }
  });

  it('admits the profile bound and refuses one level more on both authoring spellings', () => {
    // At the exact bound (128 levels), ingestion admits the value and hands it to schema
    // validation (`SCHEMA_INVALID`), never refusing it with an ingest nesting error.
    const jsonAtBound = compileDocument(nestedObjectText(MAX_NESTING_DEPTH), 'json');
    expect(jsonAtBound.ok).toBe(false);
    if (!jsonAtBound.ok) {
      expect(jsonAtBound.diagnostics.some((d) => d.code === 'JSON_INGEST_ERROR')).toBe(false);
      expect(jsonAtBound.diagnostics.some((d) => d.code === 'SCHEMA_INVALID')).toBe(true);
    }

    const jsonOver = compileDocument(nestedObjectText(MAX_NESTING_DEPTH + 1), 'json');
    expect(jsonOver.ok).toBe(false);
    if (!jsonOver.ok) {
      const [diagnostic] = jsonOver.diagnostics;
      expect(diagnostic?.code).toBe('JSON_INGEST_ERROR');
      expect(diagnostic?.detail).toMatch(/nesting deeper than 128 levels/u);
      expect(diagnostic?.path.startsWith('$')).toBe(true);
    }

    const yamlAtBound = compileYaml(nestedYamlText(MAX_NESTING_DEPTH));
    expect(yamlAtBound.ok).toBe(false);
    if (!yamlAtBound.ok) {
      expect(yamlAtBound.diagnostics.some((d) => d.code === 'YAML_INGEST_ERROR')).toBe(false);
      expect(yamlAtBound.diagnostics.some((d) => d.code === 'SCHEMA_INVALID')).toBe(true);
    }

    const yamlOver = compileYaml(nestedYamlText(MAX_NESTING_DEPTH + 1));
    expect(yamlOver.ok).toBe(false);
    if (!yamlOver.ok) {
      const [diagnostic] = yamlOver.diagnostics;
      expect(diagnostic?.code).toBe('YAML_INGEST_ERROR');
      expect(diagnostic?.detail).toMatch(/nesting deeper than 128 levels/u);
      expect(diagnostic?.path.startsWith('$')).toBe(true);
    }
  });
});

/**
 * The container bound as the YAML front door enforces it.
 *
 * The `yaml` parser nests its own syntax tree, so a document's depth has two consumers: the walk
 * that reads tags and duplicate keys out of the tree, and the profile's walk over the resolved
 * value. Both count `YAMLMap`/`YAMLSeq` containers, root at one, and both refuse 129. These cases
 * pin the pair: a duplicate key is located with its exact path while the tree is at or under the
 * bound, and one container deeper is refused as nesting before anything is read from it, so the
 * answer does not depend on how much call stack this host has left.
 */
describe('the YAML front door nesting bound', () => {
  it('reports a duplicate key in the deepest admitted mapping with its exact path and key', () => {
    const diagnostic = yamlRefusal(duplicateKeyYamlText(MAX_NESTING_DEPTH));
    expect(diagnostic.detail).toBe(DUPLICATE_KEY_DETAIL);
    expect(diagnostic.path).toBe(`$${'.a'.repeat(MAX_NESTING_DEPTH - 1)}`);
    expect(diagnostic.offset).toBeTypeOf('number');
  });

  it('refuses a duplicate key that needs one mapping more than the profile admits', () => {
    const diagnostic = yamlRefusal(duplicateKeyYamlText(MAX_NESTING_DEPTH + 1));
    expect(diagnostic.detail).toMatch(/nesting deeper than 128 levels/u);
  });

  it('refuses nesting past the bound whichever side of it carries a duplicate key', () => {
    const deepBranch = nestedYamlText(MAX_NESTING_DEPTH)
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n');
    const sources = [`k: 1\nk: 2\ndeep:\n${deepBranch}\n`, `deep:\n${deepBranch}\nk: 1\nk: 2\n`];
    for (const source of sources) {
      expect(yamlRefusal(source).detail).toMatch(/nesting deeper than 128 levels/u);
    }
  });

  it('names where a document crosses the bound, not only that it did', () => {
    // The profile's walk over the resolved value refuses a deep tree with no source position, so
    // an offset can only come from the walk over the syntax tree: this pins that the bound is
    // enforced there, rather than left to the resolved value.
    const diagnostic = yamlRefusal(nestedYamlText(MAX_NESTING_DEPTH + 1));
    expect(diagnostic.detail).toMatch(/nesting deeper than 128 levels/u);
    expect(diagnostic.offset).toBeTypeOf('number');
  });

  it('locates a duplicate key under a sequence spine, and refuses one container deeper', () => {
    const admitted = yamlRefusal(duplicateKeyInSequenceYamlText(MAX_NESTING_DEPTH - 1));
    expect(admitted.detail).toBe(DUPLICATE_KEY_DETAIL);
    expect(admitted.path).toBe(`$${'[0]'.repeat(MAX_NESTING_DEPTH - 1)}`);

    const refused = yamlRefusal(duplicateKeyInSequenceYamlText(MAX_NESTING_DEPTH));
    expect(refused.detail).toMatch(/nesting deeper than 128 levels/u);
  });

  it('admits a sequence nested to the profile bound and refuses one level deeper', () => {
    const atBound = compileYaml(nestedYamlSequenceText(MAX_NESTING_DEPTH));
    expect(atBound.ok).toBe(false);
    if (!atBound.ok) {
      expect(atBound.diagnostics.some((d) => d.code === 'YAML_INGEST_ERROR')).toBe(false);
      expect(atBound.diagnostics.some((d) => d.code === 'SCHEMA_INVALID')).toBe(true);
    }

    const overBound = compileYaml(nestedYamlSequenceText(MAX_NESTING_DEPTH + 1));
    expect(overBound.ok).toBe(false);
    if (!overBound.ok) {
      const [diagnostic] = overBound.diagnostics;
      expect(diagnostic?.code).toBe('YAML_INGEST_ERROR');
      expect(diagnostic?.detail).toMatch(/nesting deeper than 128 levels/u);
    }
  });

  it('refuses a 10,000-level document with a duplicate key without throwing', () => {
    // The sequence spine is the linear spelling of the same shape: a mapping spine this deep
    // would be tens of megabytes of indentation, while `- ` costs two characters a level.
    // `DEEP - 1` sequences plus the mapping under them put the duplicate at container `DEEP`.
    let thrown: unknown;
    let result: CompileResult | undefined;
    try {
      result = compileYaml(duplicateKeyInSequenceYamlText(DEEP - 1));
    } catch (error) {
      thrown = error;
    }
    expect(thrown, 'the YAML door let an exception escape').toBeUndefined();
    expect(result?.ok).toBe(false);
    if (result === undefined || result.ok) return;
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe('YAML_INGEST_ERROR');
    expect(diagnostic?.detail).toMatch(/nesting deeper than 128 levels/u);
  });
});
