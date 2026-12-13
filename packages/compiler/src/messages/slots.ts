/**
 * The one table of message slots: every member of a schema document whose value is a message
 * key, and whether the owning declaration binds that message's arguments.
 *
 * A slot is params-bearing when its owner declares a parameter block of expressions that bind
 * the message's arguments: `params` on a rule, gate item, screen reason or layout node, and
 * `unavailableParams` on an option. A params-less slot states
 * presentation text with nothing to bind, so a message in it that interpolates anything would
 * render with a missing argument on every record; refusing that at publish time
 * (`MESSAGE_BINDING`) is the only place it can be refused.
 *
 * The table is the single answer to "which members name a message": the unresolved-key check,
 * the params-less `{param}` refusal and the documentation drift test all read it, so a slot
 * added here is checked everywhere and a slot missing here cannot quietly escape. The table is
 * published on `@azx-pbc/axiom-compiler/testing`, not on the host door: it is the compiler's own
 * walk, and the drift gate is its consumer.
 */
import { isRecord } from '@azx-pbc/axiom-runtime';

/** One member a schema document names a message through. */
export interface MessageSlot {
  /**
   * The path to the slot from the document root, with list indices dropped, so
   * `$.fields[0].options[2].labelKey` is `fields.options.labelKey`.
   *
   * A member written with a trailing `*` matches that member repeated zero or more times;
   * a trailing `+` matches it one or more times. `layout.children*` admits a top-level
   * layout node; `fields+` requires at least one enclosing field. The last segment is the
   * member the key is read from; the segments before it are its owners.
   */
  readonly path: string;
  /**
   * Whether the slot's owner binds the message's arguments in a parameter block.
   *
   * `none`: the slot states presentation text and has nothing to bind, so a message in it may
   * not interpolate anything and the params-less check refuses it. `optional`: the owner may
   * bind the message's arguments, so the check that compiles that declaration reports an
   * argument it does not bind, naming the declaration, and the params-less check leaves the
   * slot alone.
   */
  readonly params: 'none' | 'optional';
}

/**
 * Every message slot of a schema document, `spec/semantics/model-v1.md`.
 *
 * A later layout or screen member adds its row here rather than another walk of the document.
 */
export const MESSAGE_SLOTS: readonly MessageSlot[] = [
  { path: 'titleKey', params: 'none' },
  { path: 'fields+.labelKey', params: 'none' },
  { path: 'fields+.descriptionKey', params: 'none' },
  { path: 'fields+.placeholderKey', params: 'none' },
  { path: 'fields+.requiredMessageKey', params: 'none' },
  { path: 'fields+.minimumMessageKey', params: 'none' },
  { path: 'fields+.maximumMessageKey', params: 'none' },
  { path: 'fields+.minLengthMessageKey', params: 'none' },
  { path: 'fields+.maxLengthMessageKey', params: 'none' },
  { path: 'fields+.maxScaleMessageKey', params: 'none' },
  { path: 'fields+.options.labelKey', params: 'none' },
  // An option's availability states the sentence a reader sees when the code may not be chosen,
  // with its arguments in `unavailableParams`, so the slot binds them like a rule's message.
  { path: 'fields+.options.unavailableMessageKey', params: 'optional' },
  // The parameter-free sentence an option states when its reason's arguments were withheld. It
  // binds nothing, so a message in it may not interpolate anything.
  { path: 'fields+.options.unavailableWithheldMessageKey', params: 'none' },
  { path: 'layout.children*.titleKey', params: 'optional' },
  { path: 'layout.children*.textKey', params: 'optional' },
  { path: 'layout.children*.descriptionKey', params: 'none' },
  { path: 'layout.children*.readouts.labelKey', params: 'none' },
  { path: 'rules.messageKey', params: 'optional' },
  // The parameter-free sentences a rule, gate item or screen reason states when their message's
  // arguments were withheld. Each binds nothing, so a message in one may not interpolate.
  { path: 'rules.withheldMessageKey', params: 'none' },
  { path: 'rules.gate.items.messageKey', params: 'optional' },
  { path: 'rules.gate.items.withheldMessageKey', params: 'none' },
  { path: 'rules.reasons.messageKey', params: 'optional' },
  { path: 'rules.reasons.withheldMessageKey', params: 'none' },
  // An alternative's label names the alternative for a reader. It states no arguments of its own,
  // so a message that interpolates anything would render with a missing argument on every record.
  { path: 'rules.suggests.labelKey', params: 'none' },
  { path: 'fields+.options.suggests.labelKey', params: 'none' },
];

