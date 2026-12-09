/**
 * Primitives shared by the restricted-JSON reader and the defensive copy.
 *
 * The reader and the copy are both recursive over untrusted input, so they share one nesting
 * bound, one surrogate check and one safe member assignment. Keeping them here means the two
 * walks cannot disagree about what the profile admits.
 */

/**
 * The deepest container nesting the restricted profile admits. Both the text reader and
 * the defensive copy are recursive, so untrusted input has to be bounded before either
 * walk reaches the call stack's limit: refusing a 100k-deep hostile document must be a
 * structured refusal, never a `RangeError` an operator cannot report.
 *
 * The bound is set from the deepest document the contracts call legal, not from the depth
 * an author is likely to type. The expression budget permits a compiled expression 32 nodes
 * deep, and every node spends two JSON levels (the node object and its `args` list) inside a rule
 * or gate-item wrapper, so the deepest legal document sits near 66 levels. A tighter bound
 * would refuse a legal document and blame the reader; 128 clears that budget with headroom
 * while still stopping hostile input a few dozen frames in, far below the stack limit.
 */
export const MAX_NESTING_DEPTH = 128;

export function tooDeep(depth: number): boolean {
  return depth > MAX_NESTING_DEPTH;
}

/** An identifier step that a document path renders dotted rather than bracket-quoted. */
const IDENTIFIER_MEMBER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * One object member step appended to `parent` in injective document-path notation:
 * `.name` when the member is an identifier and `["name"]` otherwise, so a dotted, numeric
 * or quoted member name never collides with nesting or an array index.
 */
export function memberPath(parent: string, member: string): string {
  return IDENTIFIER_MEMBER.test(member)
    ? `${parent}.${member}`
    : `${parent}[${JSON.stringify(member)}]`;
}

export function hasUnpairedSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** The prototype of `value`, or `null` when it has none. */
export function prototypeOf(value: object): object | null {
  const prototype: unknown = Reflect.getPrototypeOf(value);
  return typeof prototype === 'object' && prototype !== null ? prototype : null;
}

/**
 * The class of a non-plain object, by its constructor's name, so a value walk names what it
 * found rather than only that it was not a record. `Date`, `Decimal` and a boxed primitive all
 * answer here; the canonical copier and the ingestion walk print the same words for one value.
 */
export function describePrototype(value: object): string {
  const prototype = prototypeOf(value);
  if (prototype !== null) {
    const constructor: unknown = Reflect.getOwnPropertyDescriptor(prototype, 'constructor')?.value;
    if (typeof constructor === 'function' && constructor.name !== '') {
      return `an instance of ${constructor.name}`;
    }
  }
  return 'an object with a non-plain prototype';
}

/**
 * The own-property class a restricted-profile object may not carry, or `undefined` when it
 * carries none: a symbol key, an accessor or a non-enumerable member. `objectShapeViolation`
 * asks it, so the one object rule has one statement of these three classes.
 */
function ownPropertyViolation(value: object): string | undefined {
  if (Object.getOwnPropertySymbols(value).length > 0) return 'a symbol key';
  const isArray = Array.isArray(value);
  for (const name of Object.getOwnPropertyNames(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (descriptor === undefined) continue;
    if (descriptor.get !== undefined || descriptor.set !== undefined) {
      return `an accessor property (${name})`;
    }
    if (descriptor.enumerable !== true && !(isArray && name === 'length')) {
      return `a non-enumerable property (${name})`;
    }
  }
  return undefined;
}

/**
 * The class of value a restricted-profile object may not carry, by kind, or `undefined` when
 * it carries none. `copyRestricted` and `isWireValue` both ask this one function, so the
 * pre-flight a caller uses and the copier that decides the profile cannot disagree.
 *
 * A symbol key, an accessor, a non-enumerable member and an own callable `toJSON` are all
 * outside the profile: each would either vanish from the canonical text or make it depend on
 * code rather than on data, and a hash no independent implementation can reproduce is not a
 * commitment. `CANON-1.1.3` names the `toJSON` *method* — the member every JSON writer
 * invokes — so a data member that merely happens to be called `toJSON` is an ordinary string
 * key (`CANON-1.1.2`) and hashes as one. An array's own `length` is the one non-enumerable
 * member the profile admits.
 *
 * Only own members decide the verdict. A plain object inherits from `Object.prototype` or
 * from nothing, so an inherited `toJSON` or accessor can only be one a host installed on
 * `Object.prototype`, and the answer must not change with ambient mutation. The serialiser's
 * input is copied onto prototype-less containers for the same reason
 * (`canonicalizeRestricted`), because `canonicalize` unwraps a callable `toJSON` it finds
 * through the prototype chain.
 */
export function objectShapeViolation(value: object): string | undefined {
  const own = ownPropertyViolation(value);
  if (own !== undefined) return own;
  const toJSON = Object.getOwnPropertyDescriptor(value, 'toJSON');
  return toJSON !== undefined && typeof toJSON.value === 'function' ? 'a toJSON method' : undefined;
}

/**
 * Writes an own data property while a container is being filled.
 *
 * An assignment is routed through the prototype chain: a host that installed a setter, a
 * non-writable data property or the `__proto__` accessor under the same name on
 * `Object.prototype` would absorb the write, so the value the engine stored would not carry
 * the bytes it hashed. `key in target` is exactly that check; when the name is free, a plain
 * assignment creates the own enumerable data property the profile requires without restating
 * its flags once per member of every report. Lists are filled prototype-less (`emptyList`),
 * so their elements never consult a prototype at all.
 */
export function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key in target) {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    return;
  }
  target[key] = value;
}

/** How a container ends up: with its ordinary prototype, or carrying none at all. */
export type ContainerShape = 'plain' | 'shielded';

/**
 * A record to fill. A `plain` record is an ordinary object, because the caller that stores it
 * reads it far more often than the walk writes it and a prototype-less object leaves it in
 * dictionary mode; `setOwn` makes that fill safe. A `shielded` record is the serialiser's input
 * and carries no prototype at all, so no inherited member can reach the serialiser.
 */
export function emptyRecord(shape: ContainerShape): Record<string, unknown> {
  // `Object.create(null)` is the one standard-library expression typed `any`; the assertion
  // records the record it builds rather than widening the copy's type. Creating `{}` and
  // stripping its prototype instead measures about twice as slow to create and fill, which is
  // the serialiser's hot loop, so the direct null-prototype creation stays.
  return shape === 'shielded' ? (Object.create(null) as Record<string, unknown>) : {};
}

/**
 * A list to fill. It carries no prototype until `closeList`, so an element store creates an
 * own element even when a host installed a setter under that index name on `Object.prototype`:
 * along the ordinary chain the store would be absorbed while `length` still counted the index,
 * leaving a hole in the stored bytes that the hashed ones do not have.
 *
 * Filling this way is also cheaper than `push`, which re-reads `length` and consults the
 * prototype chain for every element.
 */
export function emptyList(): unknown[] {
  const items: unknown[] = [];
  Object.setPrototypeOf(items, null);
  return items;
}

/** Gives a filled list the prototype its shape requires; a shielded list keeps none. */
export function closeList(items: unknown[], shape: ContainerShape): void {
  if (shape === 'plain') Object.setPrototypeOf(items, Array.prototype);
}
