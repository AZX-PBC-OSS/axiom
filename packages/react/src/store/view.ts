import { isRecord, isWireValue, sameWireValue } from '@azx-pbc/axiom-runtime';
import type { FieldRef, ValueState, WireValue } from '@azx-pbc/axiom-runtime';
import type { SessionFormState } from '../session-engine.js';
import type { RowKeyFieldError } from '../field-error.js';
import { bindingKey } from './bindings.js';
import type { BindingView } from './derive.js';
import type { FieldFacts } from './fields.js';
import { isWireArray } from './wire-value.js';

/**
 * The session facts the engine does not own: what the user has touched, what a submit has
 * attempted, and the baseline `dirty` is measured from.
 *
 * Baselines are keyed by binding key — the field plus the row's wire-typed identity — so moving
 * a row never dirties it, and the integer row `1` and the text row `"1"` never share a baseline.
 * A view object is replaced only when the facts it states change, which is what keeps a blur on
 * one row from replacing every other row's props.
 */
/** What one binding held at the session's baseline: what the device could read, and the record. */
export interface Baseline {
  /** The value the device was delivered, which is what `initialValue` reports. */
  readonly visible: WireValue | undefined;
  /** The value the record held. `dirty` compares against this, so access cannot move it. */
  readonly held: WireValue | undefined;
}

export class SessionView {
  /** Bindings an explicit blur recorded, keyed by the reference the summary can re-derive. */
  private touched = new Map<string, FieldRef>();
  /** Bindings a user write recorded because the value actually moved from where it was. */
  private edited = new Map<string, FieldRef>();
  /** Bindings a deliberate user write recorded, so a display rule can tell an edit from an opening value. */
  private changed = new Map<string, FieldRef>();
  /** The last refused entry per binding, kept until that binding or its array moves again. */
  private readonly refusals = new Map<string, RowKeyFieldError>();
  /**
   * The failures this session has already painted, per binding.
   *
   * A key is removed only when the failure it names is corrected (or the session resets), so a
   * failure that is still true never flickers out because a sibling operand was cleared. The set
   * object is replaced only when its members change, because it is part of the published binding
   * view's identity.
   */
  private readonly revealed = new Map<string, RevealedEntry>();
  private baselines = new Map<string, Baseline>();
  private readonly views = new Map<string, BindingView>();
  private submitting = false;

  /**
   * Re-baselines every binding from committed state; a reset starts a new comparison.
   *
   * The baseline records both what the device may read and what the record held, because they
   * answer different questions: `initialValue` reports the former, and `dirty` asks whether the
   * *record* moved, which no access answer can cause.
   */
  capture(form: SessionFormState, held: ReadonlyMap<string, WireValue | undefined>): void {
    const baselines = new Map<string, Baseline>();
    for (const field of form.fields) {
      const key = bindingKey(field.fieldId, undefined);
      baselines.set(key, { visible: delivered(field.value), held: held.get(key) });
      for (const row of field.rows ?? []) {
        const rowKey = bindingKey(field.fieldId, row.rowKey);
        baselines.set(rowKey, { visible: delivered(row.value), held: held.get(rowKey) });
      }
    }
    this.baselines = baselines;
    this.touched = new Map();
    this.edited = new Map();
    this.changed = new Map();
    this.refusals.clear();
    this.revealed.clear();
    this.views.clear();
    this.submitting = false;
  }

  /** What one binding held at the baseline; a binding the record gained since holds nothing. */
  baselineOf(key: string): Baseline {
    return this.baselines.get(key) ?? NO_BASELINE;
  }

