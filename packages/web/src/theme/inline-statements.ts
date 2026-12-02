/**
 * The active inline custom-property statements on one element, ordered by writer recency.
 *
 * A token scope and the imperative writers all target the same inline properties, and the value in
 * the DOM cannot answer who put it there: a brand may write the very value the scope wrote, and
 * React's style diff rewrites a property from the host's own `style` prop without saying so. The
 * statement is that missing fact. The newest active statement stands, and an owner that renders
 * through a commit (a `ThemeScope`) re-paints it when something else overwrote the DOM in between.
 *
 * Statements remain active when a newer writer covers them. Withdrawing a writer removes only its
 * own statement, revealing the newest remaining one; when none remains, the host value captured
 * before the first package write is restored. Only this package's own writes are recorded. A write
 * from outside it leaves the previous statement standing, which is why a reader still compares the
 * live value before trusting one.
 */
export interface InlineStatement {
  /** The writer that stated the value: one of the sentinels each caller keeps to itself. */
  readonly owner: symbol;
  /** The value that writer stated. */
  readonly value: string;
}

/** The result of removing one writer's statement of a property. */
export interface InlineWithdrawal {
  /** The newest statement still active, if another writer has one. */
  readonly statement: InlineStatement | undefined;
  /** The unowned inline value to restore when no statement remains. */
  readonly hostValue: string | null;
}

interface PropertyStatements {
  /** The value before the first active package writer, or the latest host declaration. */
  hostValue: string | null;
  /** Active statements in insertion order, with the newest statement last. */
  readonly statements: Map<symbol, InlineStatement>;
}

const STATEMENTS = new WeakMap<HTMLElement, Map<string, PropertyStatements>>();

function previousInline(target: HTMLElement, property: string): string | null {
  const existing = target.style.getPropertyValue(property);
  return existing === '' ? null : existing;
}

function propertiesOf(target: HTMLElement): Map<string, PropertyStatements> {
  const existing = STATEMENTS.get(target);
  if (existing !== undefined) return existing;
  const created = new Map<string, PropertyStatements>();
  STATEMENTS.set(target, created);
  return created;
}

function latest(state: PropertyStatements): InlineStatement | undefined {
  let found: InlineStatement | undefined;
  for (const statement of state.statements.values()) found = statement;
  return found;
}

/** The newest active statement of one property on this element, if this package made one. */
export function statementOf(target: HTMLElement, property: string): InlineStatement | undefined {
  const state = STATEMENTS.get(target)?.get(property);
  return state === undefined ? undefined : latest(state);
}

/**
 * Records that `owner` stated `value`, making it the newest active statement.
 *
 * `hostValue` lets a declarative writer supply the value from its style prop during hydration,
 * when the DOM already contains the server-rendered token rather than the host's underlying value.
 * It is used only when this property has no active statements; an existing baseline belongs to the
 * writers already stacked on it.
 */
export function stateInline(
  target: HTMLElement,
  property: string,
  owner: symbol,
  value: string,
  hostValue?: string | null,
): void {
  const properties = propertiesOf(target);
  let state = properties.get(property);
  if (state === undefined) {
    state = {
      hostValue: hostValue === undefined ? previousInline(target, property) : hostValue,
      statements: new Map(),
    };
    properties.set(property, state);
  } else if (state.statements.size === 0) {
    state.hostValue = hostValue === undefined ? previousInline(target, property) : hostValue;
  }
  // Delete first so a repeated statement by this owner becomes the newest insertion again.
  state.statements.delete(owner);
  state.statements.set(owner, { owner, value });
}

/** Updates the host fallback for a property whose React style declaration changed. */
export function stateHostInline(target: HTMLElement, property: string, value: string | null): void {
  const state = STATEMENTS.get(target)?.get(property);
  if (state !== undefined) state.hostValue = value;
}

/** Removes only `owner`'s statement and reports the remaining statement or host fallback. */
export function withdrawInline(
  target: HTMLElement,
  property: string,
  owner: symbol,
): InlineWithdrawal {
  const state = STATEMENTS.get(target)?.get(property);
  if (state === undefined) {
    return { statement: undefined, hostValue: previousInline(target, property) };
  }
  state.statements.delete(owner);
  return { statement: latest(state), hostValue: state.hostValue };
}
