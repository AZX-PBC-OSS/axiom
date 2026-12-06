import { describe, expect, it } from 'vitest';
import { createEngine } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
} from '@azx-pbc/axiom-runtime';

/**
 * A container value write must not be the way around a member's access denial.
 *
 * `[ACCESS-1.2.1]` states that a `user` write to `read_only`, `masked` or `hidden` fails with
 * `ACCESS_DENIED`. The engine already states the same doctrine for the one nested denial it
 * guards by hand — "a writable container must not be the way around the denial"
 * (`signatureRefusal`, `eval/engine/ops.ts`) — because a member is reachable only through the
 * record or row that holds it. `checkWrite` judges the reference the caller named, so a write
 * naming the container is judged by the container's own access and the member's answer is never
 * consulted: the write commits, the refused binding reads back the caller's value, and a rule
 * that decided on the server's value answers against the forged one.
 */

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rec',
    primitive: 'record',
    fields: [
      { fieldId: 'f_inner', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    ],
  },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_row_secret', primitive: 'string', control: 'text' },
    ],
  },
];

const CONSTRAINT: CompiledRule = {
  ruleId: 'r_secret',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_inner',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm.secret',
  expr: {
    kind: 'compare',
    op: '==',
    args: [
      { kind: 'path', path: 'f_rec.f_secret' },
      { kind: 'literal', domain: 'string', value: 'server' },
    ],
  },
};

const SCHEMA: CompiledSchema = {
  schemaId: 'access_container_write',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: [CONSTRAINT],
  messages: {
    'm.secret': {
      en: { source: 'secret', nodes: [{ kind: 'content', value: 'secret' }], locale: 'en' },
    },
  },
};

const VALUES = {
  f_rec: { f_inner: 'kept', f_secret: 'server' },
  f_rows: [{ f_key: 'r0', f_row_secret: 'server' }],
};

/** `read_write` everywhere plus one exact rule on the member under test. */
function overlayOn(match: string, access: AccessOverlay['defaultAccess']): AccessOverlay {
  return {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match, access }],
  };
}

describe('a user write through the container that holds a refused member', () => {
  it.each(['read_only', 'masked', 'hidden'] as const)(
    'refuses a record value that would set a %s member',
    (access) => {
      const overlay = overlayOn('f_secret', access);
      const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });
      // The binding itself is refused, which is what `[ACCESS-1.2.1]` states.
      expect(session.setValue({ fieldId: 'f_secret' }, 'forged', 'user')).toMatchObject({
        outcome: 'refused',
        code: 'ACCESS_DENIED',
      });
      // The record that carries the member is the only other way a write reaches it, so the
      // same denial has to answer here.
      expect(
        session.setValue({ fieldId: 'f_rec' }, { f_inner: 'kept', f_secret: 'forged' }, 'user'),
      ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_rec' });
    },
  );

  it('refuses a container `null` that would drop a read_only member value', () => {
    const overlay = overlayOn('f_secret', 'read_only');
    const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });
    expect(session.setNull({ fieldId: 'f_secret' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });
    expect(session.setNull({ fieldId: 'f_rec' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_rec',
    });
  });

  it('refuses a row value that would set a read_only member', () => {
    const overlay = overlayOn('f_row_secret', 'read_only');
    const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });
    expect(
      session.setValue({ fieldId: 'f_row_secret', rowKey: 'r0' }, 'forged', 'user'),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED' });
    expect(
      session.setValue(
        { fieldId: 'f_rows', rowKey: 'r0' },
        { f_key: 'r0', f_row_secret: 'forged' },
        'user',
      ),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_rows' });
  });
});

/**
 * The structural door carries the same reach, and `[ENGINE-2.1.7]` already says so for the one
 * nested denial it guards: "a structural operation carries the row's members, so a user append that
 * would set a signature is the same refusal". `append`, `insert` and `removeRow` each write the
 * value of every member they carry or drop, so each is a user write to a `read_only` member.
 */
describe('a user structural operation that carries or drops a refused member', () => {
  const overlay = overlayOn('f_row_secret', 'read_only');

  it('refuses an append whose row sets a read_only member', () => {
    const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });
    expect(session.append('f_rows', { f_key: 'r1', f_row_secret: 'forged' }, 'user')).toMatchObject(
      { outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_rows' },
    );
  });

  it('refuses an insert whose row sets a read_only member', () => {
    const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });
    expect(
      session.insert('f_rows', 0, { f_key: 'r1', f_row_secret: 'forged' }, 'user'),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_rows' });
  });

  it('refuses a remove that would drop a read_only member value', () => {
    const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });
    expect(session.remove('f_rows', 'r0', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_rows',
    });
  });
});

