import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompileSuccess } from '@azx-pbc/axiom-compiler';
import {
  CONTROLS,
  canonicalHash,
  evaluate,
  evaluatePresentation,
  resolveSchemaLocale,
} from '@azx-pbc/axiom-runtime';
import type { Control, LookupPort, ScalarWireValue, SetResolution } from '@azx-pbc/axiom-runtime';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import type { RenderControlNode } from '@azx-pbc/axiom-react';
import { reactEntry } from './helpers.js';

/**
 * The extension seams a host may use without editing a package.
 *
 * Three claims are executed here: a host store satisfies `LookupPort` and answers a rule the
 * compiler typed against the table's declaration; a host adds a locale by declaring it in the
 * document and rendering through the compiled catalogue; and a host paints its own control
 * component for a declared control kind through the host-neutral tree. The fourth case pins the
 * boundary: a control kind the vocabulary does not name is a compiler refusal, so extending the
 * *vocabulary* is a package change rather than a host option.
 */

const REGION_TABLE = {
  tableId: 't_region',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['north', 'south'],
} as const;

const REGION_DOCUMENT = {
  schemaId: 's_region',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_region', primitive: 'string', control: 'text' }],
  datasets: [{ tableId: 't_region', tableVersion: 1 }],
  messages: { 'validate.region': { en: 'Unknown region.' } },
  rules: [
    {
      ruleId: 'r_region_known',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_region',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.region',
      expr: 'in_set(t_region, f_region)',
    },
  ],
} as const;

function compiled(document: unknown, options?: Parameters<typeof compile>[1]): CompileSuccess {
  const result = compile(JSON.stringify(document), options);
  if (!result.ok) {
    throw new Error(`fixture did not compile: ${JSON.stringify(result.diagnostics, null, 2)}`);
  }
  return result;
}

/** One host store: a `Map` behind the four calls `LookupPort` states. */
function hostRegionStore(): {
  readonly port: LookupPort;
  readonly asked: readonly string[];
} {
  const asked: string[] = [];
  const values = new Set<string>(REGION_TABLE.values);
  const port: LookupPort = {
    contains(tableId: string, value: ScalarWireValue): SetResolution {
      asked.push(`${tableId}:${String(value)}`);
      const table = { tableId, tableVersion: 1, tableSha256: canonicalHash(REGION_TABLE) };
      return values.has(String(value))
        ? { outcome: 'MEMBER', table, key: [value] }
        : { outcome: 'ABSENT', table, key: [value] };
    },
    resolve() {
      throw new Error('this artifact resolves no keyed lookup');
    },
    decide() {
      throw new Error('this artifact resolves no decision table');
    },
    decideKeys() {
      throw new Error('this artifact resolves no decision table');
    },
  };
  return { port, asked };
}

