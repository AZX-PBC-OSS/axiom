import { describe, expect, it } from 'vitest';
import {
  classifyArtifactDiff,
  compile,
  compileDataset,
  verifyPublishReadiness,
} from '@azx-pbc/axiom-compiler';
import type { ArtifactDiff } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  artifactBehaviour,
  asDecimalString,
  isRecord,
  isWireValue,
  upcastRecord,
} from '@azx-pbc/axiom-runtime';
import { artifactBehaviourDerivations } from '@azx-pbc/axiom-runtime/testing';
import type {
  CompiledSchema,
  LookupTableDocument,
  UpcastDecision,
  Upcasters,
} from '@azx-pbc/axiom-runtime';
import { diffAgainstPublished, serializeDocument } from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  AuthoringField,
  PublishedDiff,
  PublishedDiffResult,
} from '@azx-pbc/axiom-builder';

/**
 * A revision diff against the published edition.
 *
 * The contract is `spec/semantics/evolution-v1.md` `EVOL-1.1.1`: layout and copy may publish
 * without a version bump and a behaviour change may not. `EVOL-3.1.2` is the other half — a
 * published declaration is deprecated, never deleted — so a draft that drops one is refused
 * instead of being called a migration. The behaviour identity the answer rests on is
 * `artifactBehaviour`'s, so these cases also pin this answer against the one the publish gate
 * binds its evidence to.
 */

/** A published revision of one form: two fields, one validated measure, a title and a heading. */
function publishedDocument(): AuthoringDocument {
  return {
    schemaId: 'revision_form',
    schemaVersion: 1,
    exprVersion: 1,
    titleKey: 'form.title',
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal', labelKey: 'field.amount' },
      { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' },
    ],
    layout: [],
    messages: {
      'form.title': { en: 'Revision form' },
      'field.amount': { en: 'Amount' },
      'field.note': { en: 'Note' },
      'validate.amount': { en: 'Amount must be at least zero.' },
      'validate.note': { en: 'The note must name its author.' },
    },
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.amount',
        expr: 'f_amount >= 0',
        testCases: [
          { caseId: 'c_negative', values: { f_amount: '-1' }, expected: 'FAIL' },
          { caseId: 'c_positive', values: { f_amount: '1' }, expected: 'PASS' },
        ],
      },
    ],
  };
}

/** The published artifact, which the host retains under its own version (`EVOL-1.1.3`). */
function publishedArtifact(): CompiledSchema {
  const compiled = compile(serializeDocument(publishedDocument()));
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.schema;
}

/** A draft derived from the published document, edited as the caller states. */
function draftOf(edit: (document: AuthoringDocument) => AuthoringDocument): AuthoringDocument {
  return edit(publishedDocument());
}

/** A value transform that changes nothing, so a catalogue can state a transform for a hop. */
function identityUpcast(value: unknown): UpcastDecision {
  return isWireValue(value)
    ? { kind: 'value', value }
    : { kind: 'refused', detail: 'not a wire value' };
}

/** A diff, or the failure the case did not expect. */
function expectDiff(result: PublishedDiffResult): PublishedDiff {
  if (result.kind === 'refused') throw new Error(`refused: ${JSON.stringify(result.refusal)}`);
  return result.diff;
}

/** The `AxiomError` a call throws, so the invariant is asserted by code rather than by message. */
function catchAxiomError(run: () => unknown): AxiomError {
  try {
    run();
  } catch (cause) {
    if (cause instanceof AxiomError) return cause;
    throw cause;
  }
  throw new Error('expected an AxiomError');
}

describe('a draft that moves only presentation', () => {
  const edits: readonly (readonly [string, (document: AuthoringDocument) => AuthoringDocument])[] =
    [
      [
        'a layout node',
        (document) => ({
          ...document,
          layout: [{ kind: 'heading', titleKey: 'form.title' }],
        }),
      ],
      [
        'message text',
        (document) => ({
          ...document,
          messages: { ...document.messages, 'validate.amount': { en: 'Enter zero or more.' } },
        }),
      ],
      [
        'a field label key',
        (document) => ({
          ...document,
          fields: document.fields.map((field) =>
            field.fieldId === 'f_note' ? { ...field, labelKey: 'form.title' } : field,
          ),
        }),
      ],
    ];

  it.each(edits)('reports none and an equal behaviour hash for %s', (_name, edit) => {
    const published = publishedArtifact();
    const diff = expectDiff(diffAgainstPublished(published, draftOf(edit)));
    expect(diff.verdict).toBe('none');
    expect(diff.behaviorChanged).toBe(false);
    expect(diff.ruleChanged).toBe(false);
    expect(diff.publishedBehaviorHash).toBe(diff.draftBehaviorHash);
    expect(diff.publishedBehaviorHash).toBe(artifactBehaviour(published).behaviorHash);
    expect(diff.addedRules).toEqual([]);
    expect(diff.removedRules).toEqual([]);
    expect(diff.addedFields).toEqual([]);
    expect(diff.removedFields).toEqual([]);
    // A presentation-only revision asks nothing of recorded values: every member a migration could
    // be about — a domain, an option domain, a row key, a context root, a dataset pin — is a
    // behaviour member, so an unchanged identity cannot hide one.
    expect(diff.migrations).toEqual([]);
  });
});

