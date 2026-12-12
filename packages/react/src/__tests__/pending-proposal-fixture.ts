import type { AccessEntry, CompiledSchema, ExprNode, WireValue } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import type { Proposal } from '../store/proposals.js';

/**
 * The artifact the pending-proposal cases derive from.
 *
 * One option is unavailable below eight cores and offers an alternative, so a write to it stages
 * through the interceptor. One server-tier rule is decided only at the server tier, so an
 * accepted `env` operation is observable: at the client tier its message is `DEFERRED`, and at
 * the server tier the rule passes and the message disappears. One text field refuses a value
 * longer than eight characters and offers a shorter one, so a staged write can carry a value a
 * summary must never state.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const atLeast = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [left, right],
});
const atMost = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '<=',
  args: [left, right],
});
const lengthOf = (value: ExprNode): ExprNode => ({ kind: 'call', op: 'len', args: [value] });

export const PENDING_SCHEMA: CompiledSchema = {
  schemaId: 'react_pending_proposal_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  context: { roots: [{ path: 'visit_sequence', primitive: 'integer' }] },
  fields: [
    { fieldId: 'f_cores', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_plan',
      primitive: 'string',
      control: 'select',
      options: [
        {
          code: 'gold',
          labelKey: 'm.gold',
          availableWhen: atLeast(path('f_cores'), integer(8)),
          unavailableMessageKey: 'm.reason',
          unavailableParams: { cores: path('f_cores') },
          suggests: [
            {
              labelKey: 'm.alt.gold',
              operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: string('bronze') }],
            },
          ],
        },
        {
          code: 'silver',
          labelKey: 'm.silver',
          availableWhen: atLeast(path('f_cores'), integer(4)),
          unavailableMessageKey: 'm.reason',
          unavailableParams: { cores: path('f_cores') },
          suggests: [
            {
              labelKey: 'm.alt.silver',
              operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: string('bronze') }],
            },
          ],
        },
        { code: 'bronze', labelKey: 'm.bronze' },
      ],
    },
    { fieldId: 'f_flag', primitive: 'string', control: 'text' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
  ],
  rules: [
    {
      ruleId: 'r_visit',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_flag',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.visit',
      expr: { kind: 'compare', op: '>=', args: [path('context.visit_sequence'), integer(2)] },
    },
    {
      ruleId: 'r_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_flag',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'm.server',
      expr: { kind: 'compare', op: '==', args: [path('f_flag'), string('ok')] },
    },
    {
      ruleId: 'r_secret',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_secret',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.secret',
      expr: atMost(lengthOf(path('f_secret')), integer(8)),
      suggests: [
        {
          labelKey: 'm.alt.secret',
          operations: [{ kind: 'value', ref: { fieldId: 'f_secret' }, value: string('short') }],
        },
      ],
    },
  ],
};

/** Every field writable, so a case can focus on staging rather than the access guard. */
export const PENDING_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_cores', access: 'read_write' },
  { fieldId: 'f_plan', access: 'read_write' },
  { fieldId: 'f_flag', access: 'read_write' },
  { fieldId: 'f_secret', access: 'read_write' },
];

/** A changed access answer, which makes the next render re-open the engine. */
export const PENDING_REOPEN_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_cores', access: 'read_only' },
  { fieldId: 'f_plan', access: 'read_write' },
  { fieldId: 'f_flag', access: 'read_write' },
  { fieldId: 'f_secret', access: 'read_write' },
];

export const PENDING_VALUES: Readonly<Record<string, WireValue>> = {
  f_plan: 'bronze',
  f_cores: 0,
  f_flag: 'ok',
  f_secret: 'short',
};

export function openPending(access: readonly AccessEntry[] = PENDING_ACCESS): FormStore {
  return new FormStore(
    { compiled: PENDING_SCHEMA, initialValues: PENDING_VALUES, access },
    'pending',
  );
}

/** The status the server-tier rule states for `f_flag`, or `undefined` once it passes. */
export function serverStatus(store: FormStore): string | undefined {
  return store.getFieldProps('f_flag').messages.find((message) => message.messageKey === 'm.server')
    ?.status;
}

/** The status the context-reading rule states for `f_flag`, or `undefined` once it passes. */
export function visitStatus(store: FormStore): string | undefined {
  return store.getFieldProps('f_flag').messages.find((message) => message.messageKey === 'm.visit')
    ?.status;
}

/**
 * A proposal a host rebuilt from the parts it kept, without the staged order.
 *
 * A host may reconstruct the wrapper before answering it. Nothing but the candidate decides which
 * change set applying it commits, so the rebuilt wrapper names the same candidate, states no
 * sequence, and delegates `delta` so rebuilding seals no report.
 */
export function rebuiltProposal(proposal: Proposal): Proposal {
  return {
    outcome: proposal.outcome,
    operations: proposal.operations,
    candidate: proposal.candidate,
    addedBlockers: proposal.addedBlockers,
    get delta() {
      return proposal.delta;
    },
  };
}