  /**
   * One binding's view, reusing the cached object while every fact it states holds.
   *
   * `submitted` comes from the session's submit count rather than a second flag here, so the
   * control and the form summary cannot disagree about whether a submit was attempted.
   */
  viewFor(key: string, submitted: boolean): BindingView {
    const cached = this.views.get(key);
    const blurred = this.touched.has(key);
    const edited = this.edited.has(key);
    const changed = this.changed.has(key);
    const touched = blurred || edited;
    const baseline = this.baselineOf(key);
    const refusal = this.refusals.get(key);
    const revealed = this.revealedOf(key);
    if (
      cached !== undefined &&
      cached.touched === touched &&
      cached.blurred === blurred &&
      cached.changed === changed &&
      cached.submitted === submitted &&
      cached.submitting === this.submitting &&
      cached.refusal === refusal &&
      cached.revealed === revealed &&
      sameWireValue(cached.initialValue, baseline.visible) &&
      sameWireValue(cached.initialHeld, baseline.held)
    ) {
      return cached;
    }
    const view: BindingView = Object.freeze({
      touched,
      blurred,
      changed,
      submitted,
      submitting: this.submitting,
      refusal,
      revealed,
      initialValue: baseline.visible,
      initialHeld: baseline.held,
    });
    this.views.set(key, view);
    return view;
  }

  /** Whether the user has visited or deliberately changed this binding. */
  isAnswered(key: string): boolean {
    return this.touched.has(key) || this.edited.has(key);
  }

  /** Records that one control lost focus; the caller has already refused a no-op blur. */
  markTouched(key: string, ref: FieldRef): void {
    if (this.touched.has(key)) return;
    this.touched.set(key, ref);
    this.views.delete(key);
  }

  /** Records that one deliberate write moved this binding's value from what it held. */
  markEdited(key: string, ref: FieldRef): void {
    if (this.edited.has(key)) return;
    this.edited.set(key, ref);
    this.views.delete(key);
  }

  /** Records that the user wrote this binding, so `onChange` can reveal a failure it evaluated. */
  markChanged(key: string, ref: FieldRef): void {
    if (this.changed.has(key)) return;
    this.changed.set(key, ref);
    this.views.delete(key);
  }

  /** Keeps the entry the session refused, so the control can announce why it did not take. */
  markRefused(key: string, refusal: RowKeyFieldError): void {
    this.refusals.set(key, refusal);
  }

  /** Forgets a refusal the binding's next successful write answered. */
  clearRefused(key: string): void {
    this.refusals.delete(key);
  }

  /** Forgets every refusal: a structural change moves the rows they were about. */
  clearRefusals(): void {
    this.refusals.clear();
  }

  /** States whether a submission is in flight, the one fact `aria-busy` may announce. */
  setSubmitting(submitting: boolean): void {
    this.submitting = submitting;
  }

  /**
   * Drops every fact one binding held. A row the record no longer addresses is not read again,
   * and the view holds the value it showed at the session baseline; a row that returns re-derives
   * it.
   *
   * The session facts go with the view. `touched` and `changed` are sets the user grows by using
   * a control, and nothing else ever removes an entry: a list that churns rows an operator edits
   * would otherwise keep one string per row it has ever shown, for the life of the session. The
   * facts are equally meaningless for a key that no longer names a row — a returning row is a new
   * row, and carrying its predecessor's baseline would make `dirty` compare it against a value it
   * never held.
   */
  retire(key: string): void {
    this.views.delete(key);
    this.touched.delete(key);
    this.edited.delete(key);
    this.changed.delete(key);
    this.refusals.delete(key);
    this.revealed.delete(key);
    this.baselines.delete(key);
  }

  /** How many binding views the cache retains, so a churned list can be counted. */
  retained(): number {
    return this.views.size;
  }

  /**
   * Carries every fact one binding owns to the address its row now holds.
   *
   * Editing a natural key in place does not make a row a different row: what the user typed in
   * it, the blur it recorded and the value it held at the session's baseline all belong to it at
   * its new address. The moved reference is stored rather than the one issued before the rename,
   * because `revealCandidates` re-reads the engine through it.
   *
   * A refused entry is dropped on both ends instead: it named a key the record would not take, so
   * it describes neither the row that moved nor the address it moved to. The derived view is
   * dropped too, so both bindings re-derive from their new facts.
   *
   * Two phases, so a batch that swaps two keys cannot have one migration overwrite the other.
   */
  migrate(migrations: readonly { readonly from: FieldRef; readonly to: FieldRef }[]): void {
    const moves = migrations.map((migration) => ({
      from: bindingKey(migration.from.fieldId, migration.from.rowKey),
      to: bindingKey(migration.to.fieldId, migration.to.rowKey),
      ref: migration.to,
    }));
    for (const move of moves) {
      this.refusals.delete(move.from);
      this.refusals.delete(move.to);
      this.views.delete(move.from);
      this.views.delete(move.to);
    }
    this.migrateRefs(this.touched, moves);
    this.migrateRefs(this.edited, moves);
    this.migrateRefs(this.changed, moves);
    this.migrateRevealed(moves);
    this.migrateBaselines(moves);
  }

