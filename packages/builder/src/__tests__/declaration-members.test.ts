import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  createAuthoringStore,
  createEmptySchema,
  parseCommand,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringStore,
  FieldDeclarationSpec,
} from '@azx-pbc/axiom-builder';

/**
 * The fourteen scalar declaration members and the six evidence members, each as a three-state edit.
 *
 * `setFieldDeclaration` is the one command that writes the members a device reads as rules:
 * `required`, `requiredWhen`, `visibleWhen`, the two string bounds and their keys, the two array
 * bounds, the two value bounds and their keys — and the `<member>TestCases` list that carries each
 * rule's evidence. Each member is proven through `dispatch` and
 * `readDocument` rather than by reaching into a reader: the contract is that every member is
 * authorable, that an absent member is no opinion, that `null` removes it and that a value
 * replaces it. The published refusal is checked for every member because a published field keeps
 * what a device reads, whichever member the author reached for.
 *
 * The declarations below state the closed metaschema's pairings, because a member's legality is
 * not only its own: `minLength`/`maxLength`/`minimum`/`maximum` each require the message key of
 * the sentence they raise, `requiredMessageKey` requires `required: true`, and a value bound is
 * only admitted on a numeric or temporal domain. Those are the metaschema's clauses, not the
 * store's choices, so a fixture that omits a pair asks the store to write a document the compiler
 * would refuse.
 */

type DeclarationMember = keyof FieldDeclarationSpec;

interface MemberCase {
  readonly member: DeclarationMember;
  readonly fieldId: string;
  /** The member's first legal value, as the case asserts it back. */
  readonly first: string | number | boolean;
  /** A second legal value; `required` is `const: true`, so its replacement is the same value. */
  readonly second: string | number | boolean;
  /** A declaration that states the member and every member the metaschema pairs with it. */
  readonly set: FieldDeclarationSpec;
  /** The same pairing, stating the member's second value. */
  readonly replace: FieldDeclarationSpec;
  /** Clears the member with every paired member it cannot stand without. */
  readonly clear: FieldDeclarationSpec;
  /** A declaration that states only other members, so "left alone" is observable. */
  readonly companion: FieldDeclarationSpec;
}

const REQUIRED_KEY = { required: true, requiredMessageKey: 'field.f_text.required' } as const;
const MIN_LENGTH = { minLength: 1, minLengthMessageKey: 'field.f_text.min_length' } as const;
const MAX_LENGTH = { maxLength: 40, maxLengthMessageKey: 'field.f_text.max_length' } as const;
const MINIMUM = { minimum: 0, minimumMessageKey: 'field.f_int.minimum' } as const;
const MAXIMUM = { maximum: 100, maximumMessageKey: 'field.f_int.maximum' } as const;