describe('member access enforcement preserves untouched siblings, system writes, and no-disclosure', () => {
  it.each(['read_only', 'masked', 'hidden'] as const)(
    'refuses removing a record or omitting a held %s member',
    (access) => {
      const overlay = overlayOn('f_secret', access);
      const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });
      const before = JSON.stringify(session.values());

      const omitted = session.setValue({ fieldId: 'f_rec' }, { f_inner: 'edited' }, 'user');
      expect(omitted).toMatchObject({
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        fieldId: 'f_rec',
      });
      expect(JSON.stringify(omitted)).not.toContain('server');

      const removed = session.removeValue({ fieldId: 'f_rec' }, 'user');
      expect(removed).toMatchObject({
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        fieldId: 'f_rec',
      });
      expect(JSON.stringify(removed)).not.toContain('server');
      expect(JSON.stringify(session.values())).toBe(before);
    },
  );

  it('allows editing a writable sibling when echoing an unchanged read_only member', () => {
    const overlay = overlayOn('f_secret', 'read_only');
    const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });

    const outcome = session.setValue(
      { fieldId: 'f_rec' },
      { f_inner: 'edited', f_secret: 'server' },
      'user',
    );
    expect(outcome.outcome).toBe('committed');
    expect(session.values()['f_rec']).toEqual({ f_inner: 'edited', f_secret: 'server' });
  });

  it.each(['read_only', 'masked', 'hidden'] as const)(
    'allows editing a writable sibling when an absent %s member stays omitted',
    (access) => {
      const overlay = overlayOn('f_secret', access);
      const session = createEngine(SCHEMA, {
        input: { values: { f_rec: { f_inner: 'kept' }, f_rows: [] }, overlay },
        ports: {},
      });

      expect(session.setValue({ fieldId: 'f_rec' }, { f_inner: 'edited' }, 'user').outcome).toBe(
        'committed',
      );
      expect(session.values()['f_rec']).toEqual({ f_inner: 'edited' });
      expect(session.setNull({ fieldId: 'f_rec' }, 'user').outcome).toBe('committed');
      expect(session.removeValue({ fieldId: 'f_rec' }, 'user').outcome).toBe('committed');
    },
  );

  it.each(['masked', 'hidden'] as const)(
    'refuses echoing the held value of a %s member so container writes cannot infer withheld data',
    (access) => {
      const overlay = overlayOn('f_secret', access);
      const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });

      const outcome = session.setValue(
        { fieldId: 'f_rec' },
        { f_inner: 'edited', f_secret: 'server' },
        'user',
      );
      expect(outcome).toMatchObject({
        outcome: 'refused',
        code: 'ACCESS_DENIED',
        fieldId: 'f_rec',
      });
      expect(JSON.stringify(outcome)).not.toContain('server');
      expect(session.values()['f_rec']).toEqual(VALUES.f_rec);
    },
  );

  it('allows row edits that echo an unchanged read_only member and refuses row null that drops it', () => {
    const overlay = overlayOn('f_row_secret', 'read_only');
    const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });

    expect(
      session.setValue(
        { fieldId: 'f_rows', rowKey: 'r0' },
        { f_key: 'r0_renamed', f_row_secret: 'server' },
        'user',
      ).outcome,
    ).toBe('committed');
    expect(session.values()['f_rows']).toEqual([{ f_key: 'r0_renamed', f_row_secret: 'server' }]);

    expect(session.setNull({ fieldId: 'f_rows', rowKey: 'r0_renamed' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_rows',
      rowKey: 'r0_renamed',
    });
  });

  it.each(['read_only', 'masked', 'hidden'] as const)(
    'allows structural append, insert, and remove when the %s row member is absent',
    (access) => {
      const overlay = overlayOn('f_row_secret', access);
      const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });

      expect(session.append('f_rows', { f_key: 'r1' }, 'user').outcome).toBe('committed');
      expect(session.insert('f_rows', 0, { f_key: 'r2' }, 'user').outcome).toBe('committed');
      expect(session.remove('f_rows', 'r1', 'user').outcome).toBe('committed');
      expect(session.remove('f_rows', 'r2', 'user').outcome).toBe('committed');
      expect(session.values()['f_rows']).toEqual(VALUES.f_rows);
    },
  );

  it('guards whole-array replacements and nested records against restricted member mutations', () => {
    const nestedSchema: CompiledSchema = {
      schemaId: 'access_nested_container_write',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_outer',
          primitive: 'record',
          fields: [
            { fieldId: 'f_label', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_nested',
              primitive: 'record',
              fields: [
                { fieldId: 'f_deep_open', primitive: 'string', control: 'text' },
                { fieldId: 'f_deep_secret', primitive: 'string', control: 'text' },
              ],
            },
          ],
        },
        ...FIELDS,
      ],
      rules: [],
    };
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [
        { kind: 'exact', match: 'f_deep_secret', access: 'read_only' },
        { kind: 'exact', match: 'f_row_secret', access: 'read_only' },
      ],
    };
    const session = createEngine(nestedSchema, {
      input: {
        values: {
          f_outer: { f_label: 'a', f_nested: { f_deep_open: 'x', f_deep_secret: 'locked' } },
          ...VALUES,
        },
        overlay,
      },
      ports: {},
    });

    // Nested record mutation refuses at the container the caller wrote.
    expect(
      session.setValue(
        { fieldId: 'f_outer' },
        { f_label: 'b', f_nested: { f_deep_open: 'y', f_deep_secret: 'forged' } },
        'user',
      ),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_outer' });
    // Echoing the unchanged nested read_only member allows editing its writable siblings.
    expect(
      session.setValue(
        { fieldId: 'f_outer' },
        { f_label: 'b', f_nested: { f_deep_open: 'y', f_deep_secret: 'locked' } },
        'user',
      ).outcome,
    ).toBe('committed');

    // Whole-array replacement refuses modifying or dropping a restricted member.
    expect(
      session.setValue({ fieldId: 'f_rows' }, [{ f_key: 'r0', f_row_secret: 'forged' }], 'user'),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_rows' });
    expect(session.setValue({ fieldId: 'f_rows' }, [], 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_rows',
    });
    expect(session.setNull({ fieldId: 'f_rows' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_rows',
    });
    // Echoing the held read_only member while appending a row without it commits.
    expect(
      session.setValue(
        { fieldId: 'f_rows' },
        [{ f_key: 'r0', f_row_secret: 'server' }, { f_key: 'r1' }],
        'user',
      ).outcome,
    ).toBe('committed');
  });

  it('continues to allow system writes through containers and structural operations', () => {
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [
        { kind: 'exact', match: 'f_secret', access: 'hidden' },
        { kind: 'exact', match: 'f_row_secret', access: 'read_only' },
      ],
    };
    const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });

    expect(
      session.setValue({ fieldId: 'f_rec' }, { f_inner: 'sys', f_secret: 'updated' }, 'system')
        .outcome,
    ).toBe('committed');
    expect(session.setNull({ fieldId: 'f_rec' }, 'system').outcome).toBe('committed');
    expect(
      session.append('f_rows', { f_key: 'r1', f_row_secret: 'sys_row' }, 'system').outcome,
    ).toBe('committed');
    expect(
      session.insert('f_rows', 0, { f_key: 'r2', f_row_secret: 'sys_ins' }, 'system').outcome,
    ).toBe('committed');
    expect(session.remove('f_rows', 'r0', 'system').outcome).toBe('committed');
  });

  it('enforces member access denials through batch and propose without mutating state', () => {
    const overlay = overlayOn('f_secret', 'read_only');
    const session = createEngine(SCHEMA, { input: { values: VALUES, overlay }, ports: {} });
    const before = JSON.stringify(session.values());

    expect(
      session.batch([
        {
          kind: 'value',
          ref: { fieldId: 'f_rec' },
          value: { f_inner: 'kept', f_secret: 'forged' },
          origin: 'user',
        },
      ]),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_rec' });

    expect(
      session.propose([
        {
          kind: 'value',
          ref: { fieldId: 'f_rec' },
          value: { f_inner: 'kept', f_secret: 'forged' },
          origin: 'user',
        },
      ]),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_rec' });
    expect(JSON.stringify(session.values())).toBe(before);
  });
});
