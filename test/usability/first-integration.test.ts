import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, publishReport, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { CompileSuccess } from '@azx-pbc/axiom-compiler';
import {
  evaluate,
  evaluatePresentation,
  evaluateSubmission,
  exportSubmission,
  resolveSchemaLocale,
} from '@azx-pbc/axiom-runtime';
import type { EvaluationInput } from '@azx-pbc/axiom-runtime';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import { REPOSITORY_ROOT, reactEntry } from './helpers.js';

/**
 * The five-minute path in `docs/integration/README.md`, executed.
 *
 * Every call below is a public entry: `@azx-pbc/axiom-compiler` for the build step,
 * `@azx-pbc/axiom-runtime` (and its `./messages` door) for evaluation and presentation, and
 * `@azx-pbc/axiom-react` for the host-neutral tree. The first case reads the generated
 * `docs/llms.txt` itself, so the page's two fences are proven to be the document `compile()`
 * takes and the vector the docs gate executes.
 */

const LLMS_PAGE = readFileSync(join(REPOSITORY_ROOT, 'docs', 'llms.txt'), 'utf8');

/** The body of the first fenced block that opens with `language`. */
function fence(language: string): string {
  const match = new RegExp('```' + language + '\\n([\\s\\S]*?)```').exec(LLMS_PAGE);
  const body = match?.[1];
  if (body === undefined) throw new Error(`docs/llms.txt has no \`\`\`${language} block`);
  return body;
}

/**
 * The same form after the guide's later steps add a second locale, a label, a layout and the
 * evidence a publish gate requires.
 */
const GUIDED_DOCUMENT = {
  schemaId: 's_example',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'es'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: 'f_note',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.note',
    },
  ],
  messages: {
    'validate.note': {
      en: 'The note is longer than 200 characters.',
      es: 'La nota supera los 200 caracteres.',
    },
    'field.note': { en: 'Note', es: 'Nota' },
    'layout.details': { en: 'Details', es: 'Detalles' },
  },
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.details',
      children: [{ kind: 'field', fieldId: 'f_note' }],
    },
  ],
  rules: [
    {
      ruleId: 'r_note_length',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.note',
      expr: 'len(f_note) <= 200',
      testCases: [
        { caseId: 'c_long', values: { f_note: 'x'.repeat(201) }, expected: 'FAIL' },
        { caseId: 'c_ok', values: { f_note: 'ok' }, expected: 'PASS' },
      ],
    },
    {
      ruleId: 'r_note_present',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.note',
      expr: 'len(f_note) > 0',
      testCases: [
        { caseId: 'c_empty', values: { f_note: '' }, expected: 'FAIL' },
        { caseId: 'c_filled', values: { f_note: 'ok' }, expected: 'PASS' },
      ],
    },
  ],
} as const;

function compiled(document: unknown): CompileSuccess {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      `the guide's document did not compile: ${JSON.stringify(result.diagnostics, null, 2)}`,
    );
  }
  return result;
}

