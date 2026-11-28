import { describe, expect, it } from 'vitest';
import { inspectDeps } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { freezeArtifact } from '../../dist/graph/freeze.js';

/**
 * The freeze an identity-keyed cache rests on.
 *
 * `freezeArtifact` runs once per artifact, before the dependency inspection and the declaration
 * index key anything by its identity. It therefore cannot use `freezeTree`'s node-level
 * `Object.isFrozen` shortcut: that shortcut is sound for a tree `freezeTree` froze itself
 * (children before parent), but a caller who froze the artifact's root — or a host that froze its
 * own input — leaves every nested declaration mutable, and a cache keyed by a mutable tree would
 * answer for a tree that changed under it.
 */

const RULE: CompiledRule = {
  ruleId: 'r_total',
  kind: 'compute',
  scope: 'field',
  fieldId: 'f_total',
  evaluateOn: 'client',
  expr: {
    kind: 'call',
    op: 'sum',
    args: [{ kind: 'path', path: 'f_items' }],
  },
};

function artifact(): CompiledSchema {
  const inner: CompiledField = { fieldId: 'f_points', primitive: 'integer', control: 'integer' };
  return {
    schemaId: 'freeze_artifact',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }, inner],
      },
    ],
    rules: [RULE],
    messages: { 'validate.total': { en: { source: 'total', nodes: [], locale: 'en' } } },
  };
}

describe('a caller-frozen root does not shorten the freeze', () => {
  it('freezes every nested declaration of an artifact whose root was already frozen', () => {
    const compiled = artifact();
    const array = compiled.fields[1];
    const rule = compiled.rules?.[0];
    if (array === undefined || rule === undefined)
      throw new Error('the fixture lost a declaration');

    // A shallow freeze is what a caller can do without reaching into the artifact: the root is
    // frozen and every reference below it is still writable.
    Object.freeze(compiled);
    expect(Object.isFrozen(array)).toBe(false);
    expect(Object.isFrozen(array.fields)).toBe(false);

    freezeArtifact(compiled);

    expect(Object.isFrozen(compiled)).toBe(true);
    expect(Object.isFrozen(compiled.fields)).toBe(true);
    expect(Object.isFrozen(array)).toBe(true);
    expect(Object.isFrozen(array.fields)).toBe(true);
    expect(Object.isFrozen(array.fields?.[1])).toBe(true);
    expect(Object.isFrozen(compiled.rules)).toBe(true);
    expect(Object.isFrozen(rule)).toBe(true);
    expect(Object.isFrozen(compiled.messages)).toBe(true);
  });

  it('holds the inspection output whole when the artifact root was frozen first', () => {
    const compiled = artifact();
    Object.freeze(compiled);
    const inspected = inspectDeps(compiled);
    expect(inspected.ok).toBe(true);
    expect(Object.isFrozen(inspected)).toBe(true);
    if (!inspected.ok) return;
    expect(Object.isFrozen(inspected.report)).toBe(true);
    expect(Object.isFrozen(inspected.report.rules)).toBe(true);
    expect(Object.isFrozen(inspected.report.rules[0])).toBe(true);
    expect(Object.isFrozen(inspected.report.rules[0]?.reads)).toBe(true);
    // One artifact, one inspection: a second call answers with the object the cache holds.
    expect(inspectDeps(compiled)).toBe(inspected);
  });
});

describe('a cycle the freeze did not create still terminates', () => {
  it('walks a self-referencing artifact once and freezes it', () => {
    // A cycle is not a shape a compiled artifact has, but `freezeArtifact` is a public graph
    // entry and must not turn a malformed input into a stack overflow where `freezeTree` would
    // not: the walk is total on whatever object graph it is handed.
    const compiled: CompiledSchema & { loop?: unknown } = {
      schemaId: 'freeze_cycle',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [],
    };
    compiled.loop = compiled;

    expect(() => freezeArtifact(compiled)).not.toThrow();
    expect(Object.isFrozen(compiled)).toBe(true);
  });
});
