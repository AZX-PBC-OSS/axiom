import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import { compile, compileOverlay } from '@azx-pbc/axiom-compiler';
import type { OverlaySource } from '@azx-pbc/axiom-compiler';
import {
  artifactBehaviour,
  canonicalizeRestricted,
  canonicalHash,
  evaluate,
  parseRestrictedJson,
  readArtifact,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport } from '@azx-pbc/axiom-runtime';

/**
 * `spec/semantics/evolution-v1.md` section 4.
 *
 * Each case quotes the clause it decides, and the fixtures are whole documents rather than
 * fragments so a composition passes the same ingestion, metaschema and semantic walks a
 * single-document compile does.
 */

const BASE = {
  schemaId: 'overlay_fixture',
  schemaVersion: 3,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_site', primitive: 'string', control: 'text' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_kind',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'a', labelKey: 'm.a' },
        { code: 'b', labelKey: 'm.b' },
      ],
    },
    {
      fieldId: 'f_sign',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_note'],
    },
  ],
  messages: {
    'm.a': { en: 'Kind A' },
    'm.b': { en: 'Kind B' },
    'm.check': { en: 'Choose A.' },
  },
  rules: [
    {
      ruleId: 'r_kind',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_kind',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_kind == "a"',
    },
  ],
} as const;

const TENANT = {
  schemaVersion: 4,
  fields: [
    { fieldId: 'f_tenant', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_kind',
      options: [
        { code: 'a', labelKey: 'm.a' },
        { code: 'b', labelKey: 'm.b' },
      ],
    },
  ],
  messages: { 'm.b': { en: 'Kind B' } },
  rules: [
    {
      ruleId: 'r_tenant',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_tenant',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'm.b',
      expr: 'f_tenant != ""',
    },
  ],
  context: { roots: [{ path: 'tenant.region', primitive: 'string' }] },
  layout: [{ kind: 'field', fieldId: 'f_tenant' }],
} as const;

const PROCESS = {
  schemaVersion: 9,
  fields: [{ fieldId: 'f_process', primitive: 'integer', control: 'integer' }],
  rules: [
    {
      ruleId: 'r_process',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_process',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'm.b',
      expr: 'f_process >= 0',
    },
  ],
  layout: [{ kind: 'field', fieldId: 'f_process' }],
} as const;

function overlay(overlayId: string, document: unknown): OverlaySource {
  return { overlayId, source: JSON.stringify(document) };
}

function compiled(overlays: readonly OverlaySource[] = []) {
  const result = compileOverlay(JSON.stringify(BASE), overlays);
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => entry.code).join(', '));
  }
  return result;
}

function artifact(overlays: readonly OverlaySource[] = []): CompiledSchema {
  return compiled(overlays).schema;
}

function refusal(overlays: readonly OverlaySource[]) {
  const result = compileOverlay(JSON.stringify(BASE), overlays);
  if (result.ok) throw new Error('the layered compile was expected to refuse');
  return result.diagnostics;
}

function detailOf(diagnostics: readonly { detail: string }[]): string {
  return diagnostics.map((entry) => entry.detail).join('; ');
}

