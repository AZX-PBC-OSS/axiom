import { readFileSync } from 'node:fs';
import path from 'node:path';
import { evaluate, parseRestrictedJson, readArtifact } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * An artifact this runtime cannot understand is refused, not partially evaluated.
 *
 * Three shapes are covered, on the retained v1 artifact rather than a synthetic object so the
 * test speaks about a real document:
 *
 * - a higher `exprVersion` (a future language) and a lower one (a language this build never
 *   implemented), both naming the version the artifact states and the one this runtime implements;
 * - a `schemaVersion` no compiler can emit (zero or negative — the metaschema's lower bound is 1),
 *   which would otherwise become a report claiming an edition no authority issued;
 * - a root member this v1 build does not declare, which a later release could have added to change
 *   a decision and which must not be silently ignored.
 *
 * Each case is checked through `readArtifact` (the host's rehydration door) and `evaluate` (the
 * entry that would otherwise run rules), so the refusal is proven to happen before a rule reports.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const RETAINED = path.join(repoRoot, 'spec/release/retained/v1');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function retainedArtifact(): Readonly<Record<string, unknown>> {
  const parsed = parseRestrictedJson(readFileSync(path.join(RETAINED, 'artifact.json'), 'utf8'));
  if (!isRecord(parsed)) throw new Error('the retained artifact is not an object');
  return parsed;
}

/**
 * The cast a host produces by rehydrating storage. The runtime's receipt exists because that cast
 * erases the type, so the test hands the entry exactly what such a host hands it.
 */
function asArtifact(value: unknown): CompiledSchema {
  return value as CompiledSchema;
}

interface RefusalCase {
  readonly label: string;
  readonly patch: Readonly<Record<string, unknown>>;
  readonly path: string;
  readonly names: readonly string[];
}

const CASES: readonly RefusalCase[] = [
  {
    label: 'a future Expr version',
    patch: { exprVersion: 2 },
    path: '$.exprVersion',
    names: ['exprVersion 2', 'implements 1'],
  },
  {
    label: 'an Expr version below the first',
    patch: { exprVersion: 0 },
    path: '$.exprVersion',
    names: ['exprVersion 0', 'implements 1'],
  },
  {
    label: 'an Expr version stated as text',
    patch: { exprVersion: '2' },
    path: '$.exprVersion',
    names: ['exprVersion "2"', 'implements 1'],
  },
  {
    label: 'a schemaVersion below the first edition',
    patch: { schemaVersion: 0 },
    path: '$.schemaVersion',
    names: ['schemaVersion 0', 'positive safe integer'],
  },
  {
    label: 'a negative schemaVersion',
    patch: { schemaVersion: -1 },
    path: '$.schemaVersion',
    names: ['schemaVersion -1', 'positive safe integer'],
  },
  {
    label: 'a fractional schemaVersion',
    patch: { schemaVersion: 1.5 },
    path: '$.schemaVersion',
    names: ['integer schemaVersion'],
  },
  {
    label: 'a root member v1 does not declare',
    patch: { futureBehavior: { kind: 'stricter' } },
    path: '$.futureBehavior',
    names: ['futureBehavior', 'exprVersion 1 does not declare'],
  },
];

describe('an artifact the runtime does not understand', () => {
  it.each(CASES)('refuses $label before any rule runs', (testCase) => {
    const broken = { ...retainedArtifact(), ...testCase.patch };

    const admission = readArtifact(broken);
    expect(admission.ok).toBe(false);
    if (admission.ok) return;
    expect(admission.refusal.code).toBe('ENGINE_ERROR');
    expect(admission.refusal.path).toBe(testCase.path);
    for (const name of testCase.names) {
      expect(admission.refusal.detail, name).toContain(name);
    }

    expect(() =>
      evaluate(asArtifact(broken), {
        values: {
          f_category: 'standard',
          f_quantity: 3,
          f_rows: [{ f_row_label: 'alpha', f_row_value: 2 }],
        },
      }),
    ).toThrow(new RegExp(testCase.names[0] ?? ''));
  });

  it('admits an author edition it has not seen, because schemaVersion is the author’s', () => {
    // `schemaVersion` is not the language's: a host retains every published edition and resolves
    // the record against it (`EVOL-1.1.1`, `EVOL-5.1.5`). Refusing an edition this build has not
    // met would break retention; only a value no compiler can emit is refused above.
    const admission = readArtifact({ ...retainedArtifact(), schemaVersion: 999 });
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    expect(admission.artifact.schemaVersion).toBe(999);
  });
});
