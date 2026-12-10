import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MESSAGE_SLOTS, messageKeyUses } from '../messages/slots.js';

/**
 * The message-slot table and the metaschema state one fact.
 *
 * The table of members a document names a message through is the compiler's own walk, and the
 * metaschema declares the same members one by one (`$ref: '#/$defs/messageKey'`). A member added
 * to only one of them would let a slot escape the compiler's binding check, or let a document
 * name a message through a member nothing reads, so both directions are compared here.
 *
 * The parity lives with the compiler rather than in the metaschema generator: the compiler owns
 * the slot walk, and keeping the check here leaves `sync-metaschema.ts` independent of compiler
 * internals while it generates the compiler's embedded contract.
 */

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRepoFile(relative: string): string {
  return readFileSync(path.join(repoRoot, relative), 'utf8');
}

/** Every member the metaschema states as a message key, by the schema that declares it. */
function metaschemaMessageKeyMembers(value: unknown): readonly string[] {
  const members: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const element of node) visit(element);
      return;
    }
    if (!isRecord(node)) return;
    const properties = node['properties'];
    if (isRecord(properties)) {
      for (const [member, schema] of Object.entries(properties)) {
        if (isRecord(schema) && schema['$ref'] === '#/$defs/messageKey') members.push(member);
      }
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(value);
  return members;
}

/** The member a slot row reads its key from: the last segment of its path pattern. */
function slotMember(slotPath: string): string {
  const segments = slotPath.split('.');
  const member = segments[segments.length - 1];
  if (member === undefined) throw new Error(`message slot \`${slotPath}\` names no member`);
  return member;
}

describe('the message-slot walker', () => {
  it('does not read a root-level key as a field slot', () => {
    expect(messageKeyUses({ labelKey: 'phantom' })).toEqual([]);
  });

  it('reads a field slot at any nesting depth but at least one field', () => {
    const uses = messageKeyUses({
      fields: [
        {
          fieldId: 'f_outer',
          labelKey: 'outer.label',
          fields: [{ fieldId: 'f_inner', labelKey: 'inner.label' }],
        },
      ],
    });
    expect(uses.map((use) => [use.path, use.key])).toEqual([
      ['$.fields[0].labelKey', 'outer.label'],
      ['$.fields[0].fields[0].labelKey', 'inner.label'],
    ]);
  });

  it('admits a top-level layout node and one nested under children', () => {
    const uses = messageKeyUses({
      layout: [
        { kind: 'section', titleKey: 'top.title' },
        { kind: 'section', children: [{ kind: 'section', titleKey: 'nested.title' }] },
      ],
    });
    expect(uses.map((use) => use.key)).toEqual(['top.title', 'nested.title']);
  });

  it('reports a rule slot as binding its message arguments, whichever entry is written', () => {
    const uses = messageKeyUses({
      fields: [{ fieldId: 'f_a', labelKey: 'label.a' }],
      rules: [
        { ruleId: 'r_a', messageKey: 'rule.a', params: { n: 'f_a' } },
        { ruleId: 'r_b', messageKey: 'rule.b' },
        {
          ruleId: 'r_c',
          messageKey: 'rule.c',
          gate: { items: [{ itemId: 'i_a', messageKey: 'item.a' }] },
        },
      ],
    });
    expect(uses.map((use) => [use.key, use.params])).toEqual([
      ['label.a', 'none'],
      ['rule.a', 'optional'],
      ['rule.b', 'optional'],
      ['rule.c', 'optional'],
      ['item.a', 'optional'],
    ]);
  });
});

describe('the message-slot table and the metaschema state one fact', () => {
  const metaschema: unknown = JSON.parse(readRepoFile('spec/metaschema/schema.v1.json'));

  it('names every member the metaschema names a message through, and only those', () => {
    const declared = metaschemaMessageKeyMembers(metaschema);
    const fromTable = MESSAGE_SLOTS.map((slot) => slotMember(slot.path));
    // An empty walk would compare two empty sets, which would pass without checking anything.
    expect(declared.length).toBeGreaterThan(0);

    // Membership is compared as sets rather than as totals because one `$defs` entry may be
    // reachable from more than one document site: an alternative's `labelKey` is declared once
    // and reached through a rule's list and an option's, which is two slots for one declaration.
    // A repeated slot path would report one use twice, so the table itself stays duplicate-free.
    const slotPaths = MESSAGE_SLOTS.map((slot) => slot.path);
    expect(new Set(slotPaths).size).toBe(slotPaths.length);
    expect([...new Set(fromTable)].sort()).toEqual([...new Set(declared)].sort());
  });
});
