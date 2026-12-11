import type { CompiledField } from '@azx-pbc/axiom-runtime';
import type { LeafCandidate } from '../suggest.js';
import type { StaticType } from './types.js';

/**
 * The leaf names a bare unknown identifier could have meant, and the reads that reach them.
 *
 * A suggestion is scored by the leaf the author misspelt but offered as the path that actually
 * resolves: a record member is never read by its leaf alone, and a row member of an array is
 * reached through `$it` inside an item rule rather than through the array path. Both walks read
 * declarations the checker already holds, so they are pure and need no scope of their own.
 */

/**
 * Every record member reached from the root fields, by the whole path that reaches it.
 *
 * Root fields are suggested by their own id, which `closestNames` already offers; the walk
 * exists for the nested members, whose bare leaf names resolve nowhere.
 */
export function recordLeafCandidates(fields: readonly CompiledField[]): readonly LeafCandidate[] {
  return membersReachableFrom(fields, '');
}

function membersReachableFrom(
  fields: readonly CompiledField[],
  prefix: string,
): readonly LeafCandidate[] {
  const candidates: LeafCandidate[] = [];
  for (const field of fields) {
    const path = prefix === '' ? field.fieldId : `${prefix}.${field.fieldId}`;
    // A root field is offered by its own id; a nested member is only reachable through its
    // container, so the suggestion is the whole path even though the typo is in the leaf.
    if (prefix !== '') candidates.push({ leaf: field.fieldId, suggestion: path });
    // An array's row members are not read through the array path: the row is reached through
    // `$it` inside an item rule, which `itemRowCandidates` offers instead.
    if (field.primitive === 'record') {
      candidates.push(...membersReachableFrom(field.fields ?? [], path));
    }
  }
  return candidates;
}

/**
 * The row members a bare name could have meant inside an item-scoped rule.
 *
 * The row is the scope's own binder, so this is read from the binding rather than cached: a
 * nested comprehension rebinds `$it`, and a suggestion from an enclosing row would name a member
 * the rule cannot read where the typo is.
 */
export function itemRowCandidates(row: StaticType | undefined): readonly LeafCandidate[] {
  if (row?.kind !== 'record') return [];
  return row.fields.map((field) => ({
    leaf: field.fieldId,
    suggestion: `$it.${field.fieldId}`,
  }));
}
