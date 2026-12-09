import { AxiomError } from '../../model/errors.js';
import type { ExprNode, LiteralDomain, WireRecord } from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import { wireMembers } from '../../model/values.js';
import { ABSENT, valueOf } from './value.js';
import type { Evaluated } from './value.js';

/** The record built-ins: the members a closed record declares and the values it states. */
export type RecordOperator = 'keys' | 'values';

/** The evaluator operations the record built-ins need. */
export interface RecordContext {
  evaluate(node: ExprNode): Evaluated;
  /** The declared members of a record path, with their domains; `undefined` when open. */
  recordMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined;
}

/** The expression a refusal names, in the source shape its author recognises. */
function describeExpression(node: ExprNode): string {
  switch (node.kind) {
    case 'path':
      return `\`${node.path}\``;
    case 'call':
      return `\`${node.op}(…)\``;
    case 'list':
      return 'a list literal';
    case 'comprehension':
      return 'a comprehension';
    default:
      return `a \`${node.kind}\` expression`;
  }
}

/** The path a refusal points at: the record operand's own path when it has one. */
function pathOf(node: ExprNode): string {
  return node.kind === 'path' ? node.path : '';
}

/**
 * The declared members of the record an operand evaluated to.
 *
 * A path's declaration is the authority: it states the members the artifact admits, in
 * declaration order, whether or not this record stated each one. A record a table or a writer
 * produced carries the same statement on the value (`closedMembers`). A record neither source
 * closes — a record-typed context root — is refused by name, because reading its current keys
 * as its type would make `keys` answer differently for two records of one declared root.
 */
function membersOf(
  context: RecordContext,
  op: RecordOperator,
  node: ExprNode,
  closedMembers: readonly string[] | undefined,
  memberDomains: Readonly<Record<string, LiteralDomain>> | undefined,
): {
  readonly names: readonly string[];
  readonly domains: Readonly<Record<string, LiteralDomain>> | undefined;
} {
  if (node.kind === 'path') {
    const declared = context.recordMembersOf(node.path);
    if (declared !== undefined) {
      return { names: Object.keys(declared), domains: declared };
    }
  }
  if (closedMembers !== undefined) return { names: closedMembers, domains: memberDomains };
  throw new AxiomError(
    'ENGINE_ERROR',
    `\`${op}\` requires a closed record whose members are declared, and ${describeExpression(node)} produced an open record; read a declared \`record\` field or a lookup result instead`,
    pathOf(node),
  );
}

/**
 * `keys(record)` and `values(record)`, for a record whose declared members are known.
 *
 * Both are total over a closed record: a declared member the record omitted is still a key
 * (the declaration says so) and contributes no value (absence is not a value,
 * `EXPR-5.1.12`). A sentinel operand propagates unchanged, and the empty value is undecided
 * rather than an empty record, exactly as a member read treats it. An open record is an
 * engine error here because the compiler refuses it before this point; a hand-built artifact
 * still gets a refusal that names the expression rather than an invented member list.
 */
export function recordCall(
  context: RecordContext,
  op: RecordOperator,
  args: readonly ExprNode[],
): Evaluated {
  const [node] = args;
  if (args.length !== 1 || node === undefined) {
    throw new AxiomError('ENGINE_ERROR', `${op} takes one record`);
  }
  const evaluated = context.evaluate(node);
  if (evaluated.kind === 'absent') return ABSENT;
  if (isUndetermined(evaluated.value)) return evaluated;
  if (evaluated.value === null) return valueOf(UNKNOWN);
  const record = wireMembers(evaluated.value);
  if (record === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `\`${op}\` requires a record, got ${typeof evaluated.value}`,
      pathOf(node),
    );
  }
  const members = membersOf(context, op, node, evaluated.closedMembers, evaluated.memberDomains);
  if (op === 'keys') {
    return {
      kind: 'value',
      value: [...members.names],
      domain: undefined,
      elementDomains: members.names.map((): LiteralDomain => 'string'),
    };
  }
  const values: WireRecord[string][] = [];
  const domains: LiteralDomain[] = [];
  for (const name of members.names) {
    // A member the record did not state has no value: absence is not a value the list can
    // carry, and inventing `null` would turn "not stated" into "explicitly empty".
    if (!Object.hasOwn(record, name)) continue;
    const member = record[name];
    if (member === undefined) continue;
    values.push(member);
    const domain = members.domains?.[name];
    if (domain !== undefined) domains.push(domain);
  }
  return {
    kind: 'value',
    value: values,
    domain: undefined,
    ...(domains.length === values.length ? { elementDomains: domains } : {}),
  };
}