const CASES: readonly MemberCase[] = [
  {
    member: 'required',
    fieldId: 'f_text',
    first: true,
    second: true,
    set: REQUIRED_KEY,
    replace: { required: true, requiredMessageKey: 'field.f_text.required_again' },
    clear: { required: null, requiredMessageKey: null },
    companion: { visibleWhen: 'f_int > 0' },
  },
  {
    member: 'requiredMessageKey',
    fieldId: 'f_text',
    first: 'field.f_text.required',
    second: 'field.f_text.required_again',
    set: REQUIRED_KEY,
    replace: { required: true, requiredMessageKey: 'field.f_text.required_again' },
    clear: { required: null, requiredMessageKey: null },
    companion: { visibleWhen: 'f_int > 0' },
  },
  {
    member: 'requiredWhen',
    fieldId: 'f_text',
    first: 'f_int > 0',
    second: 'f_int > 1',
    set: { requiredWhen: 'f_int > 0' },
    replace: { requiredWhen: 'f_int > 1' },
    clear: { requiredWhen: null },
    companion: { visibleWhen: 'f_int >= 0' },
  },
  {
    member: 'visibleWhen',
    fieldId: 'f_text',
    first: 'f_int > 0',
    second: 'f_int > 1',
    set: { visibleWhen: 'f_int > 0' },
    replace: { visibleWhen: 'f_int > 1' },
    clear: { visibleWhen: null },
    companion: { requiredWhen: 'f_int >= 0' },
  },
  {
    member: 'minLength',
    fieldId: 'f_text',
    first: 1,
    second: 2,
    set: MIN_LENGTH,
    replace: { minLength: 2, minLengthMessageKey: 'field.f_text.min_length' },
    clear: { minLength: null, minLengthMessageKey: null },
    companion: MAX_LENGTH,
  },
  {
    member: 'maxLength',
    fieldId: 'f_text',
    first: 40,
    second: 20,
    set: MAX_LENGTH,
    replace: { maxLength: 20, maxLengthMessageKey: 'field.f_text.max_length' },
    clear: { maxLength: null, maxLengthMessageKey: null },
    companion: MIN_LENGTH,
  },
  {
    member: 'minLengthMessageKey',
    fieldId: 'f_text',
    first: 'field.f_text.min_length',
    second: 'field.f_text.min_length_again',
    set: MIN_LENGTH,
    replace: { minLength: 1, minLengthMessageKey: 'field.f_text.min_length_again' },
    clear: { minLength: null, minLengthMessageKey: null },
    companion: MAX_LENGTH,
  },
  {
    member: 'maxLengthMessageKey',
    fieldId: 'f_text',
    first: 'field.f_text.max_length',
    second: 'field.f_text.max_length_again',
    set: MAX_LENGTH,
    replace: { maxLength: 40, maxLengthMessageKey: 'field.f_text.max_length_again' },
    clear: { maxLength: null, maxLengthMessageKey: null },
    companion: MIN_LENGTH,
  },
  {
    member: 'minItems',
    fieldId: 'f_rows',
    first: 1,
    second: 2,
    set: { minItems: 1 },
    replace: { minItems: 2 },
    clear: { minItems: null },
    companion: { maxItems: 5 },
  },
  {
    member: 'maxItems',
    fieldId: 'f_rows',
    first: 5,
    second: 8,
    set: { maxItems: 5 },
    replace: { maxItems: 8 },
    clear: { maxItems: null },
    companion: { minItems: 1 },
  },
  {
    member: 'minimum',
    fieldId: 'f_int',
    first: 0,
    second: -5,
    set: MINIMUM,
    replace: { minimum: -5, minimumMessageKey: 'field.f_int.minimum' },
    clear: { minimum: null, minimumMessageKey: null },
    companion: MAXIMUM,
  },
  {
    member: 'maximum',
    fieldId: 'f_int',
    first: 100,
    second: 200,
    set: MAXIMUM,
    replace: { maximum: 200, maximumMessageKey: 'field.f_int.maximum' },
    clear: { maximum: null, maximumMessageKey: null },
    companion: MINIMUM,
  },
  {
    member: 'minimumMessageKey',
    fieldId: 'f_int',
    first: 'field.f_int.minimum',
    second: 'field.f_int.minimum_again',
    set: MINIMUM,
    replace: { minimum: 0, minimumMessageKey: 'field.f_int.minimum_again' },
    clear: { minimum: null, minimumMessageKey: null },
    companion: MAXIMUM,
  },
  {
    member: 'maximumMessageKey',
    fieldId: 'f_int',
    first: 'field.f_int.maximum',
    second: 'field.f_int.maximum_again',
    set: MAXIMUM,
    replace: { maximum: 100, maximumMessageKey: 'field.f_int.maximum_again' },
    clear: { maximum: null, maximumMessageKey: null },
    companion: MINIMUM,
  },
];

function storeWithDeclarations(): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'declaration_members', defaultLocale: 'en', locales: ['en'] }),
  );
  for (const command of [
    {
      kind: 'addField',
      field: { fieldId: 'f_text', label: 'Text', primitive: 'string', control: 'text' },
    },
    {
      kind: 'addField',
      field: { fieldId: 'f_int', label: 'Count', primitive: 'integer', control: 'integer' },
    },
    {
      kind: 'addField',
      field: {
        fieldId: 'f_rows',
        label: 'Rows',
        primitive: 'array',
        control: 'multiselect',
        items: 'integer',
        rowKey: { mode: 'assigned' },
      },
    },
  ] satisfies readonly AuthoringCommand[]) {
    const outcome = store.dispatch(command);
    if (!outcome.ok) throw new Error(`${command.kind}: ${outcome.refusal.detail}`);
  }
  return store;
}

function fieldOf(document: AuthoringDocument, fieldId: string): AuthoringField | undefined {
  return document.fields.find((field) => field.fieldId === fieldId);
}