describe('a behavioural change', () => {
  it('reports an added rule as additive at the edition that carries it', () => {
    const published = publishedArtifact();
    const draft = draftOf((document) => ({
      ...document,
      schemaVersion: 2,
      rules: [
        ...(document.rules ?? []),
        {
          ruleId: 'r_note',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.note',
          expr: 'present(f_note)',
        },
      ],
    }));
    const diff = expectDiff(diffAgainstPublished(published, draft));
    expect(diff.verdict).toBe('additive');
    expect(diff.behaviorChanged).toBe(true);
    expect(diff.ruleChanged).toBe(true);
    expect(diff.addedRules).toEqual(['r_note']);
    expect(diff.publishedBehaviorHash).not.toBe(diff.draftBehaviorHash);
    expect(diff.publishedVersion).toBe(1);
    expect(diff.draftVersion).toBe(2);
  });

  it('refuses a behaviour change that keeps the published edition', () => {
    // `EVOL-1.1.1`: a device resolving version 1 would evaluate a form version 1 never named.
    const published = publishedArtifact();
    const draft = draftOf((document) => ({
      ...document,
      rules: (document.rules ?? []).map((rule) => ({ ...rule, expr: 'f_amount > 0' })),
    }));
    const result = diffAgainstPublished(published, draft);
    expect(result).toEqual({
      kind: 'refused',
      refusal: { kind: 'version_not_advanced', publishedVersion: 1, draftVersion: 1 },
    });
  });
});

describe('a published field the draft no longer declares', () => {
  /** The published form with `f_note` absent and the edition advanced to `version`. */
  function withoutNote(version: number): AuthoringDocument {
    return draftOf((document) => ({
      ...document,
      schemaVersion: version,
      fields: document.fields.filter((field) => field.fieldId !== 'f_note'),
    }));
  }

  it('refuses the revision, because a deletion is not a transition the runtime can carry', () => {
    // `EVOL-3.1.2`: deleting a `fieldId` is forbidden. `relocateRecord` refuses the recorded value
    // of a declaration the target does not name (`field_unresolved`) before it reads any
    // catalogue, so a diff that called this publishable would promise a migration the runtime
    // will not perform. Retirement means deprecation, which keeps the id and the value relocatable.
    const result = diffAgainstPublished(publishedArtifact(), withoutNote(2));
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') throw new Error('the removal was not refused');
    expect(result.refusal).toEqual({
      kind: 'removal_forbidden',
      removedFields: ['f_note'],
    });
  });

  it('agrees with the runtime: a catalogued transform does not carry the dropped declaration', () => {
    // The ruling is only sound if the two answers agree, so the same pair of artifacts, a
    // recorded value and a transform for the dropped id go through the real upcast. The diff
    // refuses the revision and the upcast refuses the record: one contract, two doors.
    const published = publishedArtifact();
    const draft = withoutNote(2);
    const compiled = compile(serializeDocument(draft));
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    const catalogue: Upcasters = new Map([[1, new Map([['f_note', identityUpcast]])]]);
    const migrated = upcastRecord({
      values: { f_amount: '1', f_note: 'recorded' },
      from: 1,
      to: 2,
      catalogue: new Map([
        [1, published],
        [2, compiled.schema],
      ]),
      upcasters: catalogue,
    });
    expect(migrated).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_note' });
  });

  it('carries a retirement that marks the published field deprecated', () => {
    // `EVOL-3.1.1`: the field stays declared and its `fieldId` stays reserved, so no recorded
    // value moved and no transform is asked for.
    const draft = draftOf((document) => ({
      ...document,
      schemaVersion: 2,
      fields: document.fields.map((field) =>
        field.fieldId === 'f_note' ? { ...field, annotations: { deprecated: true } } : field,
      ),
    }));
    const diff = expectDiff(diffAgainstPublished(publishedArtifact(), draft));
    expect(diff.verdict).toBe('additive');
    expect(diff.removedFields).toEqual([]);
    expect(diff.changedFields).toEqual(['f_note']);
  });

  it('refuses a removed record container, and names it with its leaves', () => {
    // EVOL-2.1.6 rebuilds record containers from their leaves, so removing the container removes
    // the leaves too; both are forbidden declarations, and the refusal names every one.
    const document = publishedDocument();
    const withRecord: AuthoringDocument = {
      ...document,
      fields: [
        ...document.fields,
        {
          fieldId: 'f_details',
          primitive: 'record',
          fields: [{ fieldId: 'f_city', primitive: 'string', control: 'text' }],
        },
      ],
    };
    const published = compile(serializeDocument(withRecord));
    if (!published.ok) throw new Error(JSON.stringify(published.diagnostics));
    const draft: AuthoringDocument = {
      ...withRecord,
      schemaVersion: 2,
      fields: withRecord.fields.filter((field) => field.fieldId !== 'f_details'),
    };

    const result = diffAgainstPublished(published.schema, draft);
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') throw new Error('the removal was not refused');
    expect(result.refusal).toMatchObject({
      kind: 'removal_forbidden',
      removedFields: ['f_city', 'f_details'],
    });
  });

  it('refuses a removal at the published edition as a version problem first', () => {
    // `EVOL-1.1.1` is judged before the removal: at the published edition this draft is unlawful
    // whatever else it does, and no edition was named for the dropped declaration to belong to.
    const result = diffAgainstPublished(publishedArtifact(), withoutNote(1));
    expect(result).toEqual({
      kind: 'refused',
      refusal: { kind: 'version_not_advanced', publishedVersion: 1, draftVersion: 1 },
    });
  });
});