describe('the five-minute path', () => {
  it('compiles the bare document llms.txt prints, and refuses its vector wrapper', () => {
    // The page prints the document `compile()` takes as a bare JSON object...
    const bareText = fence('json');
    const bare = compile(bareText);
    expect(bare.ok).toBe(true);
    if (!bare.ok) return;
    expect(bare.schema.schemaId).toBe('s_example');
    expect(bare.schema.fields.map((field) => field.fieldId)).toEqual(['f_note']);
    expect(bare.deps.rules.map((rule) => rule.ruleId)).toEqual(['r_note_length']);
    // A compile states declared evidence, never a verdict; `ready` is `verifyPublishReadiness`'s.
    expect('ready' in bare).toBe(false);
    expect(bare.declaredEvidence.gaps.map((gap) => gap.kind)).toEqual(['no_evidence']);

    // ...and the same document again inside the executed vector, where `schema` is the document
    // and `input`/`env`/`expect` are the record and outcome the docs gate checks.
    const vectorText = fence('axiom-schema');
    const vector = JSON.parse(vectorText) as { readonly schema: unknown };
    expect(vector.schema).toEqual(JSON.parse(bareText));
    expect(compile(JSON.stringify(vector.schema)).ok).toBe(true);

    // `compile()` reads a document: handed the whole vector it reports the one mistake — the
    // file is a vector, and its `schema` member is the document the command was asked to check —
    // rather than reading the wrapper as a root that is missing every member and carrying four
    // it cannot admit.
    const wrapper = compile(vectorText);
    expect(wrapper.ok).toBe(false);
    if (wrapper.ok) return;
    expect(wrapper.diagnostics).toHaveLength(1);
    const [refusal] = wrapper.diagnostics;
    expect(refusal?.code).toBe('SCHEMA_INVALID');
    expect(refusal?.path).toBe('$');
    expect(refusal?.detail).toContain('publish vector');
    expect(refusal?.detail).toContain('`schema` member');
  });

  it('evaluates one artifact at both tiers, and states a server check as DEFERRED on a device', () => {
    const { schema } = compiled(GUIDED_DOCUMENT);

    const server = evaluate(schema, { values: { f_note: 'ok' } }, { tier: 'server' });
    expect(server.status).toBe('PASS');
    expect(server.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
      ['r_note_length', 'PASS'],
      ['r_note_present', 'PASS'],
    ]);
    expect(server.reportHash).toMatch(/^[0-9a-f]{64}$/);

    const client = evaluate(schema, { values: { f_note: 'ok' } }, { tier: 'client' });
    expect(client.status).toBe('DEFERRED');
    expect(client.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
      ['r_note_length', 'PASS'],
      ['r_note_present', 'DEFERRED'],
    ]);
    expect(client.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'DEFERRED_SERVER_CHECK', ruleId: 'r_note_present' }),
    );
    // The two tiers disagree on purpose; the report is the one that says why.
    expect(client.reportHash).not.toBe(server.reportHash);
  });

  it('renders the chrome from the presentation channel and the host-neutral tree', async () => {
    const react = await reactEntry();
    const { schema } = compiled(GUIDED_DOCUMENT);
    const input = { values: { f_note: 'ok' } };
    const env = { tier: 'client' } as const;
    const translate = (key: string): string => formatCatalogueMessage(schema, key, 'es');

    const views = evaluatePresentation(schema, input, env);
    const nodes = react.renderLayout({ layout: views, fields: schema.fields, translate });
    expect(nodes.map((node) => node.kind)).toEqual(['section']);
    const section = nodes[0];
    expect(section?.kind).toBe('section');
    if (section?.kind !== 'section') return;
    expect(section.title).toBe('Detalles');
    const control = section.children[0];
    expect(control?.kind).toBe('field');
    if (control?.kind !== 'field') return;
    expect(control.fieldId).toBe('f_note');
    expect(control.control).toBe('text');
    expect(control.label).toBe('Nota');
    expect(control.hints.web.type).toBe('text');
    expect(control.nodeId).toBe('layout[0].children[0]');

    const summary = react.renderErrorSummary({
      errors: [{ fieldId: 'f_note', message: 'La nota supera los 200 caracteres.' }],
      fields: schema.fields,
      translate,
      idPrefix: 'claim-form',
    });
    expect(summary?.items).toEqual([
      {
        fieldId: 'f_note',
        label: 'Nota',
        message: 'La nota supera los 200 caracteres.',
        targetId: 'claim-form-f_note',
      },
    ]);
    // The locale a host asked for resolves to a declared catalogue key, never its own tag.
    expect(resolveSchemaLocale(schema, 'es-MX')).toEqual({
      ok: true,
      locale: 'es',
      match: 'prefix',
    });
  });

  it('states publish readiness only from executed evidence, and names the missing branch', () => {
    const guided = compiled(GUIDED_DOCUMENT);
    const ready = verifyPublishReadiness(guided.schema);
    expect(ready.ready).toBe(true);
    expect(ready.coverage).toEqual([
      { ruleId: 'r_note_length', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
      { ruleId: 'r_note_present', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
    ]);
    const stored = publishReport(ready);
    expect(stored.ready).toBe(true);
    expect('vectors' in stored).toBe(false);

    // Drop the non-firing case: compile still accepts the document, and names the gap that
    // `verifyPublishReadiness` will refuse.
    const reduced = {
      ...GUIDED_DOCUMENT,
      rules: [
        { ...GUIDED_DOCUMENT.rules[0], testCases: [GUIDED_DOCUMENT.rules[0].testCases[0]] },
        GUIDED_DOCUMENT.rules[1],
      ],
    };
    const first = compile(JSON.stringify(reduced));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.declaredEvidence.gaps).toContainEqual(
      expect.objectContaining({
        kind: 'no_non_firing',
        ruleId: 'r_note_length',
        path: '$.rules[0].testCases',
      }),
    );
    const verdict = verifyPublishReadiness(first.schema);
    expect(verdict.ready).toBe(false);
    const gap = verdict.ready ? undefined : verdict.gaps[0];
    expect(gap?.detail).toContain('does not fire');
  });

  it('answers an untrusted body through the door, and shows what the typed door ignores', () => {
    const { schema } = compiled(GUIDED_DOCUMENT);
    const body: unknown = { values: { f_note: 'ok' }, tier: 'Server' };

    const door = evaluateSubmission(schema, body, { tier: 'client' });
    expect(door.outcome).toBe('refused');
    if (door.outcome === 'evaluated') return;
    expect(door.refusal).toEqual({
      code: 'ENGINE_ERROR',
      path: '$',
      detail: 'undeclared member "tier"',
    });

    // `evaluate` takes a value already in the wire contract. Handed the same parsed body it
    // refuses the member the door refuses — by throwing, because a value outside the contract is
    // programmer error at this door, not a record the author can fix. That is why untrusted input
    // goes to `evaluateSubmission` and never here: there the same member is a refusal a host can
    // read and report.
    const parsedBody: unknown = JSON.parse('{"values":{"f_note":"ok"},"tier":"Server"}');
    expect(() => evaluate(schema, parsedBody as EvaluationInput, { tier: 'client' })).toThrow(
      /undeclared member "tier"/u,
    );

    const accepted = evaluateSubmission(schema, { values: { f_note: 'ok' } }, { tier: 'server' });
    expect(accepted.outcome).toBe('evaluated');
    if (accepted.outcome === 'refused') return;
    expect(accepted.report.reportHash).toBe(
      evaluate(schema, accepted.input, accepted.env).reportHash,
    );
    expect(exportSubmission(schema, accepted.input, accepted.env)).toEqual({ f_note: 'ok' });
  });
});