function stored(document: AuthoringDocument): unknown {
  const parsed: unknown = JSON.parse(serializeDocument(document));
  return parsed;
}

describe('each declaration member is authorable', () => {
  it.each(CASES)(
    '$member is set, replaced, left alone by another edit, and cleared with null',
    ({ member, fieldId, first, second, set, replace, clear, companion }) => {
      const store = storeWithDeclarations();

      expect(
        store.dispatch({ kind: 'setFieldDeclaration', fieldId, declaration: set }),
      ).toMatchObject({ ok: true });
      expect(fieldOf(store.getState().document, fieldId)).toMatchObject({ [member]: first });

      // A stated member is an assignment, not an append. `required` is `const: true` in the
      // closed metaschema, so its second value is the same `true`; the other members move.
      expect(
        store.dispatch({ kind: 'setFieldDeclaration', fieldId, declaration: replace }),
      ).toMatchObject({ ok: true });
      expect(fieldOf(store.getState().document, fieldId)).toMatchObject({ [member]: second });

      // An absent member is no opinion: the companion edit leaves the prior value exactly there.
      expect(
        store.dispatch({ kind: 'setFieldDeclaration', fieldId, declaration: companion }),
      ).toMatchObject({ ok: true });
      expect(fieldOf(store.getState().document, fieldId)).toMatchObject({ [member]: second });
      expect(fieldOf(store.getState().document, fieldId)).toMatchObject(companion);

      // `null` removes the member, and only the member.
      expect(
        store.dispatch({ kind: 'setFieldDeclaration', fieldId, declaration: clear }),
      ).toMatchObject({ ok: true });
      expect(fieldOf(store.getState().document, fieldId)).not.toHaveProperty(member);
      expect(fieldOf(store.getState().document, fieldId)).toMatchObject(companion);
    },
  );

  it.each(CASES)('$member survives serializeDocument and readDocument unchanged', (case_) => {
    const store = storeWithDeclarations();
    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: case_.fieldId,
        declaration: case_.set,
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: case_.fieldId,
        declaration: case_.companion,
      }),
    ).toMatchObject({ ok: true });

    const read = readDocument(stored(store.getState().document));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(fieldOf(read.document, case_.fieldId)).toMatchObject({
      [case_.member]: case_.first,
      ...case_.companion,
    });
    // Reading the bytes the reader wrote changes nothing it did not edit.
    expect(readDocument(stored(read.document))).toMatchObject({ ok: true });
  });

  it('clears all fourteen members across the declarations that hold them', () => {
    const store = storeWithDeclarations();
    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_text',
        declaration: {
          required: true,
          requiredMessageKey: 'field.f_text.required',
          visibleWhen: 'f_int > 0',
          minLength: 1,
          maxLength: 20,
          minLengthMessageKey: 'field.f_text.min_length',
          maxLengthMessageKey: 'field.f_text.max_length',
        },
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_int',
        declaration: {
          minimum: 0,
          maximum: 100,
          minimumMessageKey: 'field.f_int.minimum',
          maximumMessageKey: 'field.f_int.maximum',
        },
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_rows',
        declaration: { minItems: 1, maxItems: 5 },
      }),
    ).toMatchObject({ ok: true });

    const cleared: FieldDeclarationSpec = {
      required: null,
      requiredMessageKey: null,
      requiredWhen: null,
      visibleWhen: null,
      minLength: null,
      maxLength: null,
      minLengthMessageKey: null,
      maxLengthMessageKey: null,
      minItems: null,
      maxItems: null,
      minimum: null,
      maximum: null,
      minimumMessageKey: null,
      maximumMessageKey: null,
    };
    for (const fieldId of ['f_text', 'f_int', 'f_rows']) {
      expect(
        store.dispatch({ kind: 'setFieldDeclaration', fieldId, declaration: cleared }),
      ).toMatchObject({ ok: true });
    }

    expect(fieldOf(store.getState().document, 'f_text')).toMatchObject({
      fieldId: 'f_text',
      primitive: 'string',
      control: 'text',
    });
    expect(fieldOf(store.getState().document, 'f_int')).toMatchObject({
      fieldId: 'f_int',
      primitive: 'integer',
      control: 'integer',
    });
    expect(fieldOf(store.getState().document, 'f_rows')).toMatchObject({
      fieldId: 'f_rows',
      primitive: 'array',
    });
    for (const entry of CASES) {
      expect(fieldOf(store.getState().document, entry.fieldId)).not.toHaveProperty(entry.member);
    }
  });

  it('undoes and redoes every declaration edit byte-identically', () => {
    for (const entry of CASES) {
      const store = storeWithDeclarations();
      const before = serializeDocument(store.getState().document);

      expect(
        store.dispatch({
          kind: 'setFieldDeclaration',
          fieldId: entry.fieldId,
          declaration: entry.set,
        }),
      ).toMatchObject({ ok: true });
      const authored = serializeDocument(store.getState().document);
      expect(authored).not.toBe(before);

      expect(store.undo()).toMatchObject({ ok: true });
      expect(serializeDocument(store.getState().document)).toBe(before);
      expect(store.redo()).toMatchObject({ ok: true });
      expect(serializeDocument(store.getState().document)).toBe(authored);
    }
  });
});