describe('declarations the draft does not itself contain', () => {
  it('compiles a dataset-bound draft against the supplied table declarations', () => {
    const table: LookupTableDocument = {
      tableId: 't_regions',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['AU', 'NZ'],
    };
    const compiledTable = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!compiledTable.ok) throw new Error(JSON.stringify(compiledTable.diagnostics));
    const declaration = compiledTable.dataset.declaration;
    const document = publishedDocument();
    const withDataset: AuthoringDocument = {
      ...document,
      fields: [...document.fields, { fieldId: 'f_region', primitive: 'string', control: 'text' }],
      datasets: [{ tableId: 't_regions', tableVersion: 1 }],
      messages: {
        ...document.messages,
        'validate.region': { en: 'Choose a served region.' },
      },
      rules: [
        ...(document.rules ?? []),
        {
          ruleId: 'r_region',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_region',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.region',
          expr: 'in_set(t_regions, f_region)',
        },
      ],
    };
    const published = compile(serializeDocument(withDataset), { datasets: [declaration] });
    if (!published.ok) throw new Error(JSON.stringify(published.diagnostics));
    const draft: AuthoringDocument = {
      ...withDataset,
      schemaVersion: 2,
      rules: (withDataset.rules ?? []).map((rule) =>
        rule.ruleId === 'r_region' ? { ...rule, expr: 'in_set(t_regions, lower(f_region))' } : rule,
      ),
    };

    const diff = expectDiff(
      diffAgainstPublished(published.schema, draft, { datasets: [declaration] }),
    );
    expect(diff.verdict).toBe('additive');
    expect(diff.removedFields).toEqual([]);
    expect(diff.changedRules).toEqual(['r_region']);
  });

  it('refuses a draft that does not compile, naming every diagnostic', () => {
    const draft = draftOf((document) => ({
      ...document,
      schemaVersion: 2,
      rules: (document.rules ?? []).map((rule) => ({ ...rule, expr: 'f_amount >= ' })),
    }));
    const result = diffAgainstPublished(publishedArtifact(), draft);
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.refusal.kind).toBe('draft_not_compiling');
    if (result.refusal.kind !== 'draft_not_compiling') return;
    expect(result.refusal.diagnostics.length).toBeGreaterThan(0);
    expect(result.refusal.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      'EXPR_PARSE_ERROR',
    );
    expect(result.refusal.diagnostics[0]?.path).toBe('$.rules[0].expr');
  });

  it('refuses a draft of another schema', () => {
    const draft = draftOf((document) => ({ ...document, schemaId: 'other_form' }));
    const result = diffAgainstPublished(publishedArtifact(), draft);
    expect(result).toEqual({
      kind: 'refused',
      refusal: {
        kind: 'different_schema',
        publishedSchemaId: 'revision_form',
        draftSchemaId: 'other_form',
      },
    });
  });
});

describe('the classifier invariant', () => {
  /** A classifier that reports one fixed answer whatever the artifacts say. */
  function doctored(claim: boolean) {
    return (published: CompiledSchema, draft: CompiledSchema): ArtifactDiff => ({
      ...classifyArtifactDiff(published, draft),
      behaviorChanged: claim,
    });
  }

  it.each([
    ['calls a moved revision presentation-only', true, false],
    ['calls an unchanged revision a behaviour change', false, true],
  ] as const)('throws when the classifier %s', (_name, change, claim) => {
    const published = publishedArtifact();
    const draft = change
      ? draftOf((document) => ({
          ...document,
          schemaVersion: 2,
          rules: (document.rules ?? []).map((rule) => ({ ...rule, expr: 'f_amount > 0' })),
        }))
      : publishedDocument();
    const thrown = catchAxiomError(() =>
      diffAgainstPublished(published, draft, { classify: doctored(claim) }),
    );
    expect(thrown.code).toBe('ENGINE_ERROR');
    expect(thrown.message).toContain('behaviorChanged');
  });

  it('accepts the classifier it derives itself', () => {
    const published = publishedArtifact();
    const draft = draftOf((document) => ({ ...document, schemaVersion: 2 }));
    const diff = expectDiff(
      diffAgainstPublished(published, draft, { classify: classifyArtifactDiff }),
    );
    expect(diff.verdict).toBe('additive');
  });

  it('derives each behaviour identity once: the draft’s compile, then one per side', () => {
    const published = publishedArtifact();
    const draft = draftOf((document) => ({ ...document, schemaVersion: 2 }));
    const before = artifactBehaviourDerivations();

    expectDiff(diffAgainstPublished(published, draft));

    // The draft's own compile derives the identity its declared evidence states; the comparison
    // then derives the published side and the draft side once each, and both the classifier's
    // answer and the hashes the diff states read those two values.
    expect(artifactBehaviourDerivations() - before).toBe(3);
  });
});

describe('the revision answer and the publish gate', () => {
  /**
   * The gate's own statement of the behaviour it judged, so this case cannot restate a second
   * derivation: `verifyPublishReadiness` reports `artifactBehaviour(artifact).behaviorHash`.
   */
  function gateHash(schema: CompiledSchema): string {
    return verifyPublishReadiness(schema).behaviorHash;
  }

  const revisions: readonly (readonly [
    string,
    (document: AuthoringDocument) => AuthoringDocument,
  ])[] = [
    ['unchanged', (document) => document],
    ['a layout edit', (document) => ({ ...document, layout: [{ kind: 'divider' }] })],
    [
      'a message edit',
      (document) => ({
        ...document,
        messages: { ...document.messages, 'form.title': { en: 'Renamed' } },
      }),
    ],
    [
      'a rule edit at a new edition',
      (document) => ({
        ...document,
        schemaVersion: 2,
        rules: (document.rules ?? []).map((rule) => ({ ...rule, expr: 'f_amount > 0' })),
      }),
    ],
  ];

  it.each(revisions)('agrees with the gate about whether behaviour moved for %s', (_name, edit) => {
    const published = publishedArtifact();
    const draft = draftOf(edit);
    const compiled = compile(serializeDocument(draft));
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    const diff = expectDiff(diffAgainstPublished(published, draft));
    const publishedHash = gateHash(published);
    expect(diff.publishedBehaviorHash).toBe(publishedHash);
    expect(diff.draftBehaviorHash).toBe(gateHash(compiled.schema));
    expect(diff.behaviorChanged).toBe(publishedHash !== diff.draftBehaviorHash);
  });
});

