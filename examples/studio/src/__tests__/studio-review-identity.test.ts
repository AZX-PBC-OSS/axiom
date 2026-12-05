import { describe, expect, it } from 'vitest';
import { createDatasetStore } from '@azx-pbc/axiom-builder';
import type { AuthoredDatasetDocument, AuthoringDocument } from '@azx-pbc/axiom-builder';
import { buildDraft, reviewedDocument } from '../studio/publish.js';

/**
 * One document compiles to one artifact.
 *
 * The React binding keys a form session on the artifact it was opened over and refuses a provider
 * handed a different object, so an artifact's identity has to be a fact of the document rather
 * than of the render that asked for it. React may discard the `useMemo` a host keeps its review in,
 * which would otherwise compile the same document twice and hand the session a stranger.
 */

/** A one-locale document that builds. */
const document: AuthoringDocument = {
  schemaId: 'review_identity',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.f_name' }],
  layout: [{ kind: 'field', fieldId: 'f_name' }],
  messages: { 'field.f_name': { en: 'Name' } },
};

describe('a document’s artifact', () => {
  it('is the same object when the same document is compiled again', () => {
    expect(buildDraft(document)).toBe(buildDraft(document));
    expect(reviewedDocument(document)).toBe(reviewedDocument(document));
    expect(reviewedDocument(document).build).toBe(reviewedDocument(document).build);
  });

  it('is a new object when the inputs the build reads move', () => {
    // A host that builds for another tier, or against another table library, asks a different
    // question, so it gets a different answer rather than the one it asked before.
    expect(buildDraft(document, { target: 'client' })).not.toBe(buildDraft(document));
  });

  it('is a new object when the document moves', () => {
    const renamed: AuthoringDocument = {
      ...document,
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.f_name' },
      ],
      messages: { 'field.f_name': { en: 'Your name' } },
    };
    expect(buildDraft(renamed)).not.toBe(buildDraft(document));
    expect(reviewedDocument(renamed)).not.toBe(reviewedDocument(document));
  });

  it('is a new build when a table store moves behind the same input array', () => {
    const table: AuthoredDatasetDocument = {
      tableId: 't_rates',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'rate', primitive: 'integer', role: 'output' },
      ],
      rows: [{ rowId: 'row_ca', key: ['CA'], output: { rate: 7 } }],
    };
    const store = createDatasetStore(table);
    const tables = [store] as const;
    const pinned: AuthoringDocument = {
      ...document,
      datasets: [{ tableId: 't_rates', tableVersion: 1 }],
    };
    const before = buildDraft(pinned, { tables });
    expect(buildDraft(pinned, { tables })).toBe(before);

    const edited = store.dispatch({
      kind: 'setDatasetCell',
      tableId: 't_rates',
      rowId: 'row_ca',
      columnId: 'rate',
      input: { kind: 'integer', value: 9 },
    });
    expect(edited.ok).toBe(true);

    expect(buildDraft(pinned, { tables })).not.toBe(before);
  });

  it('is a new review when the revision it is compared against moves', () => {
    const served = buildDraft(document);
    if (!served.ok) throw new Error('the fixture does not build');
    expect(reviewedDocument(document, { published: served.schema })).not.toBe(
      reviewedDocument(document),
    );
  });
});

describe('the one artifact a session holds', () => {
  const other: AuthoringDocument = {
    ...document,
    schemaId: 'review_identity_other',
    messages: { 'field.f_name': { en: 'Other name' } },
  };

  it('is the newest answer, so an older document compiles again instead of being retained', () => {
    const first = buildDraft(document);
    buildDraft(other);
    // The store keeps up to two hundred undo steps, so a map keyed by document would retain an
    // artifact per step. One slot means the older document is compiled again on demand.
    expect(buildDraft(document)).not.toBe(first);
    const last = buildDraft(document);
    expect(buildDraft(document)).toBe(last);
  });

  it('holds one review, so the history cannot retain one per step', () => {
    const first = reviewedDocument(document);
    reviewedDocument(other);
    expect(reviewedDocument(document)).not.toBe(first);
    const last = reviewedDocument(document);
    expect(reviewedDocument(document)).toBe(last);
  });
});