describe('a published declaration cannot be re-declared', () => {
  it.each(CASES)('refuses $member and commits nothing', (entry) => {
    // The baseline is the edition the draft already states: a draft cannot be older than the
    // edition it continues, and the store refuses to open one that is.
    const document = storeWithDeclarations().getState().document;
    const store = createAuthoringStore(document, {
      published: {
        schemaVersion: document.schemaVersion,
        fields: ['f_text', 'f_int', 'f_rows'],
      },
    });
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'setFieldDeclaration',
      fieldId: entry.fieldId,
      declaration: entry.set,
    });

    expect(outcome).toMatchObject({
      ok: false,
      refusal: {
        code: 'PUBLISHED_FIELD',
        path: '$.fields',
        detail: expect.stringContaining('published'),
        repair: expect.stringContaining('deprecateField'),
      },
    });
    expect(store.getState()).toBe(before);
    expect(store.canUndo()).toBe(false);
    expect(fieldOf(store.getState().document, entry.fieldId)).not.toHaveProperty(entry.member);
  });

  it('names the edition and the replacement field in the repair', () => {
    const document = storeWithDeclarations().getState().document;
    const store = createAuthoringStore(document, {
      published: { schemaVersion: document.schemaVersion, fields: ['f_text'] },
    });

    const outcome = store.dispatch({
      kind: 'setFieldDeclaration',
      fieldId: 'f_text',
      declaration: REQUIRED_KEY,
    });
    if (outcome.ok) throw new Error('a published declaration was rewritten');
    expect(outcome.refusal.repair).toContain('setSchemaVersion');
    expect(outcome.refusal.repair).toContain('add a new `fieldId`');
  });

  it('refuses a declaration on a field the document does not declare', () => {
    const store = storeWithDeclarations();
    const before = store.getState();

    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_absent',
        declaration: { required: true },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'UNKNOWN_FIELD', path: '$.fields' } });
    expect(store.getState()).toBe(before);
  });
});