describe('migration and retention limits the revision answer must not hide', () => {
  it('requires an upcaster for a money-domain change instead of calling it additive', () => {
    // EVOL-2.1.4 makes this a lawful transition only with an explicit conversion. The two
    // endpoints are enough to classify a direct hop; the runtime refuses the same recorded value.
    const document = (currency: 'AUD' | 'NZD', schemaVersion: number): AuthoringDocument => ({
      schemaId: 'revision_money',
      schemaVersion,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_fee',
          primitive: 'money',
          control: 'money',
          currency,
          scale: 2,
          labelKey: 'field.fee',
        },
      ],
      layout: [],
      messages: { 'field.fee': { en: 'Fee' } },
    });
    const published = compile(serializeDocument(document('AUD', 1)));
    const draft = document('NZD', 2);
    const next = compile(serializeDocument(draft));
    if (!published.ok || !next.ok) throw new Error('the money revisions must compile');

    const migrated = upcastRecord({
      values: { f_fee: { minor: '100', currency: 'AUD', scale: 2 } },
      from: 1,
      to: 2,
      catalogue: new Map([
        [1, published.schema],
        [2, next.schema],
      ]),
      upcasters: new Map(),
    });
    expect(migrated).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_fee' });
    expect(diffAgainstPublished(published.schema, draft)).toMatchObject({
      kind: 'diff',
      diff: {
        verdict: 'requires-migration',
        changedFields: ['f_fee'],
        migrations: [{ kind: 'requires-upcaster', subjects: ['f_fee'] }],
      },
    });
  });

  it('carries the same money-domain change once the catalogue states its transform', () => {
    // The pair of cases is the contract: the revision is not publishable without the conversion
    // and is publishable with it, which is what lets a host that has written the migration publish.
    const document = (currency: 'AUD' | 'NZD', schemaVersion: number): AuthoringDocument => ({
      schemaId: 'revision_money',
      schemaVersion,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_fee',
          primitive: 'money',
          control: 'money',
          currency,
          scale: 2,
          labelKey: 'field.fee',
        },
      ],
      layout: [],
      messages: { 'field.fee': { en: 'Fee' } },
    });
    const published = compile(serializeDocument(document('AUD', 1)));
    const draft = document('NZD', 2);
    const next = compile(serializeDocument(draft));
    if (!published.ok || !next.ok) throw new Error('the money revisions must compile');
    // The rate is the host's; this transform restates the recorded amount in the target domain,
    // which is what makes the hop's conversion explicit.
    const restate = (value: unknown): UpcastDecision =>
      isRecord(value) && typeof value['minor'] === 'string'
        ? {
            kind: 'value',
            value: { minor: asDecimalString(value['minor']), currency: 'NZD', scale: 2 },
          }
        : { kind: 'refused', detail: 'not a money amount' };
    const upcasters: Upcasters = new Map([[1, new Map([['f_fee', restate]])]]);

    expect(
      upcastRecord({
        values: { f_fee: { minor: '100', currency: 'AUD', scale: 2 } },
        from: 1,
        to: 2,
        catalogue: new Map([
          [1, published.schema],
          [2, next.schema],
        ]),
        upcasters,
      }),
    ).toMatchObject({ kind: 'upcasted', schemaVersion: 2 });
    expect(diffAgainstPublished(published.schema, draft, { upcasters })).toMatchObject({
      kind: 'diff',
      diff: { verdict: 'additive', migrations: [] },
    });
  });

  it('discharges a requirement at the hop that states it, and only there', () => {
    // Two requirements across two editions: a money change at the first hop and a re-typed context
    // root at the second. The catalogue covers the money hop, so only the context root is left —
    // a transform is a recorded value, and no upcast sees the host's archived context.
    const document = (
      currency: 'AUD' | 'NZD',
      region: 'string' | 'integer',
      schemaVersion: number,
    ): AuthoringDocument => ({
      schemaId: 'revision_hops_money',
      schemaVersion,
      exprVersion: 1,
      context: { roots: [{ path: 'region', primitive: region }] },
      fields: [
        {
          fieldId: 'f_fee',
          primitive: 'money',
          control: 'money',
          currency,
          scale: 2,
          labelKey: 'field.fee',
        },
      ],
      layout: [],
      messages: { 'field.fee': { en: 'Fee' } },
    });
    const artifactOf = (currency: 'AUD' | 'NZD', region: 'string' | 'integer', version: number) => {
      const compiled = compile(serializeDocument(document(currency, region, version)));
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      return compiled.schema;
    };
    const published = artifactOf('AUD', 'string', 1);
    const catalogue = new Map([
      [1, published],
      [2, artifactOf('NZD', 'string', 2)],
    ]);
    const upcasters: Upcasters = new Map([[1, new Map([['f_fee', identityUpcast]])]]);

    expect(
      diffAgainstPublished(published, document('NZD', 'integer', 3), { catalogue, upcasters }),
    ).toMatchObject({
      kind: 'diff',
      diff: {
        verdict: 'requires-migration',
        migrations: [{ kind: 'requires-host-mapping', subjects: ['region'] }],
      },
    });
  });

  it("does not discharge a value requirement with another hop's transform", () => {
    // Both hops change money. Covering only 1 → 2 leaves 2 → 3 outstanding; a test whose second
    // hop changes only context would not catch a transform incorrectly applied to every hop.
    const document = (
      currency: 'AUD' | 'NZD' | 'USD',
      schemaVersion: number,
    ): AuthoringDocument => ({
      schemaId: 'revision_hops_value',
      schemaVersion,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_fee',
          primitive: 'money',
          control: 'money',
          currency,
          scale: 2,
          labelKey: 'field.fee',
        },
      ],
      layout: [],
      messages: { 'field.fee': { en: 'Fee' } },
    });
    const artifactOf = (currency: 'AUD' | 'NZD' | 'USD', version: number): CompiledSchema => {
      const compiled = compile(serializeDocument(document(currency, version)));
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      return compiled.schema;
    };
    const published = artifactOf('AUD', 1);
    const middle = artifactOf('NZD', 2);
    const toNzd = (value: unknown): UpcastDecision =>
      isRecord(value) && typeof value['minor'] === 'string'
        ? {
            kind: 'value',
            value: { minor: asDecimalString(value['minor']), currency: 'NZD', scale: 2 },
          }
        : { kind: 'refused', detail: 'not a money amount' };
    const upcasters: Upcasters = new Map([[1, new Map([['f_fee', toNzd]])]]);
    const catalogue = new Map([
      [1, published],
      [2, middle],
      [3, artifactOf('USD', 3)],
    ]);
    expect(
      upcastRecord({
        values: { f_fee: { minor: '100', currency: 'AUD', scale: 2 } },
        from: 1,
        to: 3,
        catalogue,
        upcasters,
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_fee' });
    expect(
      diffAgainstPublished(published, document('USD', 3), { catalogue, upcasters }),
    ).toMatchObject({
      kind: 'diff',
      diff: {
        verdict: 'requires-migration',
        migrations: [{ kind: 'requires-upcaster', subjects: ['f_fee'] }],
      },
    });
  });

  it('refuses a catalogue entry that is not a value-bearing field of the hop', () => {
    // The valid f_amount transform does not make a stale f_retired entry harmless: the runtime
    // refuses that entry before relocating the record, so the diff must not answer additive.
    const published = publishedArtifact();
    const draft = draftOf((document) => ({
      ...document,
      schemaVersion: 2,
      fields: document.fields.map((field) =>
        field.fieldId === 'f_amount'
          ? { ...field, primitive: 'integer', control: 'integer' }
          : field,
      ),
      rules: (document.rules ?? []).map((rule) => ({
        ...rule,
        testCases: (rule.testCases ?? []).map((test) => ({
          ...test,
          values: { f_amount: test.caseId === 'c_negative' ? -1 : 1 },
        })),
      })),
    }));
    const next = compile(serializeDocument(draft));
    if (!next.ok) throw new Error(JSON.stringify(next.diagnostics));
    const toInteger = (): UpcastDecision => ({ kind: 'value', value: 1 });
    const upcasters: Upcasters = new Map([
      [
        1,
        new Map([
          ['f_amount', toInteger],
          ['f_retired', identityUpcast],
        ]),
      ],
    ]);
    expect(
      upcastRecord({
        values: { f_amount: '1', f_note: 'recorded' },
        from: 1,
        to: 2,
        catalogue: new Map([
          [1, published],
          [2, next.schema],
        ]),
        upcasters,
      }),
    ).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_retired' });
    expect(diffAgainstPublished(published, draft, { upcasters })).toEqual({
      kind: 'refused',
      refusal: { kind: 'upcaster_unresolved', fieldIds: ['f_retired'] },
    });
  });

  it('refuses a field move into an array that cannot pair recorded rows', () => {
    // The id and value domain survive, but EVOL-2.1.6 cannot pair a root value with an array row.
    // This is a hand-edited document, an input this API accepts, not a store command.
    const published = compile(serializeDocument(publishedDocument()));
    if (!published.ok) throw new Error(JSON.stringify(published.diagnostics));
    const draft = draftOf((document) => ({
      ...document,
      schemaVersion: 2,
      fields: [
        ...document.fields.filter((field) => field.fieldId !== 'f_note'),
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
        },
      ],
    }));
    const next = compile(serializeDocument(draft));
    if (!next.ok) throw new Error(JSON.stringify(next.diagnostics));
    const migrated = upcastRecord({
      values: { f_amount: '1', f_note: 'recorded' },
      from: 1,
      to: 2,
      catalogue: new Map([
        [1, published.schema],
        [2, next.schema],
      ]),
      upcasters: new Map(),
    });
    expect(migrated).toMatchObject({ kind: 'field_unresolved', fieldId: 'f_note' });
    expect(diffAgainstPublished(published.schema, draft)).toEqual({
      kind: 'refused',
      refusal: { kind: 'row_scope_unpairable', fieldIds: ['f_note'] },
    });
  });

  it('carries a field into a record container, which keeps its row scope', () => {
    // The control for the refusal above: a record container is rebuilt from its leaves, so the same
    // move into a record is a lawful transition the upcast performs.
    const published = compile(serializeDocument(publishedDocument()));
    if (!published.ok) throw new Error(JSON.stringify(published.diagnostics));
    const draft = draftOf((document) => ({
      ...document,
      schemaVersion: 2,
      fields: [
        ...document.fields.filter((field) => field.fieldId !== 'f_note'),
        {
          fieldId: 'f_record',
          primitive: 'record',
          fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
        },
      ],
    }));
    const next = compile(serializeDocument(draft));
    if (!next.ok) throw new Error(JSON.stringify(next.diagnostics));
    const migrated = upcastRecord({
      values: { f_amount: '1', f_note: 'recorded' },
      from: 1,
      to: 2,
      catalogue: new Map([
        [1, published.schema],
        [2, next.schema],
      ]),
      upcasters: new Map(),
    });
    expect(migrated).toMatchObject({
      kind: 'upcasted',
      values: { f_amount: '1', f_record: { f_note: 'recorded' } },
    });
    expect(diffAgainstPublished(published.schema, draft)).toMatchObject({
      kind: 'diff',
      diff: { verdict: 'additive', migrations: [] },
    });
  });

  it('requires a mapping when an option code is removed', () => {
    // The evolution revision table assigns option-domain changes to this diff. Without a mapping,
    // the real upcast carries a code the new declaration no longer admits.
    const document = (schemaVersion: number, retainDraft: boolean): AuthoringDocument => ({
      schemaId: 'revision_options',
      schemaVersion,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_status',
          primitive: 'string',
          control: 'radio',
          options: [
            ...(retainDraft ? [{ code: 'draft', labelKey: 'option.status.draft' }] : []),
            { code: 'final', labelKey: 'option.status.final' },
          ],
        },
      ],
      layout: [],
      messages: {
        'option.status.draft': { en: 'Draft' },
        'option.status.final': { en: 'Final' },
      },
    });
    const published = compile(serializeDocument(document(1, true)));
    const draft = document(2, false);
    const next = compile(serializeDocument(draft));
    if (!published.ok || !next.ok) throw new Error('the option revisions must compile');
    const migrated = upcastRecord({
      values: { f_status: 'draft' },
      from: 1,
      to: 2,
      catalogue: new Map([
        [1, published.schema],
        [2, next.schema],
      ]),
      upcasters: new Map(),
    });
    expect(migrated).toMatchObject({
      kind: 'upcasted',
      values: { f_status: 'draft' },
    });
    expect(diffAgainstPublished(published.schema, draft)).toMatchObject({
      kind: 'diff',
      diff: {
        verdict: 'requires-migration',
        changedFields: ['f_status'],
        migrations: [{ kind: 'requires-mapping', subjects: ['f_status'] }],
      },
    });
  });

  it('requires identity review when a record array changes its row key', () => {
    // Positional relocation cannot re-establish identity after natural rows become host-assigned.
    const document = (mode: 'natural' | 'assigned', schemaVersion: number): AuthoringDocument => ({
      schemaId: 'revision_rows',
      schemaVersion,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: mode === 'natural' ? { mode, fieldId: 'f_key' } : { mode },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_quantity', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      layout: [],
      messages: {},
    });
    const published = compile(serializeDocument(document('natural', 1)));
    const draft = document('assigned', 2);
    const next = compile(serializeDocument(draft));
    if (!published.ok || !next.ok) throw new Error('the row revisions must compile');
    const migrated = upcastRecord({
      values: { f_lines: [{ f_key: 'first', f_quantity: 1 }] },
      from: 1,
      to: 2,
      catalogue: new Map([
        [1, published.schema],
        [2, next.schema],
      ]),
      upcasters: new Map(),
    });
    expect(migrated).toMatchObject({ kind: 'upcasted' });
    expect(diffAgainstPublished(published.schema, draft)).toMatchObject({
      kind: 'diff',
      diff: {
        verdict: 'requires-migration',
        changedFields: ['f_lines'],
        migrations: [{ kind: 'requires-identity-review', subjects: ['f_lines'] }],
      },
    });
  });

  it('requires host mapping when a context root changes type', () => {
    // Record upcasters never see archived context, so an additive verdict would leave the host no
    // warning that its archived `region` values need an explicit mapping.
    const document = (
      primitive: 'string' | 'integer',
      schemaVersion: number,
    ): AuthoringDocument => ({
      schemaId: 'revision_context',
      schemaVersion,
      exprVersion: 1,
      context: { roots: [{ path: 'region', primitive }] },
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      layout: [],
      messages: {},
    });
    const published = compile(serializeDocument(document('string', 1)));
    if (!published.ok) throw new Error(JSON.stringify(published.diagnostics));
    expect(diffAgainstPublished(published.schema, document('integer', 2))).toMatchObject({
      kind: 'diff',
      diff: {
        verdict: 'requires-migration',
        migrations: [{ kind: 'requires-host-mapping', subjects: ['region'] }],
      },
    });
  });

  it('requires measure review when a draft moves a pinned dataset version', () => {
    // The old report remains pinned to its served table; the new edition must not look like an
    // ordinary additive rule revision when it will resolve a different table version.
    const table = (tableVersion: number): LookupTableDocument => ({
      tableId: 't_regions',
      tableVersion,
      binding: 'behavior',
      kind: 'set',
      values: tableVersion === 1 ? ['AU'] : ['AU', 'NZ'],
    });
    const firstTable = compileDataset({ format: 'json', text: JSON.stringify(table(1)) });
    const secondTable = compileDataset({ format: 'json', text: JSON.stringify(table(2)) });
    if (!firstTable.ok || !secondTable.ok) throw new Error('the dataset fixtures must compile');
    const document = (schemaVersion: number, tableVersion: number): AuthoringDocument => ({
      schemaId: 'revision_dataset',
      schemaVersion,
      exprVersion: 1,
      fields: [{ fieldId: 'f_region', primitive: 'string', control: 'text' }],
      datasets: [{ tableId: 't_regions', tableVersion }],
      layout: [],
      messages: { 'validate.region': { en: 'Choose a served region.' } },
      rules: [
        {
          ruleId: 'r_region',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_region',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.region',
          expr: 'in_set(t_regions, f_region)',
        },
      ],
    });
    const published = compile(serializeDocument(document(1, 1)), {
      datasets: [firstTable.dataset.declaration],
    });
    if (!published.ok) throw new Error(JSON.stringify(published.diagnostics));
    expect(
      diffAgainstPublished(published.schema, document(2, 2), {
        datasets: [secondTable.dataset.declaration],
      }),
    ).toMatchObject({
      kind: 'diff',
      diff: {
        verdict: 'requires-migration',
        migrations: [{ kind: 'requires-measure-review', subjects: ['t_regions'] }],
      },
    });
  });

  it('refuses a draft that skips an edition the host did not retain', () => {
    // EVOL-2.1.2 moves values one edition at a time and EVOL-2.1.7 refuses a version nobody
    // retains, so a skipped edition the caller did not supply is a path recorded values have no
    // way across — not an edition the diff may assume was an identity.
    const published = publishedArtifact();
    const draft = draftOf((document) => ({ ...document, schemaVersion: 3 }));
    const next = compile(serializeDocument(draft));
    if (!next.ok) throw new Error(JSON.stringify(next.diagnostics));
    const migrated = upcastRecord({
      values: { f_amount: '1', f_note: 'recorded' },
      from: 1,
      to: 3,
      catalogue: new Map([
        [1, published],
        [3, next.schema],
      ]),
      upcasters: new Map(),
    });
    expect(migrated).toMatchObject({ kind: 'version_not_retained', from: 1, to: 3 });
    // The diff refuses the same transition, naming the edition the walk needed.
    expect(diffAgainstPublished(published, draft)).toEqual({
      kind: 'refused',
      refusal: { kind: 'version_not_retained', from: 1, to: 3, missingVersion: 2 },
    });
  });

  it('carries a far revision when every intermediate edition is retained', () => {
    // The positive control distinguishes a missing hop from a merely non-consecutive version
    // number: the same draft is publishable once the edition it skips is supplied.
    const published = publishedArtifact();
    const middle = compile(
      serializeDocument(draftOf((document) => ({ ...document, schemaVersion: 2 }))),
    );
    const draft = draftOf((document) => ({ ...document, schemaVersion: 3 }));
    const next = compile(serializeDocument(draft));
    if (!middle.ok || !next.ok) throw new Error('the retained revisions must compile');
    const catalogue = new Map([
      [1, published],
      [2, middle.schema],
      [3, next.schema],
    ]);
    const migrated = upcastRecord({
      values: { f_amount: '1', f_note: 'recorded' },
      from: 1,
      to: 3,
      catalogue,
      upcasters: new Map(),
    });
    expect(migrated).toMatchObject({ kind: 'upcasted', schemaVersion: 3 });
    expect(diffAgainstPublished(published, draft, { catalogue })).toMatchObject({
      kind: 'diff',
      diff: { verdict: 'additive', migrations: [] },
    });
  });

  it('refuses an unpairable row move an intermediate edition states', () => {
    // The root declaration is identical at versions 1 and 3. Only the retained version 2 moves it
    // under an array, so an endpoint-only comparison would miss the hop the upcast cannot perform.
    const document = (placement: 'root' | 'array', schemaVersion: number): AuthoringDocument => {
      const members: readonly AuthoringField[] = [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        ...(placement === 'array'
          ? [{ fieldId: 'f_note' as const, primitive: 'string' as const, control: 'text' as const }]
          : []),
      ];
      const rows: AuthoringField = {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: members,
      };
      return draftOf((base) => ({
        ...base,
        schemaVersion,
        fields: [
          ...base.fields.filter((field) => field.fieldId !== 'f_note' || placement === 'root'),
          rows,
        ],
      }));
    };
    const published = compile(serializeDocument(document('root', 1)));
    const middle = compile(serializeDocument(document('array', 2)));
    if (!published.ok || !middle.ok) throw new Error('the retained revisions must compile');
    expect(
      diffAgainstPublished(published.schema, document('root', 3), {
        catalogue: new Map([
          [1, published.schema],
          [2, middle.schema],
        ]),
      }),
    ).toEqual({
      kind: 'refused',
      refusal: { kind: 'row_scope_unpairable', fieldIds: ['f_note'] },
    });
  });

  it('reads every hop, so a requirement an intermediate edition states is not lost', () => {
    // Version 2 drops an option code and version 3 declares it again, so the endpoint
    // declarations are identical and only the editions in between see the value a host must map.
    const document = (codes: readonly string[], schemaVersion: number): AuthoringDocument => ({
      schemaId: 'revision_hops',
      schemaVersion,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_status',
          primitive: 'string',
          control: 'radio',
          options: codes.map((code) => ({ code, labelKey: `option.status.${code}` })),
        },
      ],
      layout: [],
      messages: {
        'option.status.draft': { en: 'Draft' },
        'option.status.final': { en: 'Final' },
      },
    });
    const artifactOf = (codes: readonly string[], version: number): CompiledSchema => {
      const compiled = compile(serializeDocument(document(codes, version)));
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      return compiled.schema;
    };
    const published = artifactOf(['draft', 'final'], 1);

    expect(
      diffAgainstPublished(published, document(['draft', 'final'], 3), {
        catalogue: new Map([
          [1, published],
          [2, artifactOf(['final'], 2)],
        ]),
      }),
    ).toMatchObject({
      kind: 'diff',
      diff: {
        verdict: 'requires-migration',
        migrations: [{ kind: 'requires-mapping', subjects: ['f_status'] }],
      },
    });
  });

  it('refuses a new rule on a deprecated published field', () => {
    // EVOL-3.1.3 forbids this even though the field id survives. The store refuses the command,
    // and this API explicitly accepts documents edited outside that command set.
    const draft = draftOf((document) => ({
      ...document,
      schemaVersion: 2,
      fields: document.fields.map((field) =>
        field.fieldId === 'f_note' ? { ...field, annotations: { deprecated: true } } : field,
      ),
      rules: [
        ...(document.rules ?? []),
        {
          ruleId: 'r_note',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.note',
          expr: 'present(f_note)',
        },
      ],
    }));
    const result = diffAgainstPublished(publishedArtifact(), draft);
    expect(result).toEqual({
      kind: 'refused',
      refusal: {
        kind: 'deprecated_field_rule',
        violations: [{ ruleId: 'r_note', fieldId: 'f_note' }],
      },
    });
  });

  it('refuses an existing rule retargeted onto a deprecated field', () => {
    // Acquiring a rule is a property of the field, not of whether the rule id is new. The same
    // rule id moves from `f_amount` to retired `f_note`, so `addedRules` stays empty.
    const withVisibility = draftOf((document) => ({
      ...document,
      rules: [
        ...(document.rules ?? []),
        {
          ruleId: 'r_visibility',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_amount',
          evaluateOn: 'client',
          expr: 'true',
        },
      ],
    }));
    const published = compile(serializeDocument(withVisibility));
    if (!published.ok) throw new Error(JSON.stringify(published.diagnostics));
    const draft: AuthoringDocument = {
      ...withVisibility,
      schemaVersion: 2,
      fields: withVisibility.fields.map((field) =>
        field.fieldId === 'f_note' ? { ...field, annotations: { deprecated: true } } : field,
      ),
      rules: (withVisibility.rules ?? []).map((rule) =>
        rule.ruleId === 'r_visibility' ? { ...rule, fieldId: 'f_note' } : rule,
      ),
    };
    expect(diffAgainstPublished(published.schema, draft)).toEqual({
      kind: 'refused',
      refusal: {
        kind: 'deprecated_field_rule',
        violations: [{ ruleId: 'r_visibility', fieldId: 'f_note' }],
      },
    });
  });

  it('refuses an added multi-target rule that names a deprecated field', () => {
    const draft = draftOf((document) => ({
      ...document,
      schemaVersion: 2,
      fields: document.fields.map((field) =>
        field.fieldId === 'f_note' ? { ...field, annotations: { deprecated: true } } : field,
      ),
      rules: [
        ...(document.rules ?? []),
        {
          ruleId: 'r_visibility',
          kind: 'visible',
          scope: 'record',
          fieldIds: ['f_amount', 'f_note'],
          evaluateOn: 'client',
          expr: 'true',
        },
      ],
    }));
    expect(diffAgainstPublished(publishedArtifact(), draft)).toEqual({
      kind: 'refused',
      refusal: {
        kind: 'deprecated_field_rule',
        violations: [{ ruleId: 'r_visibility', fieldId: 'f_note' }],
      },
    });
  });

  it('refuses an added item rule whose target member is deprecated', () => {
    const withRows = draftOf((document) => ({
      ...document,
      fields: [
        ...document.fields,
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_row_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
    }));
    const published = compile(serializeDocument(withRows));
    if (!published.ok) throw new Error(JSON.stringify(published.diagnostics));
    const draft: AuthoringDocument = {
      ...withRows,
      schemaVersion: 2,
      fields: withRows.fields.map((field) => {
        if (field.fieldId !== 'f_rows' || field.fields === undefined) return field;
        return {
          ...field,
          fields: field.fields.map((member) =>
            member.fieldId === 'f_row_note'
              ? { ...member, annotations: { deprecated: true } }
              : member,
          ),
        };
      }),
      rules: [
        ...(withRows.rules ?? []),
        {
          ruleId: 'r_row_note',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_row_note',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.note',
          expr: 'present($it.f_row_note)',
        },
      ],
    };
    expect(diffAgainstPublished(published.schema, draft)).toEqual({
      kind: 'refused',
      refusal: {
        kind: 'deprecated_field_rule',
        violations: [{ ruleId: 'r_row_note', fieldId: 'f_row_note' }],
      },
    });
  });

  it('refuses a rule re-acquired after an intermediate edition removed it', () => {
    // The endpoints both carry the rule, but the v2 → v3 hop is a new acquisition. Comparing only
    // v1 with v3 would miss exactly the transition EVOL-3.1.3 forbids.
    const document = (withRule: boolean, schemaVersion: number): AuthoringDocument =>
      draftOf((base) => ({
        ...base,
        schemaVersion,
        fields: base.fields.map((field) =>
          field.fieldId === 'f_note' ? { ...field, annotations: { deprecated: true } } : field,
        ),
        rules: [
          ...(base.rules ?? []),
          ...(withRule
            ? [
                {
                  ruleId: 'r_note',
                  kind: 'validate' as const,
                  scope: 'field' as const,
                  fieldId: 'f_note',
                  severity: 'warn' as const,
                  evaluateOn: 'client' as const,
                  messageKey: 'validate.note',
                  expr: 'present(f_note)',
                },
              ]
            : []),
        ],
      }));
    const published = compile(serializeDocument(document(true, 1)));
    const middle = compile(serializeDocument(document(false, 2)));
    if (!published.ok || !middle.ok) throw new Error('the retained revisions must compile');

    expect(
      diffAgainstPublished(published.schema, document(true, 3), {
        catalogue: new Map([
          [1, published.schema],
          [2, middle.schema],
        ]),
      }),
    ).toEqual({
      kind: 'refused',
      refusal: {
        kind: 'deprecated_field_rule',
        violations: [{ ruleId: 'r_note', fieldId: 'f_note' }],
      },
    });
  });

  it('allows a deprecated field to retain the rules it already had', () => {
    // EVOL-3.1.3 forbids acquiring a rule, not retaining one through the retirement edition.
    const draft = draftOf((document) => ({
      ...document,
      schemaVersion: 2,
      fields: document.fields.map((field) =>
        field.fieldId === 'f_amount' ? { ...field, annotations: { deprecated: true } } : field,
      ),
    }));
    expect(diffAgainstPublished(publishedArtifact(), draft)).toMatchObject({
      kind: 'diff',
      diff: { verdict: 'additive', changedFields: ['f_amount'] },
    });
  });
});
