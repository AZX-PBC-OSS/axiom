import type {
  AccessEntry,
  AccessOverlay,
  CapturedSignature,
  CompiledField,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { beforeAll, describe, expect, it } from 'vitest';
import { importSnippet } from './doc-snippet.js';

/**
 * The public-forms guide's anonymous access helpers, executed against a nested record and array.
 *
 * The snippets are imported from the executable corpus, so a projection that stops walking nested
 * declarations fails here instead of exposing internal members to anonymous visitors.
 */

const FILE = 'docs/integration/public-forms.md';

interface AnonymousAccessModule {
  readonly anonymousAccessEntries: (
    compiled: CompiledSchema,
    overlay?: AccessOverlay,
  ) => readonly AccessEntry[];
}

type ConsentDecision =
  | { readonly ok: true; readonly reportHash: string; readonly behaviorHash: string }
  | { readonly ok: false; readonly code: string; readonly detail: string };

interface ConsentAcceptanceModule {
  readonly acceptAnonymousConsent: (params: {
    readonly serverArtifact: CompiledSchema;
    readonly overlay: AccessOverlay;
    readonly body: unknown;
    readonly heldValues: Readonly<Record<string, WireValue>>;
    readonly signatures: readonly CapturedSignature[];
    readonly recordDate: string;
  }) => ConsentDecision;
}

const FIELDS = [
  {
    fieldId: 'f_visitor_name',
    primitive: 'string',
    control: 'text',
  },
  {
    fieldId: 'f_private_record',
    primitive: 'record',
    fields: [{ fieldId: 'f_private_note', primitive: 'string', control: 'text' }],
  },
  {
    fieldId: 'f_private_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string' },
      { fieldId: 'f_row_secret', primitive: 'string' },
    ],
  },
] satisfies readonly CompiledField[];

const COMPILED: CompiledSchema = {
  schemaId: 'public_forms_doc_snippet_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
};

const OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'hidden',
  rules: [{ kind: 'exact', match: 'f_visitor_name', access: 'read_write' }],
};

let anonymousAccessEntries: AnonymousAccessModule['anonymousAccessEntries'];
let acceptAnonymousConsent: ConsentAcceptanceModule['acceptAnonymousConsent'];

beforeAll(async () => {
  const access = await importSnippet<AnonymousAccessModule>(FILE, 'anonymousAccessEntries');
  const consent = await importSnippet<ConsentAcceptanceModule>(FILE, 'acceptAnonymousConsent');
  anonymousAccessEntries = access.anonymousAccessEntries;
  acceptAnonymousConsent = consent.acceptAnonymousConsent;
});

describe('the public-forms anonymous access snippets', () => {
  it('projects nested record and array members as hidden under a default-hidden overlay', () => {
    expect(anonymousAccessEntries(COMPILED, OVERLAY)).toEqual([
      { fieldId: 'f_private_note', access: 'hidden' },
      { fieldId: 'f_private_record', access: 'hidden' },
      { fieldId: 'f_private_rows', access: 'hidden' },
      { fieldId: 'f_row_key', access: 'hidden' },
      { fieldId: 'f_row_secret', access: 'hidden' },
      { fieldId: 'f_visitor_name', access: 'read_write' },
    ]);
  });

  it.each<{
    readonly name: string;
    readonly values: Readonly<Record<string, WireValue>>;
    readonly path: string;
  }>([
    {
      name: 'a nested record',
      values: { f_private_record: { f_private_note: 'staff only' } },
      path: '$.values.f_private_record',
    },
    {
      name: 'a nested array',
      values: {
        f_private_rows: [{ f_row_key: 'r1', f_row_secret: 'staff only' }],
      },
      path: '$.values.f_private_rows',
    },
  ])('refuses a tampered submission carrying $name', ({ values, path }) => {
    const decision = acceptAnonymousConsent({
      serverArtifact: COMPILED,
      overlay: OVERLAY,
      body: { values: { f_visitor_name: 'Ada', ...values } },
      heldValues: {},
      signatures: [],
      recordDate: '2026-12-26',
    });

    expect(decision.ok).toBe(false);
    if (decision.ok) return;
    expect(decision.code).toBe('ACCESS_DENIED');
    expect(decision.detail).toContain(path);
  });
});