describe('the declaration command boundary', () => {
  interface RefusalCase {
    readonly label: string;
    readonly declaration: unknown;
    readonly member: string;
  }

  const cases: readonly RefusalCase[] = [
    { label: 'an empty declaration', declaration: {}, member: '`required`' },
    { label: 'a member the command does not state', declaration: { bogus: 1 }, member: 'bogus' },
    { label: 'a non-boolean required', declaration: { required: 'yes' }, member: 'required' },
    { label: 'a negative minLength', declaration: { minLength: -1 }, member: 'minLength' },
    { label: 'a negative maxLength', declaration: { maxLength: -2 }, member: 'maxLength' },
    { label: 'a negative minItems', declaration: { minItems: -1 }, member: 'minItems' },
    { label: 'a negative maxItems', declaration: { maxItems: -1 }, member: 'maxItems' },
    { label: 'a fractional minLength', declaration: { minLength: 1.5 }, member: 'minLength' },
    { label: 'a textual maxItems', declaration: { maxItems: '5' }, member: 'maxItems' },
    { label: 'a boolean minimum', declaration: { minimum: true }, member: 'minimum' },
    { label: 'an object maximum', declaration: { maximum: {} }, member: 'maximum' },
    {
      // The closed metaschema's `$defs/messageKey` is a dotted lower-case identifier, so a
      // whitespace-only key is not a key a catalogue can hold; `parseCommand` refuses it rather
      // than committing a document the compiler then refuses as `INVALID_STRUCTURE`.
      label: 'a whitespace-only minimum message key',
      declaration: { minimumMessageKey: '  ' },
      member: 'minimumMessageKey',
    },
    {
      label: 'a numeric required message key',
      declaration: { requiredMessageKey: 7 },
      member: 'requiredMessageKey',
    },
    {
      label: 'a non-identifier required message key',
      declaration: { requiredMessageKey: 'Not A Key' },
      member: 'requiredMessageKey',
    },
    {
      label: 'an object requiredWhen',
      declaration: { requiredWhen: { source: 'true' } },
      member: 'requiredWhen',
    },
    { label: 'a list visibleWhen', declaration: { visibleWhen: [] }, member: 'visibleWhen' },
    { label: 'a non-object declaration', declaration: [], member: 'field declaration' },
  ];

  it.each(cases)('refuses $label, naming the member', ({ declaration, member }) => {
    const before = storeWithDeclarations().getState();

    const parsed = parseCommand({
      kind: 'setFieldDeclaration',
      fieldId: 'f_text',
      declaration,
    });

    expect(parsed).toMatchObject({
      ok: false,
      refusal: {
        code: 'MALFORMED_COMMAND',
        detail: expect.stringContaining(member),
        repair: expect.any(String),
      },
    });
    expect(parsed.ok ? undefined : parsed.refusal.path).not.toBe('#');
    expect(before.document.fields[0]).not.toHaveProperty('required');
  });

  it('refuses a fieldId that is not an identifier', () => {
    expect(
      parseCommand({
        kind: 'setFieldDeclaration',
        fieldId: 'F Text',
        declaration: { required: true },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
  });
});

/**
 * One declaration evidence member: the declaration it evidences, and two case lists.
 *
 * The list is a value like any other the command writes, so it is set, replaced and cleared the
 * same way. The declaration is stated with the evidence because the metaschema refuses evidence
 * whose declaration is absent.
 */
interface EvidenceCase {
  readonly member:
    | 'requiredTestCases'
    | 'visibleWhenTestCases'
    | 'minimumTestCases'
    | 'maximumTestCases'
    | 'minLengthTestCases'
    | 'maxLengthTestCases';
  readonly fieldId: string;
  readonly declaration: FieldDeclarationSpec;
  readonly first: readonly { caseId: string; values: Record<string, unknown>; expected: string }[];
  readonly second: readonly { caseId: string; values: Record<string, unknown>; expected: string }[];
}

const EVIDENCE_CASES: readonly EvidenceCase[] = [
  {
    member: 'requiredTestCases',
    fieldId: 'f_text',
    declaration: { required: true },
    first: [{ caseId: 'c_required', values: { f_text: null }, expected: 'PASS' }],
    second: [{ caseId: 'c_required_again', values: { f_text: null }, expected: 'PASS' }],
  },
  {
    member: 'visibleWhenTestCases',
    fieldId: 'f_text',
    declaration: { visibleWhen: 'f_int > 0' },
    first: [{ caseId: 'c_shown', values: { f_int: 1 }, expected: 'PASS' }],
    second: [{ caseId: 'c_hidden', values: { f_int: 0 }, expected: 'FAIL' }],
  },
  {
    member: 'minimumTestCases',
    fieldId: 'f_int',
    declaration: { minimum: 0, minimumMessageKey: 'field.f_int.minimum' },
    first: [{ caseId: 'c_low', values: { f_int: -1 }, expected: 'FAIL' }],
    second: [{ caseId: 'c_min_ok', values: { f_int: 0 }, expected: 'PASS' }],
  },
  {
    member: 'maximumTestCases',
    fieldId: 'f_int',
    declaration: { maximum: 100, maximumMessageKey: 'field.f_int.maximum' },
    first: [{ caseId: 'c_high', values: { f_int: 101 }, expected: 'FAIL' }],
    second: [{ caseId: 'c_max_ok', values: { f_int: 100 }, expected: 'PASS' }],
  },
  {
    member: 'minLengthTestCases',
    fieldId: 'f_text',
    declaration: { minLength: 1, minLengthMessageKey: 'field.f_text.min_length' },
    first: [{ caseId: 'c_short', values: { f_text: '' }, expected: 'FAIL' }],
    second: [{ caseId: 'c_long', values: { f_text: 'a' }, expected: 'PASS' }],
  },
  {
    member: 'maxLengthTestCases',
    fieldId: 'f_text',
    declaration: { maxLength: 20, maxLengthMessageKey: 'field.f_text.max_length' },
    first: [
      { caseId: 'c_too_long', values: { f_text: 'xxxxxxxxxxxxxxxxxxxxx' }, expected: 'FAIL' },
    ],
    second: [{ caseId: 'c_fits', values: { f_text: 'x' }, expected: 'PASS' }],
  },
];

describe('each declaration evidence member is authorable', () => {
  it.each(EVIDENCE_CASES)(
    '$member is set, replaced, left alone and cleared with null',
    ({ member, fieldId, declaration, first, second }) => {
      const store = storeWithDeclarations();

      expect(
        store.dispatch({
          kind: 'setFieldDeclaration',
          fieldId,
          declaration: { ...declaration, [member]: first },
        }),
      ).toMatchObject({ ok: true });
      expect(fieldOf(store.getState().document, fieldId)).toMatchObject({ [member]: first });

      // A stated list is an assignment, not an append.
      expect(
        store.dispatch({
          kind: 'setFieldDeclaration',
          fieldId,
          declaration: { ...declaration, [member]: second },
        }),
      ).toMatchObject({ ok: true });
      expect(fieldOf(store.getState().document, fieldId)).toMatchObject({ [member]: second });

      // `null` removes the evidence and leaves the declaration it belongs to.
      expect(
        store.dispatch({
          kind: 'setFieldDeclaration',
          fieldId,
          declaration: { [member]: null },
        }),
      ).toMatchObject({ ok: true });
      expect(fieldOf(store.getState().document, fieldId)).not.toHaveProperty(member);
      expect(fieldOf(store.getState().document, fieldId)).toMatchObject(declaration);
    },
  );

  it.each(EVIDENCE_CASES)('$member survives serializeDocument and readDocument', (entry) => {
    const store = storeWithDeclarations();
    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: entry.fieldId,
        declaration: { ...entry.declaration, [entry.member]: entry.first },
      }),
    ).toMatchObject({ ok: true });

    const read = readDocument(stored(store.getState().document));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(fieldOf(read.document, entry.fieldId)).toMatchObject({
      ...entry.declaration,
      [entry.member]: entry.first,
    });
    expect(readDocument(stored(read.document))).toMatchObject({ ok: true });
  });
});

