import { sameWireValue } from '@azx-pbc/axiom-runtime';
import type { EngineFieldState, ValueState } from '@azx-pbc/axiom-runtime';
import type { FieldProps } from '../field-props.js';
import { deriveFieldProps, sameFieldProps } from './derive.js';
import type { BindingView, DeriveContext, DisplayOptions } from './derive.js';
import type { BindingVisibility } from './visibility.js';

interface Snapshot {
  readonly state: EngineFieldState;
  readonly view: BindingView;
  readonly display: DisplayOptions;
  readonly visibility: BindingVisibility;
  readonly props: FieldProps;
}

/**
 * The per-binding `FieldProps` cache.
 *
 * It holds no facts of its own: the engine's per-binding state is the record, and this adds the
 * session view, the host's display rules and the row's mounted identity to it. An entry is
 * replaced only when one of those inputs changes, and then only if the derivation states
 * something different — which is what keeps a candidate session's fresh state objects from
 * re-rendering every control after an access change.
 */
export class FieldSnapshots {
  private readonly committed = new Map<string, Snapshot>();
  private candidate: { readonly owner: object; readonly values: Map<string, Snapshot> } | undefined;
  private signatures = 0;

  /** The props of one binding, derived only when one of its published inputs changed. */
  read(
    owner: object,
    committed: boolean,
    key: string,
    renderKey: string,
    state: EngineFieldState,
    view: BindingView,
    display: DisplayOptions,
    visibility: BindingVisibility,
    describe: () => Omit<
      DeriveContext,
      'state' | 'view' | 'display' | 'visibility' | 'signature' | 'renderKey'
    >,
  ): FieldProps {
    const values = committed ? this.committed : this.candidateValues(owner);
    const cached = values.get(key);
    if (
      cached !== undefined &&
      cached.props.renderKey === renderKey &&
      cached.state === state &&
      cached.view === view &&
      cached.display === display &&
      cached.visibility === visibility
    ) {
      return cached.props;
    }
    this.signatures += 1;
    const derived = deriveFieldProps({
      ...describe(),
      renderKey,
      state,
      view,
      display,
      visibility,
      signature: `${key}#${String(this.signatures)}`,
    });
    // A candidate may share the committed object when every published fact agrees, but it
    // never replaces the committed entry before the commit boundary adopts it.
    const previous = cached ?? this.committed.get(key);
    const props =
      previous !== undefined && sameFieldProps(previous.props, derived)
        ? previous.props
        : Object.freeze(derived);
    values.set(key, { state, view, display, visibility, props });
    return props;
  }

  /** Adopts the candidate entries a commit rendered; unread bindings keep their committed entry. */
  commit(owner: object): void {
    if (this.candidate?.owner !== owner) return;
    for (const [key, snapshot] of this.candidate.values) this.committed.set(key, snapshot);
    this.candidate = undefined;
  }

  /** The props committed state last read, or `undefined` before its first read. */
  current(key: string): FieldProps | undefined {
    return this.committed.get(key)?.props;
  }

  /**
   * Drops one binding's entry. A row the record no longer addresses is not re-read, and the
   * props it cached hold its value; a row that returns re-derives a fresh object.
   */
  retire(key: string): void {
    this.committed.delete(key);
    this.candidate?.values.delete(key);
  }

  /** How many entries the committed cache retains, so a churned list can be counted. */
  retained(): number {
    return this.committed.size;
  }

  /** Drops every entry, including one a render that will never commit left behind. */
  clear(): void {
    this.committed.clear();
    this.candidate = undefined;
  }

  private candidateValues(owner: object): Map<string, Snapshot> {
    if (this.candidate?.owner !== owner) {
      this.candidate = { owner, values: new Map() };
    }
    return this.candidate.values;
  }
}

/**
 * The per-binding value-only cache `useWatch` reads.
 *
 * A watched value changes identity only when the value itself changes: a pass that moves a
 * message or a sibling's fact re-derives the binding's state object, so the value is compared
 * and the previous object returned. That is what makes a message-only change render nothing.
 */
export class ValueSnapshots {
  private readonly committed = new Map<string, ValueState>();
  private candidate:
    | { readonly owner: object; readonly values: Map<string, ValueState> }
    | undefined;

  read(owner: object, committed: boolean, key: string, next: ValueState): ValueState {
    const values = committed ? this.committed : this.candidateValues(owner);
    const cached = values.get(key) ?? this.committed.get(key);
    const value = cached !== undefined && sameValueState(cached, next) ? cached : next;
    values.set(key, value);
    return value;
  }

  /** Keeps the value identities a committed render read, without adopting an aborted one. */
  commit(owner: object): void {
    if (this.candidate?.owner !== owner) return;
    for (const [key, value] of this.candidate.values) this.committed.set(key, value);
    this.candidate = undefined;
  }

  /** Drops one binding's value identity; a binding that returns re-derives it. */
  retire(key: string): void {
    this.committed.delete(key);
    this.candidate?.values.delete(key);
  }

  /**
   * Gives a value-only subscriber a new snapshot without changing the value it states.
   *
   * Declining a write is a repaint, not a record change. Cloning both live wrappers preserves
   * their tagged value while letting `useSyncExternalStore` observe the deliberate repaint.
   */
  repaint(key: string): void {
    const committed = this.committed.get(key);
    if (committed !== undefined) this.committed.set(key, Object.freeze({ ...committed }));
    const values = this.candidate?.values;
    const candidate = values?.get(key);
    if (values !== undefined && candidate !== undefined) {
      values.set(key, Object.freeze({ ...candidate }));
    }
  }

  /** How many entries the committed cache retains, so a churned list can be counted. */
  retained(): number {
    return this.committed.size;
  }

  /** Drops every entry, including one a render that will never commit left behind. */
  clear(): void {
    this.committed.clear();
    this.candidate = undefined;
  }

  private candidateValues(owner: object): Map<string, ValueState> {
    if (this.candidate?.owner !== owner) {
      this.candidate = { owner, values: new Map() };
    }
    return this.candidate.values;
  }
}

/**
 * Whether two value states state the same fact.
 *
 * One classifier for the whole package: the snapshot caches read it to keep a value's identity
 * across a pass, and the store reads it to answer whether a committed write moved the value.
 * `absent` and `withheld` are different facts, so only the kind that carries a payload compares
 * one.
 */
export function sameValueState(left: ValueState, right: ValueState): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'withheld' && right.kind === 'withheld') return left.reason === right.reason;
  if (left.kind === 'value' && right.kind === 'value') {
    return sameWireValue(left.value, right.value);
  }
  return true;
}