describe('[EVOL-4.1.1] "A configuration is compiled from a base schema plus an ordered set of overlays"', () => {
  it('adds every declaration the overlays state and keeps the base', () => {
    const schema = artifact([overlay('tenant', TENANT), overlay('process', PROCESS)]);
    expect(schema.fields.map((field) => field.fieldId)).toEqual([
      'f_site',
      'f_note',
      'f_kind',
      'f_sign',
      'f_tenant',
      'f_process',
    ]);
    expect(schema.rules?.map((rule) => rule.ruleId)).toEqual(['r_kind', 'r_tenant', 'r_process']);
    expect(schema.messages?.['m.b']).toBeDefined();
    expect(schema.context?.roots.map((root) => root.path)).toEqual(['tenant.region']);
    expect(schema.layout?.map((node) => (node.kind === 'field' ? node.fieldId : null))).toEqual([
      'f_tenant',
      'f_process',
    ]);
  });

  it('lets a later overlay read a declaration an earlier one added', () => {
    // The process rule names `f_tenant`, which only the tenant overlay declares. The composed
    // document is compiled once, so a later layer sees the earlier one.
    const processReadsTenant = {
      schemaVersion: 10,
      fields: [{ fieldId: 'f_process', primitive: 'integer', control: 'integer' }],
      rules: [
        {
          ruleId: 'r_process',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.b',
          expr: 'f_tenant != "" and f_process >= 0',
        },
      ],
    };
    const schema = artifact([overlay('tenant', TENANT), overlay('process', processReadsTenant)]);
    expect(schema.rules?.some((rule) => rule.ruleId === 'r_process')).toBe(true);
  });

  it('refuses a member an overlay cannot compose', () => {
    const diagnostics = refusal([
      overlay('tenant', { schemaVersion: 4, target: 'client', fields: [] }),
    ]);
    expect(diagnostics[0]?.code).toBe('OVERLAY_REFUSED');
    expect(detailOf(diagnostics)).toContain('overlay `tenant`');
    expect(detailOf(diagnostics)).toContain('`target`');
  });

  it('refuses an overlay that names another schema, quoting both documents', () => {
    const diagnostics = refusal([
      overlay('tenant', { schemaVersion: 4, schemaId: 'other_shop', fields: [] }),
    ]);
    expect(diagnostics[0]?.code).toBe('OVERLAY_REFUSED');
    expect(diagnostics[0]?.path).toBe('$.schemaId');
    expect(detailOf(diagnostics)).toContain('`other_shop`');
    expect(detailOf(diagnostics)).toContain('`overlay_fixture`');
  });

  it('spells a `schemaId` that is not a name as JSON rather than `[object Object]`', () => {
    const diagnostics = refusal([
      overlay('tenant', { schemaVersion: 4, schemaId: { name: 'other' }, fields: [] }),
    ]);
    expect(diagnostics[0]?.path).toBe('$.schemaId');
    expect(detailOf(diagnostics)).toContain('`{"name":"other"}`');
    expect(detailOf(diagnostics)).not.toContain('[object Object]');
  });

  it('reads every overlay through the restricted-JSON ingest and names the layer', () => {
    const result = compileOverlay(JSON.stringify(BASE), [
      {
        overlayId: 'tenant',
        source: '{"schemaVersion":4,"schemaVersion":5,"fields":[]}',
      },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(result.diagnostics[0]?.path).toBe('$.overlays[0].source');
    expect(detailOf(result.diagnostics)).toContain('overlay `tenant`');
  });

  it('bounds a huge overlayId in ingest refusal diagnostics', () => {
    const hugeId = 'a'.repeat(10_000);
    const result = compileOverlay(JSON.stringify(BASE), [
      {
        overlayId: hugeId,
        source: '{"schemaVersion":4,"schemaVersion":5,"fields":[]}',
      },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const detail = detailOf(result.diagnostics);
    expect(result.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(result.diagnostics[0]?.path).toBe('$.overlays[0].source');
    expect(detail).toContain(`overlay \`${'a'.repeat(64)}...\``);
    expect(detail.length).toBeLessThan(512);
  });

  it('bounds a huge invalid overlayId in identifier refusal diagnostics', () => {
    const hugeId = 'BAD_'.repeat(3_000);
    const result = compileOverlay(JSON.stringify(BASE), [overlay(hugeId, TENANT)]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const detail = detailOf(result.diagnostics);
    expect(result.diagnostics[0]?.code).toBe('OVERLAY_REFUSED');
    expect(result.diagnostics[0]?.path).toBe('$.overlays[0].overlayId');
    expect(detail).toContain(`received "${hugeId.slice(0, 64)}..."`);
    expect(detail.length).toBeLessThan(512);
  });
});

describe('an overlay entry the contract does not admit', () => {
  /**
   * `compileOverlay` states `OverlaySource[]`, but a JavaScript caller can hand over anything. The
   * door's contract is that a refusal is data, so a hostile entry earns a structured diagnostic
   * rather than a `TypeError` raised while reading a member of it.
   */
  const UNREADABLE_ENTRIES: readonly (readonly [string, unknown])[] = [
    ['null', null],
    ['text', 'tenant'],
    ['a number', 4],
    ['a list', []],
    ['an object that states no overlayId', { source: '{"schemaVersion":4}' }],
    ['an object whose overlayId is not text', { overlayId: 7, source: '{"schemaVersion":4}' }],
  ];

  it.each(UNREADABLE_ENTRIES)('refuses %s instead of throwing', (_shape, entry) => {
    const result = compileOverlay(JSON.stringify(BASE), [entry as OverlaySource]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'OVERLAY_REFUSED', path: '$.overlays[0]' }),
    ]);
  });

  it('refuses a source that is not text, naming the layer', () => {
    const entry: unknown = { overlayId: 'tenant', source: null };
    const result = compileOverlay(JSON.stringify(BASE), [entry as OverlaySource]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'OVERLAY_REFUSED', path: '$.overlays[0].source' }),
    ]);
    expect(detailOf(result.diagnostics)).toContain('overlay `tenant`');
    expect(detailOf(result.diagnostics)).toContain('received null');
  });

  it('refuses a hostile entry beside a well-formed one, reading neither into the composition', () => {
    const result = compileOverlay(JSON.stringify(BASE), [
      null as unknown as OverlaySource,
      overlay('tenant', TENANT),
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.path).toBe('$.overlays[0]');
  });
});

describe('[EVOL-4.1.1] ordering: base, then each overlay in the order supplied', () => {
  it('records the overlays in application order', () => {
    expect(compiled([overlay('tenant', TENANT), overlay('process', PROCESS)]).composition).toEqual({
      baseVersion: 3,
      overlays: [
        { overlayId: 'tenant', schemaVersion: 4 },
        { overlayId: 'process', schemaVersion: 9 },
      ],
    });
  });

  it('produces a different artifact when the order differs', () => {
    const forward = artifact([overlay('tenant', TENANT), overlay('process', PROCESS)]);
    const reversed = artifact([overlay('process', PROCESS), overlay('tenant', TENANT)]);
    expect(canonicalizeRestricted(forward)).not.toBe(canonicalizeRestricted(reversed));
    expect(reversed.composition?.overlays.map((entry) => entry.overlayId)).toEqual([
      'process',
      'tenant',
    ]);
    // The layout follows the same order, so the reordered artifact is not only a different
    // version report: the presentation it carries follows the composition.
    expect(reversed.layout?.map((node) => (node.kind === 'field' ? node.fieldId : null))).toEqual([
      'f_process',
      'f_tenant',
    ]);
  });

  it('composes two overlays that name one field, adding options', () => {
    const processAddsOption = {
      schemaVersion: 11,
      fields: [
        {
          fieldId: 'f_kind',
          options: [
            { code: 'a', labelKey: 'm.a' },
            { code: 'b', labelKey: 'm.b' },
            { code: 'c', labelKey: 'm.b' },
          ],
        },
      ],
    };
    const schema = artifact([overlay('tenant', TENANT), overlay('process', processAddsOption)]);
    const kind = schema.fields.find((field) => field.fieldId === 'f_kind');
    expect(kind?.options?.map((option) => option.code)).toEqual(['a', 'b', 'c']);
  });

  it('refuses a layer that would drop an option an earlier layer published', () => {
    const diagnostics = refusal([
      overlay('tenant', TENANT),
      overlay('process', {
        schemaVersion: 11,
        fields: [{ fieldId: 'f_kind', options: [{ code: 'a', labelKey: 'm.a' }] }],
      }),
    ]);
    expect(diagnostics[0]?.code).toBe('OVERLAY_REFUSED');
    expect(detailOf(diagnostics)).toContain('narrows `f_kind` options');
    expect(detailOf(diagnostics)).toContain('from [a, b] to [a]');
    expect(detailOf(diagnostics)).toContain('overlay `process`');
  });

  it('lets the later layer win a presentation member it states again', () => {
    const first = overlay('tenant', {
      schemaVersion: 4,
      fields: [{ fieldId: 'f_site', labelKey: 'm.a' }],
    });
    const second = overlay('process', {
      schemaVersion: 9,
      fields: [{ fieldId: 'f_site', labelKey: 'm.b' }],
    });
    const forward = artifact([first, second]);
    const reversed = artifact([second, first]);
    expect(forward.fields.find((field) => field.fieldId === 'f_site')?.labelKey).toBe('m.b');
    expect(reversed.fields.find((field) => field.fieldId === 'f_site')?.labelKey).toBe('m.a');
  });
});

describe('[EVOL-4.1.2] "An overlay MUST NOT remove a field ... and MUST NOT rename a `fieldId`"', () => {
  const signedBase = JSON.stringify(BASE);

  it('refuses removing a field a base signature covers and names the target', () => {
    const result = compileOverlay(signedBase, [
      overlay('tenant', { schemaVersion: 4, removeFields: ['f_note'] }),
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('OVERLAY_REFUSED');
    expect(detailOf(result.diagnostics)).toContain('overlay `tenant`');
    expect(detailOf(result.diagnostics)).toContain('`f_note`');
    expect(detailOf(result.diagnostics)).toContain('`f_sign` covers it');
  });

  it('refuses removing a field even when no declared signature covers it', () => {
    // The stricter reading: the compiler cannot see the host's retained signatures, so every
    // published identifier is protected rather than only the ones this document covers.
    const diagnostics = refusal([
      overlay('tenant', { schemaVersion: 4, removeFields: ['f_site'] }),
    ]);
    expect(detailOf(diagnostics)).toContain('removes field `f_site`');
    expect(detailOf(diagnostics)).not.toContain('covers it');
  });

  it('refuses renaming a fieldId', () => {
    const diagnostics = refusal([
      overlay('tenant', { schemaVersion: 4, renameFields: [{ from: 'f_site', to: 'f_location' }] }),
    ]);
    expect(diagnostics[0]?.code).toBe('OVERLAY_REFUSED');
    expect(detailOf(diagnostics)).toContain('renames field `f_site` to `f_location`');
    expect(detailOf(diagnostics)).toContain('overlay `tenant`');
  });

  it('allows hiding a field by a visibility rule, which keeps the identifier', () => {
    // `[EVOL-4.1.3]` permits hiding; `[EVOL-4.1.2]` forbids removal. A visible rule is the
    // difference between the two, and the compiled field is still declared.
    const schema = artifact([
      overlay('tenant', {
        schemaVersion: 4,
        rules: [
          {
            ruleId: 'r_hide_site',
            kind: 'visible',
            scope: 'field',
            fieldId: 'f_site',
            evaluateOn: 'client',
            expr: 'false',
          },
        ],
      }),
    ]);
    expect(schema.fields.some((field) => field.fieldId === 'f_site')).toBe(true);
    expect(schema.rules?.some((rule) => rule.ruleId === 'r_hide_site')).toBe(true);
  });
});

describe('[EVOL-4.1.3] "An overlay MAY narrow a validation ... It MUST NOT widen a safety shutoff"', () => {
  it('refuses a domain narrowing that could invalidate a retained value, with before and after', () => {
    const diagnostics = refusal([
      overlay('tenant', {
        schemaVersion: 4,
        fields: [
          {
            fieldId: 'f_kind',
            options: [{ code: 'a', labelKey: 'm.a' }],
          },
        ],
      }),
    ]);
    expect(detailOf(diagnostics)).toContain('narrows `f_kind` options');
    expect(detailOf(diagnostics)).toContain('from [a, b] to [a]');
  });

  it('refuses changing a field primitive, naming the before and after domain', () => {
    const diagnostics = refusal([
      overlay('tenant', {
        schemaVersion: 4,
        fields: [{ fieldId: 'f_site', primitive: 'integer', control: 'integer' }],
      }),
    ]);
    expect(detailOf(diagnostics)).toContain(
      'changes `f_site` primitive from "string" to "integer"',
    );
  });

  it('refuses relaxing a required field', () => {
    const baseWithRequired = JSON.stringify({
      ...BASE,
      fields: [{ fieldId: 'f_site', primitive: 'string', control: 'text', required: true }],
      rules: [],
      messages: { 'm.a': { en: 'Kind A' } },
    });
    const result = compileOverlay(baseWithRequired, [
      overlay('tenant', { schemaVersion: 4, fields: [{ fieldId: 'f_site', required: false }] }),
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(detailOf(result.diagnostics)).toContain('removes `required` from `f_site`');
  });

  it('accepts a narrowing validation', () => {
    const schema = artifact([
      overlay('tenant', {
        schemaVersion: 4,
        fields: [{ fieldId: 'f_note', minLength: 10, minLengthMessageKey: 'm.a' }],
      }),
    ]);
    expect(
      schema.rules?.some(
        (rule) => rule.ruleId === 'r_f_note_min_length' && rule.kind === 'validate',
      ),
    ).toBe(true);
  });

  it('refuses redeclaring a rule, which is how a block severity could be weakened', () => {
    const diagnostics = refusal([
      overlay('tenant', {
        schemaVersion: 4,
        rules: [
          {
            ruleId: 'r_kind',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_kind',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: 'f_kind == "a"',
          },
        ],
      }),
    ]);
    expect(detailOf(diagnostics)).toContain('redeclares rule `r_kind`');
    expect(detailOf(diagnostics)).toContain('weaken a safety shutoff');
  });
});

describe('[EVOL-4.1.4] "The compiled result reports the base version and each applied overlay version"', () => {
  it('carries the version report on the artifact and hashes it', () => {
    const schema = artifact([overlay('tenant', TENANT), overlay('process', PROCESS)]);
    expect(schema.schemaVersion).toBe(3);
    expect(schema.composition).toEqual({
      baseVersion: 3,
      overlays: [
        { overlayId: 'tenant', schemaVersion: 4 },
        { overlayId: 'process', schemaVersion: 9 },
      ],
    });
    const withoutComposition: CompiledSchema = (() => {
      const { composition: _composition, ...rest } = schema;
      return rest;
    })();
    expect(artifactBehaviour(schema).behaviorHash).not.toBe(
      artifactBehaviour(withoutComposition).behaviorHash,
    );
  });

  it('copies the report into an evaluation and covers it with reportHash', () => {
    const schema = artifact([overlay('tenant', TENANT), overlay('process', PROCESS)]);
    const report = evaluate(schema, { values: { f_process: 1 } }, { tier: 'server' });
    expect(report.composition).toEqual(schema.composition);
    const body: Record<string, unknown> = { ...report };
    delete body['reportHash'];
    expect(report.reportHash).toBe(canonicalHash(body));
  });

  it('replays to the same report bytes and hash', () => {
    const schema = artifact([overlay('tenant', TENANT), overlay('process', PROCESS)]);
    const first = evaluate(schema, { values: { f_process: 1 } }, { tier: 'server' });
    const second = evaluate(schema, { values: { f_process: 1 } }, { tier: 'server' });
    expect(replayFacts(second)).toEqual(replayFacts(first));
    expect(second.reportHash).toBe(first.reportHash);
  });

  it('states a composition the published report contract admits', () => {
    const schema = artifact([overlay('tenant', TENANT), overlay('process', PROCESS)]);
    const report = evaluate(schema, { values: { f_process: 1 } }, { tier: 'server' });
    const repoRoot = path.resolve(import.meta.dirname, '../../../..');
    const contract: unknown = parseRestrictedJson(
      readFileSync(path.join(repoRoot, 'spec/metaschema/report.v1.json'), 'utf8'),
    );
    const validator = new Validator(contract as Schema, '2020-12', false);
    const verdict = validator.validate(report);
    expect(verdict.valid, JSON.stringify(verdict.errors)).toBe(true);
  });

  it('refuses a malformed composition rather than sealing it into a report', () => {
    const schema = artifact([overlay('tenant', TENANT)]);
    const malformed = { ...schema, composition: { baseVersion: 3, overlays: [] } };
    expect(() => evaluate(malformed, { values: {} })).toThrow(/composition/);
  });
});

/** The report without its digest, as the replay comparison reads it. */
function replayFacts(report: EvaluationReport): Omit<EvaluationReport, 'reportHash'> {
  const { reportHash: _digest, ...facts } = report;
  return facts;
}

describe('determinism', () => {
  it('composes the same set twice to the same artifact bytes', () => {
    const first = artifact([overlay('tenant', TENANT), overlay('process', PROCESS)]);
    const second = artifact([overlay('tenant', TENANT), overlay('process', PROCESS)]);
    expect(canonicalizeRestricted(second)).toBe(canonicalizeRestricted(first));
  });

  it('returns exactly the base artifact for an empty overlay list', () => {
    const base = compile(JSON.stringify(BASE));
    if (!base.ok) throw new Error('the base did not compile');
    const layered = compiled([]);
    expect(canonicalizeRestricted(layered.schema)).toBe(canonicalizeRestricted(base.schema));
    expect(layered.schema.composition).toBeUndefined();
    expect('composition' in layered.schema).toBe(false);
    // No overlay was applied, so there is no configuration to report: the result states none,
    // exactly as the single-document compile does, and the artifact is still one the runtime
    // reads.
    expect(layered.composition).toBeUndefined();
    expect('composition' in layered).toBe(false);
    expect(readArtifact(layered.schema).ok).toBe(true);
  });
});

describe('both tiers compose offline', () => {
  const overlays = [overlay('tenant', TENANT), overlay('process', PROCESS)];

  it('compiles and evaluates a client-tier composition', () => {
    const result = compileOverlay(JSON.stringify(BASE), overlays, { target: 'client' });
    if (!result.ok) throw new Error('the client composition did not compile');
    expect(result.schema.target).toBe('client');
    const report = evaluate(result.schema, { values: { f_process: 1 } }, { tier: 'client' });
    const process = report.rules.find((rule) => rule.ruleId === 'r_process');
    expect(process?.status).toBe('DEFERRED');
    expect(report.composition).toEqual(result.composition);
  });

  it('compiles and evaluates a server-tier composition', () => {
    const result = compileOverlay(JSON.stringify(BASE), overlays, { target: 'server' });
    if (!result.ok) throw new Error('the server composition did not compile');
    const report = evaluate(result.schema, { values: { f_process: 1 } }, { tier: 'server' });
    const process = report.rules.find((rule) => rule.ruleId === 'r_process');
    expect(process?.status).toBe('PASS');
    expect(report.composition).toEqual(result.composition);
  });
});

describe('context root prefix normalization across overlays', () => {
  it('composes identical bare and context.-prefixed roots while preserving the earlier authored path verbatim', () => {
    const baseWithPrefixed = {
      ...BASE,
      context: { roots: [{ path: 'context.tenant', primitive: 'string' }] },
    };
    const result = compileOverlay(JSON.stringify(baseWithPrefixed), [
      overlay('tenant', {
        schemaVersion: 4,
        context: { roots: [{ path: 'tenant', primitive: 'string' }] },
      }),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.context?.roots).toEqual([{ path: 'context.tenant', primitive: 'string' }]);
  });

  it('refuses conflicting context root declarations across bare and context.-prefixed spellings', () => {
    const baseWithBare = {
      ...BASE,
      context: { roots: [{ path: 'tenant', primitive: 'string' }] },
    };
    const result = compileOverlay(JSON.stringify(baseWithBare), [
      overlay('tenant', {
        schemaVersion: 4,
        context: { roots: [{ path: 'context.tenant', primitive: 'integer' }] },
      }),
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('OVERLAY_REFUSED');
    expect(detailOf(result.diagnostics)).toContain('redeclares context root `context.tenant`');
  });
});