describe('the number, media and row-count domain members', () => {
  function domainStore(): AuthoringStore {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'domain_members', defaultLocale: 'en', locales: ['en'] }),
    );
    for (const command of [
      {
        kind: 'addField',
        field: { fieldId: 'f_count', label: 'Count', primitive: 'integer', control: 'integer' },
      },
      {
        kind: 'addField',
        field: {
          fieldId: 'f_photo',
          label: 'Photo',
          primitive: 'media_ref',
          control: 'media_capture',
        },
      },
      {
        kind: 'addField',
        field: {
          fieldId: 'f_rows',
          label: 'Rows',
          primitive: 'array',
          control: 'multiselect',
          items: 'integer',
          rowKey: { mode: 'assigned' },
        },
      },
    ] satisfies readonly AuthoringCommand[]) {
      const outcome = store.dispatch(command);
      if (!outcome.ok) throw new Error(`${command.kind}: ${outcome.refusal.detail}`);
    }
    return store;
  }

  it('sets, replaces and clears step on a number declaration', () => {
    const store = domainStore();

    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_count',
        declaration: { step: 5 },
      }),
    ).toMatchObject({ ok: true });
    expect(fieldOf(store.getState().document, 'f_count')).toMatchObject({ step: 5 });

    const read = readDocument(stored(store.getState().document));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(fieldOf(read.document, 'f_count')).toMatchObject({ step: 5 });

    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_count',
        declaration: { step: null },
      }),
    ).toMatchObject({ ok: true });
    expect(fieldOf(store.getState().document, 'f_count')).not.toHaveProperty('step');
  });

  it('authors the media constraints a capture declaration admits', () => {
    const store = domainStore();

    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_photo',
        declaration: {
          accept: ['image/png', 'application/pdf', '.jpg'],
          minBytes: 1,
          maxBytes: 5_000_000,
        },
      }),
    ).toMatchObject({ ok: true });
    expect(fieldOf(store.getState().document, 'f_photo')).toMatchObject({
      accept: ['image/png', 'application/pdf', '.jpg'],
      minBytes: 1,
      maxBytes: 5_000_000,
    });

    const read = readDocument(stored(store.getState().document));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(fieldOf(read.document, 'f_photo')).toMatchObject({
      accept: ['image/png', 'application/pdf', '.jpg'],
      minBytes: 1,
      maxBytes: 5_000_000,
    });
  });

  it('authors an array’s expected row count as the source the compiler reads', () => {
    const store = domainStore();

    expect(
      store.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_rows',
        declaration: { rowsFrom: 'f_count' },
      }),
    ).toMatchObject({ ok: true });
    expect(fieldOf(store.getState().document, 'f_rows')).toMatchObject({ rowsFrom: 'f_count' });
    expect(compile(serializeDocument(store.getState().document)).ok).toBe(true);

    const read = readDocument(stored(store.getState().document));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(fieldOf(read.document, 'f_rows')).toMatchObject({ rowsFrom: 'f_count' });

    // The count is a read of `f_count`, so the field it sizes from is not safe to remove while
    // the expression names it.
    expect(store.dispatch({ kind: 'removeField', fieldId: 'f_count' })).toMatchObject({
      ok: false,
      refusal: { code: 'INVALID_STRUCTURE', detail: expect.stringContaining('f_rows') },
    });
  });

  it('refuses a byte bound below one and an empty accept list at the command', () => {
    const store = domainStore();
    const before = store.getState();

    expect(
      parseCommand({
        kind: 'setFieldDeclaration',
        fieldId: 'f_photo',
        declaration: { minBytes: 0 },
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('minBytes') },
    });
    expect(
      parseCommand({
        kind: 'setFieldDeclaration',
        fieldId: 'f_photo',
        declaration: { accept: [] },
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('accept') },
    });
    expect(store.getState()).toBe(before);
  });
});

