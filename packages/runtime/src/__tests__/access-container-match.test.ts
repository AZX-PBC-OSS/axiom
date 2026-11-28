import { describe, expect, it } from 'vitest';
import { AxiomError, accessFor, resolveOverlay, toAccessOverlay } from '@azx-pbc/axiom-runtime';
import type { CompiledField } from '@azx-pbc/axiom-runtime';

/**
 * A `container` match names a record, and the resolver says so.
 *
 * `containerFieldOf` in `eval/access/overlay.ts` states the contract it holds: "[a] match that
 * names no record is refused here for the same reason a malformed exact match is: a host that
 * wrote a rule the resolver could only ignore would believe it had granted the subtree". The
 * implementation refuses only an empty match, so a `container` rule naming an array resolves
 * against the array's *members* (they inherit the container level through their ancestors) while
 * the array's own answer stays whatever the levels below say. A host that wrote `read_only` for
 * the list therefore keeps a writable, read-write-answering container and a structural write it
 * never granted, and one that wrote `hidden` keeps a `read_write` container answer beside hidden
 * cells.
 */

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_top', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_cell', primitive: 'string', control: 'text' },
    ],
  },
];

describe('a container rule whose match names no record', () => {
  it('is refused rather than applied to a part of the subtree', () => {
    const parsed = toAccessOverlay({
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'container', match: 'f_rows', access: 'read_only' }],
    });
    expect(() => resolveOverlay(FIELDS, parsed)).toThrow(/names a record/);
  });

  it('leaves no resolution in which the container and its cells disagree', () => {
    const parsed = toAccessOverlay({
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'container', match: 'f_rows', access: 'read_only' }],
    });
    let resolved: ReturnType<typeof resolveOverlay> | undefined;
    try {
      resolved = resolveOverlay(FIELDS, parsed);
    } catch {
      resolved = undefined;
    }
    if (resolved === undefined) return;
    const container = accessFor(resolved, { fieldId: 'f_rows' }, new Set());
    const cell = accessFor(resolved, { fieldId: 'f_cell' }, new Set());
    expect({ container, cell }).toEqual({ container: 'read_only', cell: 'read_only' });
  });

  it.each(['f_rows', 'f_rows.*', 'f_top', 'f_top.*'])(
    'refuses container match %s targeting a non-record declaration at the rule path',
    (match) => {
      const parsed = toAccessOverlay({
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'container', match, access: 'read_only' }],
      });
      let thrown: unknown;
      try {
        resolveOverlay(FIELDS, parsed, 'authority.overlay');
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(AxiomError);
      if (!(thrown instanceof AxiomError)) return;
      expect(thrown.code).toBe('ENGINE_ERROR');
      expect(thrown.detail).toMatch(/names a record/);
      expect(thrown.path).toBe('authority.overlay.rules[0].match');
    },
  );

  it('leaves a container match for an undeclared identifier inert and accepts a declared record', () => {
    const withRecord: readonly CompiledField[] = [
      ...FIELDS,
      {
        fieldId: 'f_rec',
        primitive: 'record',
        fields: [{ fieldId: 'f_member', primitive: 'string', control: 'text' }],
      },
    ];
    const parsed = toAccessOverlay({
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [
        { kind: 'container', match: 'f_missing.*', access: 'hidden' },
        { kind: 'container', match: 'f_rec.*', access: 'read_only' },
      ],
    });
    const resolved = resolveOverlay(withRecord, parsed);
    expect(accessFor(resolved, { fieldId: 'f_rec' }, new Set())).toBe('read_only');
    expect(accessFor(resolved, { fieldId: 'f_member' }, new Set())).toBe('read_only');
    expect(accessFor(resolved, { fieldId: 'f_top' }, new Set())).toBe('read_write');
  });
});

describe('resolveOverlay reports caller-provided paths on malformed matches', () => {
  it.each(['f_rows@nonsense', '@string:r0', 'f_rows@number:1.5'])(
    'reports the caller path for malformed exact row match %s',
    (match) => {
      const parsed = toAccessOverlay({
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [
          { kind: 'exact', match: 'f_top', access: 'read_only' },
          { kind: 'exact', match, access: 'hidden' },
        ],
      });
      let thrown: unknown;
      try {
        resolveOverlay(FIELDS, parsed, 'authority.overlay');
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(AxiomError);
      if (!(thrown instanceof AxiomError)) return;
      expect(thrown.code).toBe('ENGINE_ERROR');
      expect(thrown.path).toBe('authority.overlay.rules[1].match');
    },
  );

  it('reports the caller path for an empty container match', () => {
    let thrown: unknown;
    try {
      resolveOverlay(
        FIELDS,
        {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'container', match: '.*', access: 'read_only' }],
        },
        'authority.overlay',
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AxiomError);
    if (!(thrown instanceof AxiomError)) return;
    expect(thrown.code).toBe('ENGINE_ERROR');
    expect(thrown.path).toBe('authority.overlay.rules[0].match');
  });
});
