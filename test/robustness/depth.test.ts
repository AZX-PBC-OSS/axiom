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
  nestedArray,
  nestedArrayText,
  nestedObject,
  nestedObjectText,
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
 * The YAML front door is measured separately. The `yaml` parser recurses before this repository
 * sees a value, so the nesting bound cannot run first; the assertion is therefore the invariant
 * the process needs — a tagged refusal, never an escaping exception — and the observed detail is
 * recorded in the report rather than asserted away.
 */

const DEEP = 10_000;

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