  private migrateRefs(target: Map<string, FieldRef>, moves: readonly BindingMove[]): void {
    const moved: { readonly to: string; readonly ref: FieldRef }[] = [];
    for (const move of moves) {
      if (!target.has(move.from)) continue;
      target.delete(move.from);
      moved.push({ to: move.to, ref: move.ref });
    }
    for (const entry of moved) target.set(entry.to, entry.ref);
  }

  private migrateRevealed(moves: readonly BindingMove[]): void {
    const moved: { readonly to: string; readonly entry: RevealedEntry }[] = [];
    for (const move of moves) {
      const entry = this.revealed.get(move.from);
      if (entry === undefined) continue;
      this.revealed.delete(move.from);
      moved.push({ to: move.to, entry: { ref: move.ref, keys: entry.keys } });
    }
    for (const entry of moved) this.revealed.set(entry.to, entry.entry);
  }

  private migrateBaselines(moves: readonly BindingMove[]): void {
    const moved: { readonly to: string; readonly baseline: Baseline }[] = [];
    for (const move of moves) {
      const baseline = this.baselines.get(move.from);
      if (baseline === undefined) continue;
      this.baselines.delete(move.from);
      moved.push({ to: move.to, baseline });
    }
    for (const entry of moved) this.baselines.set(entry.to, entry.baseline);
  }

  /** How many bindings are recorded as touched, so a churned list can count what it left. */
  touchedCount(): number {
    return this.touched.size;
  }

  /** How many bindings are recorded as changed, so a churned list can count what it left. */
  changedCount(): number {
    return this.changed.size;
  }

  /** Records the bindings a failed submit named, so their failures are revealed. */
  markTouchedAll(refs: readonly FieldRef[]): void {
    for (const ref of refs) this.markTouched(bindingKey(ref.fieldId, ref.rowKey), ref);
  }

  /** Every touched binding, in binding-key order so the summary is a stable value. */
  touchedBindings(): readonly string[] {
    return [...this.touched.keys()].sort();
  }

  /** Every binding the user has visited or deliberately changed, in stable key order. */
  answeredBindings(): readonly string[] {
    const keys = new Set([...this.touched.keys(), ...this.edited.keys()]);
    return [...keys].sort();
  }

  /** The failures one binding has already painted, or the shared empty set. */
  revealedOf(key: string): ReadonlySet<string> {
    return this.revealed.get(key)?.keys ?? NO_REVEALED;
  }

  /** Replaces one binding's painted-failure set, keeping its identity while the members hold. */
  setRevealed(ref: FieldRef, keys: ReadonlySet<string>): void {
    const key = bindingKey(ref.fieldId, ref.rowKey);
    const previous = this.revealed.get(key);
    if (keys.size === 0) {
      if (previous === undefined) return;
      this.revealed.delete(key);
      this.views.delete(key);
      return;
    }
    if (previous !== undefined && sameKeys(previous.keys, keys)) return;
    this.revealed.set(key, { ref, keys: Object.freeze(new Set(keys)) });
    this.views.delete(key);
  }

  /**
   * The bindings whose reveal state a reconciliation must revisit: everything the user has
   * answered and everything already painted. A binding outside both sets cannot start painting a
   * failure without one of these facts changing first.
   */
  revealCandidates(): readonly { readonly key: string; readonly ref: FieldRef }[] {
    const refs = new Map<string, FieldRef>();
    for (const [key, ref] of this.touched) refs.set(key, ref);
    for (const [key, ref] of this.edited) refs.set(key, ref);
    for (const [key, ref] of this.changed) refs.set(key, ref);
    for (const [key, entry] of this.revealed) refs.set(key, entry.ref);
    return [...refs].map(([key, ref]) => ({ key, ref }));
  }
}