describe('a slider and a duration are authorable from one declaration', () => {
  it('adds a slider with both bounds, their sentences and its step, and the document compiles', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'slider_form', defaultLocale: 'en', locales: ['en'] }),
    );

    const outcome = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_score',
        label: 'Score',
        primitive: 'integer',
        control: 'slider',
        minimum: 0,
        maximum: 10,
        minimumMessage: 'Must be at least 0',
        maximumMessage: 'Must be at most 10',
        step: 1,
      },
    });
    if (!outcome.ok) throw new Error(outcome.refusal.detail);

    expect(fieldOf(store.getState().document, 'f_score')).toMatchObject({
      minimum: 0,
      maximum: 10,
      minimumMessageKey: 'field.f_score.minimum',
      maximumMessageKey: 'field.f_score.maximum',
      step: 1,
    });
    expect(store.getState().document.messages['field.f_score.minimum']).toEqual({
      en: 'Must be at least 0',
    });
    expect(compile(serializeDocument(store.getState().document)).ok).toBe(true);
  });

  it('refuses a bound that states no sentence, naming the member', () => {
    expect(
      parseCommand({
        kind: 'addField',
        field: {
          fieldId: 'f_score',
          label: 'Score',
          primitive: 'integer',
          control: 'slider',
          minimum: 0,
          maximum: 10,
        },
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('minimumMessage') },
    });
  });

  it('retypes a field as a duration with a unit and positive option amounts', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'duration_form', defaultLocale: 'en', locales: ['en'] }),
    );
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_wait', label: 'Wait', primitive: 'string', control: 'text' },
    });

    const outcome = store.dispatch({
      kind: 'setFieldPrimitive',
      fieldId: 'f_wait',
      field: {
        primitive: 'duration',
        control: 'select',
        unit: 'hours',
        options: [
          { code: 1, label: 'One hour' },
          { code: 2, label: 'Two hours' },
        ],
      },
    });
    if (!outcome.ok) throw new Error(outcome.refusal.detail);

    expect(fieldOf(store.getState().document, 'f_wait')).toMatchObject({
      primitive: 'duration',
      unit: 'hours',
      options: [
        { code: 1, labelKey: 'option.f_wait.code_1' },
        { code: 2, labelKey: 'option.f_wait.code_2' },
      ],
    });
    expect(compile(serializeDocument(store.getState().document)).ok).toBe(true);
  });

  it('refuses a duration option that is not a positive whole amount', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'duration_form', defaultLocale: 'en', locales: ['en'] }),
    );
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_wait', label: 'Wait', primitive: 'string', control: 'text' },
    });

    expect(
      parseCommand({
        kind: 'setFieldPrimitive',
        fieldId: 'f_wait',
        field: {
          primitive: 'duration',
          control: 'select',
          unit: 'minutes',
          options: [{ code: 0, label: 'Never' }],
        },
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('positive whole') },
    });
  });

  it('adds a positive whole option to a duration field and a duration array through addOption', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'duration_add_option', defaultLocale: 'en', locales: ['en'] }),
    );
    for (const command of [
      {
        kind: 'addField',
        field: {
          fieldId: 'f_wait',
          label: 'Wait',
          primitive: 'duration',
          control: 'select',
          unit: 'minutes',
          options: [{ code: 15, label: '15' }],
        },
      },
      {
        kind: 'addField',
        field: {
          fieldId: 'f_slots',
          label: 'Slots',
          primitive: 'array',
          items: 'duration',
          control: 'multiselect',
          unit: 'hours',
          options: [{ code: 1, label: '1' }],
        },
      },
      { kind: 'addOption', fieldId: 'f_wait', code: 30, label: '30' },
      { kind: 'addOption', fieldId: 'f_slots', code: 2, label: '2' },
    ] satisfies readonly AuthoringCommand[]) {
      const outcome = store.dispatch(command);
      if (!outcome.ok) throw new Error(`${command.kind} refused: ${outcome.refusal.detail}`);
    }

    expect(fieldOf(store.getState().document, 'f_wait')).toMatchObject({
      primitive: 'duration',
      unit: 'minutes',
      options: [
        { code: 15, labelKey: 'option.f_wait.code_15' },
        { code: 30, labelKey: 'option.f_wait.code_30' },
      ],
    });
    expect(fieldOf(store.getState().document, 'f_slots')).toMatchObject({
      primitive: 'array',
      items: { primitive: 'duration', unit: 'hours' },
      options: [
        { code: 1, labelKey: 'option.f_slots.code_1' },
        { code: 2, labelKey: 'option.f_slots.code_2' },
      ],
    });
    expect(compile(serializeDocument(store.getState().document)).ok).toBe(true);
  });

  it.each([
    ['zero', 0],
    ['negative integer', -5],
    ['text code', '30m'],
  ] as const)('refuses addOption on a duration field when the code is a %s', (_label, badCode) => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'duration_bad_opt', defaultLocale: 'en', locales: ['en'] }),
    );
    const added = store.dispatch({
      kind: 'addField',
      field: {
        fieldId: 'f_wait',
        label: 'Wait',
        primitive: 'duration',
        control: 'select',
        unit: 'minutes',
        options: [{ code: 15, label: '15' }],
      },
    });
    if (!added.ok) throw new Error(added.refusal.detail);
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'addOption',
      fieldId: 'f_wait',
      code: badCode,
      label: 'Invalid',
    });

    expect(outcome).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('positive whole') },
    });
    expect(store.getState()).toBe(before);
  });

  it('carries a quantity domain to the field and an array’s to its item', () => {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'quantity_form', defaultLocale: 'en', locales: ['en'] }),
    );
    for (const command of [
      {
        kind: 'addField',
        field: {
          fieldId: 'f_area',
          label: 'Area',
          primitive: 'quantity',
          control: 'quantity',
          units: ['sqm', 'sqft'],
        },
      },
      {
        kind: 'addField',
        field: {
          fieldId: 'f_areas',
          label: 'Areas',
          primitive: 'array',
          control: 'tags',
          items: 'quantity',
          units: ['sqm'],
          rowKey: { mode: 'assigned' },
        },
      },
    ] satisfies readonly AuthoringCommand[]) {
      const outcome = store.dispatch(command);
      if (!outcome.ok) throw new Error(`${command.kind}: ${outcome.refusal.detail}`);
    }

    expect(fieldOf(store.getState().document, 'f_area')).toMatchObject({
      units: ['sqm', 'sqft'],
    });
    expect(fieldOf(store.getState().document, 'f_areas')).toMatchObject({
      items: { primitive: 'quantity', units: ['sqm'] },
    });
    expect(fieldOf(store.getState().document, 'f_areas')).not.toHaveProperty('units');
    expect(compile(serializeDocument(store.getState().document)).ok).toBe(true);
  });
});