describe('a host extends the system without patching a package', () => {
  it('answers a typed table through its own LookupPort', () => {
    const dataset = compileDataset({ format: 'json', text: JSON.stringify(REGION_TABLE) });
    expect(dataset.ok).toBe(true);
    if (!dataset.ok) return;
    const { schema } = compiled(REGION_DOCUMENT, { datasets: [dataset.dataset.declaration] });
    const { port, asked } = hostRegionStore();

    const member = evaluate(schema, { values: { f_region: 'north' } }, { lookup: port });
    expect(member.status).toBe('PASS');
    expect(member.rules[0]?.status).toBe('PASS');

    const absent = evaluate(schema, { values: { f_region: 'west' } }, { lookup: port });
    expect(absent.status).toBe('FAIL');
    // The report states which table version answered and whether it matched, so a host store and
    // the in-memory one are audited the same way.
    expect(absent.lookups).toEqual([
      {
        tableId: 't_region',
        tableVersion: 1,
        tableSha256: canonicalHash(REGION_TABLE),
        key: ['west'],
        hit: false,
        matchedRowId: null,
      },
    ]);
    expect(asked).toEqual(['t_region:north', 't_region:west']);
  });

  it('adds a locale by declaring it in the document, and renders through the catalogue', () => {
    const document = {
      schemaId: 's_locale',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en', 'es'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      messages: {
        'message.one': { en: 'One note', es: 'Una nota' },
        'message.count': {
          en: '{count, plural, one {# note} other {# notes}}',
          es: '{count, plural, one {# nota} other {# notas}}',
        },
      },
    };
    const { schema } = compiled(document);
    // The host adds no locale data and reads no `Intl`: the declaration and the compiled
    // catalogue are the whole extension.
    expect(formatCatalogueMessage(schema, 'message.one', 'es')).toBe('Una nota');
    expect(formatCatalogueMessage(schema, 'message.one', 'es-MX')).toBe('Una nota');
    expect(formatCatalogueMessage(schema, 'message.count', 'es', { count: 2 })).toBe('2 notas');
    expect(formatCatalogueMessage(schema, 'message.count', 'en', { count: 1 })).toBe('1 note');
    // A tag the catalogue does not carry falls back to the declared default, and a host that
    // would rather refuse asks the selector directly.
    expect(formatCatalogueMessage(schema, 'message.one', 'fr')).toBe('One note');
    expect(resolveSchemaLocale(schema, 'fr')).toEqual({ ok: true, locale: 'en', match: 'default' });
    expect(resolveSchemaLocale(schema, 'fr', { strict: true })).toEqual({
      ok: false,
      reason: 'unsupported_tag',
    });
  });

  it('paints its own component for a declared control through the host-neutral tree', async () => {
    const react = await reactEntry();
    const document = {
      schemaId: 's_controls',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          labelKey: 'field.sig',
          // Mandatory since the coverage contract: a signature is only as strong as the
          // targets it declares, so a capture with no `covers` is not a document.
          covers: ['f_note'],
        },
      ],
      messages: {
        'field.note': { en: 'Note' },
        'field.sig': { en: 'Signature' },
        'layout.details': { en: 'Details' },
      },
      layout: [
        {
          kind: 'section',
          titleKey: 'layout.details',
          children: [
            { kind: 'field', fieldId: 'f_note' },
            { kind: 'field', fieldId: 'f_sig' },
          ],
        },
      ],
    } as const;
    const { schema } = compiled(document);
    const views = evaluatePresentation(schema, { values: {} }, { tier: 'client' });
    const nodes = react.renderLayout({
      layout: views,
      fields: schema.fields,
      translate: (key) => formatCatalogueMessage(schema, key, 'en'),
    });
    const section = nodes[0];
    if (section?.kind !== 'section') throw new Error('the fixture renders no section');
    const controls = section.children.filter((node) => node.kind === 'field');
    expect(controls.map((node) => node.control)).toEqual(['text', 'signature_capture']);

    const painted = controls.map((node) => HOST_RENDERERS[node.control](node));
    expect(painted[0]).toBe(
      '<input data-field="f_note" data-control="text" data-label="Note" aria-describedby="" />',
    );
    // The host's own component wins for the one control it overrides, and it reads only the
    // node's public members — the declaration, the label and the resolved hints.
    expect(painted[1]).toBe(
      '<signature-pad data-field="f_sig" data-label="Signature" data-keyboard="default"></signature-pad>',
    );
    // Every control the runtime publishes has a host renderer: the vocabulary is finite, and the
    // record is where a new control breaks the build instead of rendering nothing.
    expect(Object.keys(HOST_RENDERERS).sort()).toEqual([...CONTROLS].sort());
  });

  it('refuses a control kind the vocabulary does not name, and one the primitive does not admit', () => {
    // A name outside the closed vocabulary is stopped by the metaschema's `enum` before the
    // semantic check runs. The diagnostic lists every valid control, which is what a host needs,
    // but it is raw JSON-Schema wording and offers no suggestion.
    const unknown = compile(
      JSON.stringify({
        schemaId: 's_custom',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_sig', primitive: 'signature_ref', control: 'signature_pad' }],
      }),
    );
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    const refused = unknown.diagnostics[0];
    expect(refused).toMatchObject({
      code: 'SCHEMA_INVALID',
      path: '$.fields[0].control',
      keyword: 'enum',
    });
    expect(refused?.detail).toContain('signature_capture');
    expect(refused?.suggestions).toBeUndefined();

    // A control the primitive does not admit reaches the semantic predicate, which names the
    // field, the declared control and the one the primitive accepts.
    const mismatched = compile(
      JSON.stringify({
        schemaId: 's_mismatch',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_amount', primitive: 'money', control: 'text', currency: 'USD', scale: 2 },
        ],
      }),
    );
    expect(mismatched.ok).toBe(false);
    if (mismatched.ok) return;
    expect(mismatched.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'INVALID_CONTROL',
        path: '$.fields[0].control',
        expected: 'money',
      }),
    );
    // The boundary a host cannot cross without a package release: the closed vocabulary.
    expect((CONTROLS as readonly string[]).includes('signature_pad')).toBe(false);
  });
});

/** One host renderer per declared control: the adapter a host ships for its design system. */
type HostRender = (node: RenderControlNode) => string;

function defaultRender(node: RenderControlNode): string {
  return `<input data-field="${node.fieldId}" data-control="${node.control}" data-label="${node.label}" aria-describedby="" />`;
}

function signaturePad(node: RenderControlNode): string {
  return `<signature-pad data-field="${node.fieldId}" data-label="${node.label}" data-keyboard="${node.hints.native.keyboardType}"></signature-pad>`;
}

/**
 * A complete host adapter.
 *
 * The `Record<Control, …>` annotation is the seam: a control added to the runtime's tuple fails
 * this file's typecheck, which is the build telling the host its design system needs one entry —
 * rather than the form silently painting nothing for a control the schema now admits.
 */
const HOST_RENDERERS: Readonly<Record<Control, HostRender>> = {
  text: defaultRender,
  textarea: defaultRender,
  email: defaultRender,
  phone: defaultRender,
  url: defaultRender,
  password: defaultRender,
  barcode: defaultRender,
  quantity: defaultRender,
  slider: defaultRender,
  time: defaultRender,
  duration: defaultRender,
  address: defaultRender,
  map: defaultRender,
  select: defaultRender,
  radio: defaultRender,
  checkbox: defaultRender,
  combobox: defaultRender,
  switch: defaultRender,
  integer: defaultRender,
  decimal: defaultRender,
  money: defaultRender,
  date: defaultRender,
  datetime: defaultRender,
  media_capture: defaultRender,
  signature_capture: signaturePad,
  multiselect: defaultRender,
  rank: defaultRender,
  tags: defaultRender,
  rating: defaultRender,
  likert: defaultRender,
  percentage: defaultRender,
  timeslot: defaultRender,
};