/** The value one classification delivers, or `undefined` when this device may not read it. */
function delivered(value: ValueState): WireValue | undefined {
  return value.kind === 'value' ? value.value : undefined;
}

const NO_BASELINE: Baseline = Object.freeze({ visible: undefined, held: undefined });

/** The painted failures of one binding, with the reference the reconciler re-reads. */
interface RevealedEntry {
  readonly ref: FieldRef;
  readonly keys: ReadonlySet<string>;
}

/** One binding moving to the address its row now holds. */
interface BindingMove {
  readonly from: string;
  readonly to: string;
  readonly ref: FieldRef;
}

/** The shared empty reveal set, so a binding with nothing painted keeps one identity. */
const NO_REVEALED: ReadonlySet<string> = Object.freeze(new Set<string>());

/** Whether two reveal sets state the same failure identities. */
function sameKeys(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const key of left) if (!right.has(key)) return false;
  return true;
}

/**
 * The value the record holds at every binding, keyed by binding key.
 *
 * This is the baseline `dirty` compares against, and it is read from the record rather than from
 * the delivery projection because the two answer different questions: a `masked` value is absent
 * from what the device may read and present in the record, and only the record says whether the
 * user changed anything. A row is located by its wire-typed key in the array's committed order,
 * so a move re-keys nothing.
 */
export function heldValuesOf(
  record: Readonly<Record<string, WireValue>>,
  form: SessionFormState,
  facts: ReadonlyMap<string, FieldFacts>,
): ReadonlyMap<string, WireValue | undefined> {
  const held = new Map<string, WireValue | undefined>();
  // Index each array container's `addressableRows` once per capture so the container and its
  // members resolve each row's position in O(1) instead of scanning `form.fields` and the key
  // list on every row.
  const rowIndexByArray = new Map<string, ReadonlyMap<string | number, number>>();
  for (const field of form.fields) {
    const keys = field.addressableRows;
    if (keys === undefined || keys.length === 0) continue;
    const indexByKey = new Map<string | number, number>();
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      if (key !== undefined && !indexByKey.has(key)) indexByKey.set(key, index);
    }
    rowIndexByArray.set(field.fieldId, indexByKey);
  }
  for (const field of form.fields) {
    const fact = facts.get(field.fieldId);
    if (fact === undefined) continue;
    if (fact.arrayContainerId === undefined) {
      held.set(bindingKey(field.fieldId, undefined), valueAt(record, fact.path));
    }
    const rows = field.rows;
    if (rows === undefined || rows.length === 0) continue;
    const arrayId = fact.arrayContainerId ?? field.fieldId;
    const arrayFacts = facts.get(arrayId);
    const keyIndex = rowIndexByArray.get(arrayId);
    const elements = arrayFacts === undefined ? undefined : valueAt(record, arrayFacts.path);
    for (const row of rows) {
      const index = keyIndex?.get(row.rowKey);
      const element = index === undefined || !isWireArray(elements) ? undefined : elements[index];
      // A row binding of the array itself is the element; a member's row binding is that
      // member inside the row, and a member of a row is addressed by its own `fieldId`.
      held.set(
        bindingKey(field.fieldId, row.rowKey),
        element === undefined || fact.arrayContainerId === undefined
          ? element
          : valueAt(element, [field.fieldId]),
      );
    }
  }
  return held;
}

/** The value at one record path, or `undefined` where the record holds none. */
function valueAt(value: WireValue | undefined, path: readonly string[]): WireValue | undefined {
  let current: WireValue | undefined = value;
  for (const segment of path) {
    const raw: unknown = current;
    if (!isRecord(raw) || !Object.hasOwn(raw, segment)) return undefined;
    const next = raw[segment];
    if (!isWireValue(next)) return undefined;
    current = next;
  }
  return current;
}
