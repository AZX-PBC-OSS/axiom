import type { ContextRoot, EngineOperation, WireValue } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import { foldCommittedInputs, optionContextOf } from '../store/inputs.js';
import type { CommittedInputChange, SessionInputs } from '../store/inputs.js';

/**
 * The session inputs one committed batch installed, folded into the store's own copies.
 *
 * The engine owns committed state, but a later render re-opens it from these copies when a host
 * states an input anew, so an accepted `context`, `env` or `access` operation has to replace the
 * value it replaced rather than leaving the session to replay the old one. A batch that names no
 * such input is the common case, and it is stated as its own arm so the store can leave the copies
 * it already holds alone.
 */

const ROOTS: readonly ContextRoot[] = [
  { path: 'visit_sequence', primitive: 'integer' },
  { path: 'context.channel', primitive: 'string' },
  { path: 'grants', primitive: 'array', items: { primitive: 'string' } },
];

/** The committed access version the engine states after an accepted access operation. */
const COMMITTED_ACCESS_VERSION = 7;

const OPENING_INPUTS: SessionInputs = {
  context: undefined,
  overlay: undefined,
  access: undefined,
  redacted: undefined,
  sessionWrites: [],
  env: {},
  optionDomains: undefined,
};

function fold(
  operations: readonly EngineOperation[],
  inputs: SessionInputs = OPENING_INPUTS,
): CommittedInputChange {
  return foldCommittedInputs({
    inputs,
    operations,
    contextRoots: ROOTS,
    accessVersion: COMMITTED_ACCESS_VERSION,
  });
}

/** The inputs a `changed` answer states, failing loudly when the batch moved nothing. */
function changedInputs(change: CommittedInputChange): SessionInputs {
  if (change.kind === 'unchanged') throw new Error('the batch moved no session input');
  return change.inputs;
}

describe('a committed batch that names a context root', () => {
  it('states the changed arm, keyed by the canonical root name', () => {
    const changed = changedInputs(
      fold([{ kind: 'context', root: 'context.visit_sequence', value: 4 }]),
    );

    expect(changed.context).toEqual({ visit_sequence: 4 });
  });

  it('keeps the roots the session already held', () => {
    const inputs: SessionInputs = { ...OPENING_INPUTS, context: { channel: 'web' } };

    const changed = changedInputs(
      fold([{ kind: 'context', root: 'visit_sequence', value: 2 }], inputs),
    );

    expect(changed.context).toEqual({ channel: 'web', visit_sequence: 2 });
  });

  it('owns a canonical copy of an array root after the caller mutates its input', () => {
    const grants: WireValue[] = ['billing'];
    const changed = changedInputs(fold([{ kind: 'context', root: 'grants', value: grants }]));

    grants.push('shipping');

    expect(changed.context).toEqual({ grants: ['billing'] });
  });

  it('leaves the inputs untouched for a root the artifact does not declare', () => {
    const change = fold([{ kind: 'context', root: 'undeclared_root', value: 'anything' }]);

    expect(change).toEqual({ kind: 'unchanged' });
  });
});

describe('a committed batch that installs an environment', () => {
  it('states the changed arm with the environment the session installed', () => {
    const changed = changedInputs(
      fold([{ kind: 'env', env: { tier: 'server', recordDate: '2026-04-01' } }]),
    );

    expect(changed.env).toEqual({ tier: 'server', recordDate: '2026-04-01' });
  });

  it('copies capabilities so the caller cannot change a later pass', () => {
    const capabilities = ['capture_signature'];
    const changed = changedInputs(fold([{ kind: 'env', env: { capabilities } }]));

    capabilities.push('submit_on_behalf');

    expect(changed.env.capabilities).toEqual(['capture_signature']);
  });
});

describe('a committed batch that installs an access overlay', () => {
  it('replaces the flattened projection with the normalized overlay at the committed version', () => {
    const inputs: SessionInputs = {
      ...OPENING_INPUTS,
      access: [{ fieldId: 'f_flag', access: 'read_write' }],
    };

    const rules: {
      kind: 'exact';
      match: string;
      access: 'hidden' | 'read_write';
    }[] = [{ kind: 'exact', match: 'f_flag', access: 'hidden' }];

    const changed = changedInputs(
      fold(
        [
          {
            kind: 'access',
            overlay: {
              accessVersion: 2,
              defaultAccess: 'read_only',
              rules,
            },
          },
        ],
        inputs,
      ),
    );

    rules.push({ kind: 'exact', match: 'f_other', access: 'read_write' });

    expect(changed.access).toBeUndefined();
    expect(changed.overlay).toEqual({
      accessVersion: COMMITTED_ACCESS_VERSION,
      defaultAccess: 'read_only',
      rules: [{ kind: 'exact', match: 'f_flag', access: 'hidden' }],
    });
  });
});

describe('a committed batch that names no evaluation input', () => {
  it.each<[string, EngineOperation]>([
    ['a value write', { kind: 'value', ref: { fieldId: 'f_flag' }, value: 'on', origin: 'user' }],
    ['a null write', { kind: 'null', ref: { fieldId: 'f_flag' }, origin: 'user' }],
    ['a removal', { kind: 'remove', ref: { fieldId: 'f_flag' }, origin: 'user' }],
    ['an append', { kind: 'append', fieldId: 'f_rows', value: null, origin: 'user' }],
    ['an insert', { kind: 'insert', fieldId: 'f_rows', index: 0, value: null, origin: 'user' }],
    ['a row removal', { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r0', origin: 'user' }],
    ['a row move', { kind: 'move', fieldId: 'f_rows', rowKey: 'r0', toIndex: 1, origin: 'user' }],
  ])('states the unchanged arm for %s', (_name, operation) => {
    expect(fold([operation])).toEqual({ kind: 'unchanged' });
  });

  it('states the unchanged arm for an empty batch', () => {
    expect(fold([])).toEqual({ kind: 'unchanged' });
  });
});

describe('option request context', () => {
  it('refuses a non-wire context envelope without invoking its accessors', () => {
    let reads = 0;
    const context = {};
    Object.defineProperty(context, 'region', {
      enumerable: true,
      get: () => {
        reads += 1;
        return 'north';
      },
    });

    expect(() => optionContextOf(context)).toThrow(/accessor/u);
    expect(reads).toBe(0);
  });
});

describe('a committed batch that folds several inputs', () => {
  it('applies every operation in issue order and keeps the members it did not name', () => {
    const inputs: SessionInputs = {
      ...OPENING_INPUTS,
      redacted: [{ fieldId: 'f_secret' }],
    };

    const changed = changedInputs(
      fold(
        [
          { kind: 'context', root: 'visit_sequence', value: 1 },
          { kind: 'value', ref: { fieldId: 'f_flag' }, value: 'on', origin: 'user' },
          { kind: 'env', env: { tier: 'server' } },
          { kind: 'context', root: 'channel', value: 'phone' },
        ],
        inputs,
      ),
    );

    expect(changed.context).toEqual({ visit_sequence: 1, channel: 'phone' });
    expect(changed.env).toEqual({ tier: 'server' });
    expect(changed.redacted).toEqual([{ fieldId: 'f_secret' }]);
  });

  it('lets the last operation that names one input win', () => {
    const changed = changedInputs(
      fold([
        { kind: 'context', root: 'visit_sequence', value: 1 },
        { kind: 'context', root: 'visit_sequence', value: 5 },
      ]),
    );

    expect(changed.context).toEqual({ visit_sequence: 5 });
  });
});