/** One reference to a declared message, and the slot that makes it. */
export interface MessageKeyUse {
  /** Where in the document, as `$.fields[0].labelKey`. */
  readonly path: string;
  readonly key: string;
  /**
   * The slot's declared class: `optional` when the owning declaration binds the message's
   * arguments in `params`, `none` when the slot has nothing to bind.
   *
   * A use is not resolved against the entry it belongs to. The check that compiles a rule or a
   * gate item refuses an argument that declaration does not bind and names the declaration, so
   * a second refusal here would report one cause twice at one path.
   */
  readonly params: 'none' | 'optional';
}

/** One row of `MESSAGE_SLOTS`, resolved into the chain it matches and the member it reads. */
interface SlotPattern {
  readonly owners: readonly {
    readonly member: string;
    readonly nested: boolean;
    readonly atLeastOne: boolean;
  }[];
  readonly member: string;
  readonly params: 'none' | 'optional';
}

/** A path pattern split into its owner chain and the member the key is read from. */
function parseSlot(slot: MessageSlot): SlotPattern {
  const segments = slot.path.split('.');
  const member = segments.pop();
  if (member === undefined) throw new Error(`message slot \`${slot.path}\` names no member`);
  return {
    owners: segments.map((segment) => {
      if (segment.endsWith('*')) {
        return { member: segment.slice(0, -1), nested: true, atLeastOne: false };
      }
      if (segment.endsWith('+')) {
        return { member: segment.slice(0, -1), nested: true, atLeastOne: true };
      }
      return { member: segment, nested: false, atLeastOne: false };
    }),
    member,
    params: slot.params,
  };
}

/**
 * Whether a member chain reaches a slot owner. A nested segment matches its member repeated
 * zero or more times, and the rest of the pattern is tried at each length so a deeper chain
 * cannot be cut short by a greedy match.
 */
function matchesOwners(owners: SlotPattern['owners'], chain: readonly string[]): boolean {
  const match = (at: number, depth: number): boolean => {
    if (at === owners.length) return depth === chain.length;
    const owner = owners[at];
    if (owner === undefined) return false;
    if (!owner.nested) {
      return chain[depth] === owner.member && match(at + 1, depth + 1);
    }
    // Zero or more: `fields*` is every declaration at any depth, and `layout.children*` is a
    // layout node whether or not it nests children.
    let end = depth;
    while (chain[end] === owner.member) end += 1;
    const floor = owner.atLeastOne ? depth + 1 : depth;
    for (let next = end; next >= floor; next -= 1) {
      if (match(at + 1, next)) return true;
    }
    return false;
  };
  return match(0, 0);
}

/**
 * Every message key the document names, in document order, tagged by whether the owning
 * declaration binds the message's arguments.
 *
 * One walk, no per-slot traversal: the member chain is tracked as the tree is visited (list
 * elements keep their owning member's chain, so indices never appear in it), and each table row
 * decides which members of the object being visited are slots.
 */
export function messageKeyUses(document: Record<string, unknown>): readonly MessageKeyUse[] {
  const patterns = MESSAGE_SLOTS.map(parseSlot);
  const uses: MessageKeyUse[] = [];
  const visit = (value: unknown, chain: readonly string[], path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((element, index) => visit(element, chain, `${path}[${String(index)}]`));
      return;
    }
    if (!isRecord(value)) return;
    for (const pattern of patterns) {
      if (!matchesOwners(pattern.owners, chain)) continue;
      if (!Object.hasOwn(value, pattern.member)) continue;
      const key = value[pattern.member];
      if (typeof key !== 'string') continue;
      uses.push({ path: `${path}.${pattern.member}`, key, params: pattern.params });
    }
    for (const [member, child] of Object.entries(value)) {
      if (!isRecord(child) && !Array.isArray(child)) continue;
      visit(child, [...chain, member], `${path}.${member}`);
    }
  };
  visit(document, [], '$');
  return uses;
}
