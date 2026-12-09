import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';
import { assertNever, sameWireValue } from '@azx-pbc/axiom-runtime';
import type {
  FormBlocker,
  LayoutNodeView,
  LayoutStepView,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { FormCandidate, FormStore, FormSummary } from './form-store.js';
import type { GateView } from './store/gates.js';
import { sameMediaLimit, sameSuggestions, sameWireParams } from './store/derive.js';
import { fieldFacts } from './store/fields.js';
import { findStepView, wizardSteps } from './store/layout.js';
import { nextVisibleStepId, previousVisibleStepId } from './store/steps.js';
import { visitedWith } from './store/wizard-cursor.js';
import { useFormSession } from './useField.js';
import { useLayout } from './useLayout.js';

/**
 * How one checkpoint reads in the wizard bar.
 *
 * `current` is the cursor's own page and outranks the others: the page a reader is on is the
 * current one even while it still needs repair, and `problemCount` states that repair. A page
 * that is not current is `blocked` while any visible field it places has a readiness reason,
 * `complete` once the reader has been there and it is clean, and `unvisited` before then.
 */
export type StepStatus = 'complete' | 'current' | 'unvisited' | 'blocked';

/** One visible step as the checkpoint bar reads it, in presentation order. */
export interface WizardStep {
  readonly stepId: string;
  /** The message key the step's title is written under. */
  readonly titleKey: string;
  /** Position among the visible steps; zero based. */
  readonly index: number;
  readonly status: StepStatus;
  /**
   * How many reasons stand in the way of this page: the readiness blockers whose field this
   * step places, plus the failing items of the gate the step itself declares. A hidden step and
   * a hidden field contribute none.
   */
  readonly problemCount: number;
}

/**
 * One reason the current page cannot be left.
 *
 * A field problem wraps the same `StepBlocker` `useStep` publishes, so a footer cannot state a
 * count the checkpoint bar disagrees with. A gate problem is the step's own gate, which names
 * no field and therefore never appears in a field's list.
 */
export type WizardProblem =
  | { readonly kind: 'field'; readonly blocker: StepBlocker }
  | {
      readonly kind: 'gate';
      readonly gateId: string;
      readonly itemId: string;
      readonly messageKey: string;
      readonly params?: Readonly<Record<string, WireValue>>;
      readonly paramsWithheld?: true;
    };

/** A branching flow's cursor, its checkpoints, and the pure moves a host may ask of it. */
export interface Wizard {
  /** Every step id in authored order, hidden ones included. */
  readonly stepIds: readonly string[];
  /** The steps a predicate or gate currently shows, in order. */
  readonly visibleStepIds: readonly string[];
  /** The visible checkpoints, with their derived status and problem count. */
  readonly steps: readonly WizardStep[];
  /** The cursor: the step the host asked for, or the first visible one before it is placed. */
  readonly stepId: string | undefined;
  /**
   * Whether the cursor may leave its page.
   *
   * It answers only for the current page: a reader who went back to a clean page may go forward
   * again even when a later page is still untouched. A cursored page with no visible step at all
   * cannot advance.
   */
  readonly canAdvance: boolean;
  /** The reasons the current page blocks, in summary order; empty when `canAdvance`. */
  readonly blockedBy: readonly WizardProblem[];
  readonly setStepId: (stepId: string) => void;
  /**
   * Moves to the first visible step after the cursor, and refuses without throwing when
   * `canAdvance` is false. A refusal is user intent, not a programmer error.
   */
  readonly next: () => void;
  /** Moves to the first visible step before the cursor. */
  readonly previous: () => void;
  /** Where `next` would land from `from`, without moving. */
  readonly nextVisibleStepId: (from: string) => string | undefined;
  /** Where `previous` would land from `from`, without moving. */
  readonly previousVisibleStepId: (from: string) => string | undefined;
}

/**
 * A wizard's cursor and its checkpoints, host-owned: the engine holds no step state.
 *
 * The cursor changes only through the returned setter (which `next` and `previous` use), so a
 * value edit can never move the user to another page. Hidden steps are skipped in both
 * directions: with the middle step hidden, next from step one is step three and previous from
 * step three is step one.
 *
 * A step that becomes hidden after the cursor was placed on it is not rendered: the published
 * cursor reconciles to the nearest visible step (the next one, then the previous, then the
 * first) so a host never renders a blank page. `setStepId` refuses an id the artifact does not
 * declare, and accepts a declared-but-hidden one, which the same reconciliation then moves.
 *
 * The checkpoint facts are derived from the same summary `useFormState` publishes and the same
 * `useStep` blocker filter, so the bar, the footer and the form-level readiness cannot disagree.
 * "Visited" is the session's own history: a step becomes visited when the cursor lands on it,
 * which is why a clean page reads `complete` after the reader leaves it and not before.
 */
export function useWizard(initialStepId?: string): Wizard {
  const views = useLayout();
  const { store, candidate, wizard: cursor } = useFormSession('useWizard');
  // One session cursor, read through the store subscription: every `useWizard` caller in this
  // provider sees the same step and the same visited history, and a move from one moves both.
  const { chosen, visited } = useSyncExternalStore(
    cursor.subscribe,
    cursor.getSnapshot,
    cursor.getSnapshot,
  );
  const steps = wizardSteps(views);
  const stepIds = steps.map((step) => step.stepId);
  const visible = new Set(steps.filter((step) => step.visible).map((step) => step.stepId));
  const visibleSteps = steps.filter((step) => step.visible);
  const visibleStepIds = visibleSteps.map((step) => step.stepId);
  const canSeed = initialStepId !== undefined && stepIds.includes(initialStepId);
  // Seed the shared session cursor once in a layout effect so render stays pure and every
  // `useWizard` caller in the provider observes the same starting step before paint.
  useLayoutEffect(() => {
    if (canSeed && initialStepId !== undefined) cursor.seed(initialStepId);
  }, [cursor, canSeed, initialStepId]);
  // Before the layout effect seeds the shared cursor (including during SSR where layout effects
  // do not run), fall back to this caller's declared starting step so server HTML renders the
  // requested page. Once the cursor is seeded (at provider mount via `initialStepId` or after a
  // move), `chosen` is defined and every caller under one provider reads the same session step.
  const chosenStep = chosen !== undefined && stepIds.includes(chosen) ? chosen : undefined;
  const stepId = cursorOf(
    chosenStep ?? (canSeed ? initialStepId : undefined),
    stepIds,
    visible,
    visibleStepIds,
  );
  const facts = useCheckpointFacts(store, candidate, stepId, visibleSteps);
  const currentFacts = facts.steps.find((step) => step.stepId === stepId);
  const blockedBy: readonly WizardProblem[] = Object.freeze([
    ...(currentFacts?.blockers ?? NO_BLOCKERS).map(
      (blocker): WizardProblem => Object.freeze({ kind: 'field', blocker }),
    ),
    ...gateProblemsOf(currentFacts?.gate),
  ]);
  const canAdvance = currentFacts !== undefined && blockedBy.length === 0;

  const checkpoints: readonly WizardStep[] = Object.freeze(
    visibleSteps.map((step, index) => {
      const stepFacts = facts.steps[index];
      const problems =
        stepFacts === undefined ? 0 : stepFacts.blockers.length + gateProblemCount(stepFacts.gate);
      // The cursor's page outranks every other answer. A page the reader has not reached is
      // unvisited even when its required fields are still empty: a checkpoint must not accuse a
      // page nobody has been shown. Once visited, a remaining reason makes it blocked.
      const status: StepStatus =
        step.stepId === stepId
          ? 'current'
          : !visited.has(step.stepId)
            ? 'unvisited'
            : problems > 0
              ? 'blocked'
              : 'complete';
      return Object.freeze({
        stepId: step.stepId,
        titleKey: step.titleKey,
        index,
        status,
        problemCount: problems,
      });
    }),
  );

  const setStepId = (next: string): void => {
    if (!steps.some((step) => step.stepId === next)) {
      throw new Error(
        `@azx-pbc/axiom-react: wizard step ${JSON.stringify(next)} is not declared by the layout`,
      );
    }
    cursor.update((state) => {
      const from =
        state.chosen === undefined
          ? stepId
          : cursorOf(state.chosen, stepIds, visible, visibleStepIds);
      const landed = cursorOf(next, stepIds, visible, visibleStepIds);
      return {
        chosen: next,
        visited: visitedWith(visitedWith(state.visited, from), landed),
      };
    });
  };
  return {
    stepIds,
    visibleStepIds,
    steps: checkpoints,
    stepId,
    canAdvance,
    blockedBy,
    setStepId,
    next: () => {
      // A move from a page that is not clean is refused, not thrown: a Next press is user
      // intent, and the host states the reason. The move itself is computed from the cursor the
      // state holds, so two calls in one handler advance twice rather than both reading the step
      // this render started on. A move that lands nowhere leaves the cursor where it is: the
      // last step has nowhere to go, and clearing it would place the user back on the first step.
      if (!canAdvance) return;
      cursor.update((state) => {
        const from =
          (state.chosen === undefined
            ? stepId
            : cursorOf(state.chosen, stepIds, visible, visibleStepIds)) ?? visibleStepIds[0];
        if (from === undefined) return state;
        const to = nextVisibleStepId(stepIds, visible, from) ?? from;
        // The page being left and the page being reached are both in the reader's history. A
        // hidden page is never either one, so it cannot become `complete` by being skipped.
        return { chosen: to, visited: visitedWith(visitedWith(state.visited, from), to) };
      });
    },
    previous: () => {
      cursor.update((state) => {
        const from =
          state.chosen === undefined
            ? stepId
            : cursorOf(state.chosen, stepIds, visible, visibleStepIds);
        if (from === undefined) return state;
        const to = previousVisibleStepId(stepIds, visible, from) ?? from;
        return { chosen: to, visited: visitedWith(visitedWith(state.visited, from), to) };
      });
    },
    nextVisibleStepId: (from) => nextVisibleStepId(stepIds, visible, from),
    previousVisibleStepId: (from) => previousVisibleStepId(stepIds, visible, from),
  };
}

/** One step's published facts: the blockers it owns and the gate it declares, by identity. */
interface StepFacts {
  readonly stepId: string;
  readonly blockers: readonly StepBlocker[];
  readonly gate: GateView | undefined;
}

/** The facts a checkpoint movement depends on, identity-stable across unrelated publishes. */
interface CheckpointFacts {
  readonly steps: readonly StepFacts[];
  readonly canAdvance: boolean;
}

interface CheckpointCache {
  readonly facts: CheckpointFacts;
}

/**
 * The per-store cache one wizard's checkpoints read.
 *
 * `useSyncExternalStore` compares by identity, so a publish that moved no checkpoint fact must
 * return the object the previous render held. The key is the visible step sequence; a layout
 * change therefore starts a fresh answer while an edit to another page reuses this one.
 */
const CHECKPOINT_FACTS = new WeakMap<FormStore, Map<string, CheckpointCache>>();

/**
 * Subscribes one wizard to the form channel and publishes only the facts a checkpoint can move.
 *
 * A keystroke that changes a different page's values leaves every step's blockers array and gate
 * view at the same identity (`stepBlockersOf` and `store.gateView` both preserve it), so the
 * snapshot is reused and the consumer does not render. That is the same discipline `useStep`
 * keeps for one step, applied to the whole sequence without calling a hook per step.
 */
function useCheckpointFacts(
  store: FormStore,
  candidate: FormCandidate,
  stepId: string | undefined,
  visibleSteps: readonly LayoutStepView[],
): CheckpointFacts {
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribeForm(onStoreChange),
    [store],
  );
  const key = `${stepId ?? ''}|${visibleSteps.map((step) => step.stepId).join(',')}`;
  const getSnapshot = useCallback(
    (): CheckpointFacts => checkpointFactsOf(store, candidate, visibleSteps, key, stepId),
    [store, candidate, visibleSteps, key, stepId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** One render's checkpoint answer, reusing the previous object when no step fact moved. */
function checkpointFactsOf(
  store: FormStore,
  candidate: FormCandidate,
  visibleSteps: readonly LayoutStepView[],
  key: string,
  stepId: string | undefined,
): CheckpointFacts {
  const current = store.isCurrentCandidate(candidate) ? candidate : undefined;
  const summary =
    current === undefined ? store.getFormSummary() : store.getCandidateFormSummary(current);
  const steps = visibleSteps.map(
    (step): StepFacts =>
      Object.freeze({
        stepId: step.stepId,
        blockers: stepBlockersOf(store, step, summary),
        gate: step.gateId === undefined ? undefined : store.gateView(current, step.gateId),
      }),
  );
  const currentFacts = steps.find((step) => step.stepId === stepId);
  const canAdvance =
    currentFacts !== undefined &&
    currentFacts.blockers.length === 0 &&
    gateProblemCount(currentFacts.gate) === 0;
  let byKey = CHECKPOINT_FACTS.get(store);
  if (byKey === undefined) {
    byKey = new Map();
    CHECKPOINT_FACTS.set(store, byKey);
  }
  const previous = byKey.get(key);
  if (
    previous !== undefined &&
    previous.facts.steps.length === steps.length &&
    previous.facts.steps.every((step, index) => {
      const next = steps[index];
      return (
        next !== undefined &&
        step.stepId === next.stepId &&
        step.blockers === next.blockers &&
        step.gate === next.gate
      );
    }) &&
    previous.facts.canAdvance === canAdvance
  ) {
    return previous.facts;
  }
  const facts: CheckpointFacts = Object.freeze({
    steps: Object.freeze(steps),
    canAdvance,
  });
  byKey.set(key, { facts });
  return facts;
}

const NO_GATE_PROBLEMS: readonly WizardProblem[] = Object.freeze([]);

/** How many reasons a step's own gate states; an open or absent gate states none. */
function gateProblemCount(gate: GateView | undefined): number {
  if (gate === undefined || gate.open) return 0;
  const failed = gate.items.filter((item) => item.status === 'FAIL').length;
  return failed === 0 ? 1 : failed;
}

/**
 * A step's own gate as reasons.
 *
 * A gate names no field, so it can never be one of a step's `StepBlocker`s; a step that declares
 * the gate still owns its verdict. An open gate states nothing. A closed gate states each item
 * that failed, and a closed gate with no failed item (an active gate the engine refused) states
 * one reason under the gate's own id rather than reporting a block with no cause.
 */
function gateProblemsOf(gate: GateView | undefined): readonly WizardProblem[] {
  if (gate === undefined || gate.open) return NO_GATE_PROBLEMS;
  const failed = gate.items.filter((item) => item.status === 'FAIL');
  if (failed.length === 0) {
    return Object.freeze([
      Object.freeze({
        kind: 'gate' as const,
        gateId: gate.gateId,
        itemId: gate.gateId,
        messageKey: gate.gateId,
      }),
    ]);
  }
  return Object.freeze(
    failed.map((item) =>
      Object.freeze({
        kind: 'gate' as const,
        gateId: gate.gateId,
        itemId: item.itemId,
        messageKey: item.messageKey,
        ...(item.params === undefined ? {} : { params: item.params }),
        ...(item.paramsWithheld === true ? { paramsWithheld: true as const } : {}),
      }),
    ),
  );
}

/**
 * The published cursor: the chosen step when it still shows, else the nearest visible one.
 *
 * A hidden cursor moves forward first, so the flow continues where it was heading; a hidden
 * last step falls back to the step before it, and a cursor that names no declared step starts
 * from the first visible one.
 */
function cursorOf(
  chosen: string | undefined,
  stepIds: readonly string[],
  visible: ReadonlySet<string>,
  visibleStepIds: readonly string[],
): string | undefined {
  const first = visibleStepIds[0];
  if (chosen === undefined) return first;
  if (visible.has(chosen)) return chosen;
  if (!stepIds.includes(chosen)) return first;
  return (
    nextVisibleStepId(stepIds, visible, chosen) ??
    previousVisibleStepId(stepIds, visible, chosen) ??
    first
  );
}

/**
 * A blocking reason the summary states against a field this step places.
 *
 * It is the summary's own entry, narrowed to the kinds that name a field: `gate` items,
 * `screen` failures and a record-scope rule that names no field are the form's reasons, not a
 * page's, so a step never claims them. Item and row failures keep the member's `fieldId` and
 * the row's key, exactly as `useFormState().blockers` states them; `messageKey` is the sentence
 * the host already renders, absent only where the artifact declared none (a cardinality
 * refusal, or a `required` rule that left the sentence to the host).
 */
export type StepBlocker = Extract<
  FormBlocker,
  | { readonly kind: 'rule' }
  | { readonly kind: 'required' }
  | { readonly kind: 'cardinality' }
  | { readonly kind: 'media' }
  | { readonly kind: 'rowCount' }
  | { readonly kind: 'invalidOption' }
  | { readonly kind: 'unavailableOption' }
> & { readonly fieldId: string };

/** One step's own facts: where it sits, whether it shows, and what stands in its way. */
export interface StepState {
  readonly stepId: string;
  readonly visible: boolean;
  /** Position in authored order; `-1` for a step the artifact does not declare. */
  readonly index: number;
  readonly gateId: string | undefined;
  readonly gate: GateView | undefined;
  /**
   * The summary's blocking reasons whose field this step places.
   *
   * A field counts as placed when the step places it, its array container or a record that
   * holds it, so a row member's failure belongs to the page an adopter actually painted. A
   * hidden step states none: nothing on it is a page the user can complete.
   */
  readonly blockers: readonly StepBlocker[];
  /**
   * Whether the current page may be left: no field blocker here, and the step's own gate — when
   * it declares one — is not blocking. A step that declares no gate is judged by its fields
   * alone; the primary gate is never borrowed. A hidden step is never ready. This is a
   * navigation answer from the summary's local readiness, not the submission verdict the server
   * re-derives.
   */
  readonly ready: boolean;
}

const NO_BLOCKERS: readonly StepBlocker[] = Object.freeze([]);

/**
 * One wizard step, by the id the layout states.
 *
 * `blockers` and `ready` are derived from the same summary `useFormState` publishes and the
 * same gate `useGate` presents, so a page cannot disagree with the form-level badge: the list
 * is `summary.blockers` filtered by the fields this step's subtree places, never a second
 * readiness rule. The placement is static per artifact, so it is read once; the filter walks
 * only the fields in this step, and the per-summary index and per-step answer are memoised
 * against the summary object, so an unrelated keystroke costs no scan and a publish that moved
 * no summary fact reuses both.
 *
 * The gate is read from the same derived state `useGate` presents, so a step's gate and the
 * form-level badge cannot disagree. The step's own visibility is the presentation channel's
 * answer: a hidden step is skipped by the wizard's moves and never rendered by a host that
 * checks it, and a hidden page reports `ready: false` with no blockers because there is no
 * page to leave.
 */
export function useStep(stepId: string): StepState {
  const views = useLayout();
  const { store, candidate } = useFormSession('useStep');
  const steps = wizardSteps(views);
  const index = steps.findIndex((step) => step.stepId === stepId);
  const step = findStepView(views, stepId);
  const gateId = step?.gateId;
  const visible = step?.visible ?? false;
  const subscribe = useCallback(
    (onStoreChange: () => void): (() => void) => store.subscribeLayout(onStoreChange),
    [store],
  );
  const getSnapshot = useCallback(
    (): StepSnapshot => snapshotOf(store, candidate, stepId, step, visible, gateId),
    [store, candidate, stepId, step, visible, gateId],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    stepId,
    visible,
    index,
    gateId,
    gate: snapshot.gate,
    blockers: snapshot.blockers,
    ready: snapshot.ready,
  };
}

/** What one step's subscription publishes: the facts that can move its answer. */
interface StepSnapshot {
  readonly gate: GateView | undefined;
  readonly blockers: readonly StepBlocker[];
  readonly ready: boolean;
  readonly visible: boolean;
}

/** The last snapshot of one step, so a publish that moved nothing it states reuses it. */
interface SnapshotCache {
  readonly blockers: readonly StepBlocker[];
  readonly gate: GateView | undefined;
  readonly visible: boolean;
  readonly ready: boolean;
  readonly snapshot: StepSnapshot;
}

const STEP_SNAPSHOTS = new WeakMap<FormStore, Map<string, SnapshotCache>>();

/**
 * One step's published answer, reading the summary and gate from the store the way
 * `useFormState` and `useGate` do.
 *
 * `useSyncExternalStore` compares by identity, so a publish that moved neither this step's
 * blockers nor its gate returns the object the previous render already held; the component is
 * not rendered again, exactly as the layout channel keeps its identity across an edit it does
 * not read. The blockers array is itself borrowed from the previous summary when it states the
 * same reasons, so an edit that changes another page's blockers cannot re-render this one.
 */
function snapshotOf(
  store: FormStore,
  candidate: FormCandidate,
  stepId: string,
  step: LayoutStepView | undefined,
  visible: boolean,
  gateId: string | undefined,
): StepSnapshot {
  const current = store.isCurrentCandidate(candidate) ? candidate : undefined;
  const summary =
    current === undefined ? store.getFormSummary() : store.getCandidateFormSummary(current);
  const gate = gateId === undefined ? undefined : store.gateView(current, gateId);
  const blockers =
    visible && step !== undefined ? stepBlockersOf(store, step, summary) : NO_BLOCKERS;
  const ready = visible && blockers.length === 0 && (gate === undefined || gate.open);
  let byStep = STEP_SNAPSHOTS.get(store);
  if (byStep === undefined) {
    byStep = new Map();
    STEP_SNAPSHOTS.set(store, byStep);
  }
  const previous = byStep.get(stepId);
  if (
    previous !== undefined &&
    previous.blockers === blockers &&
    previous.gate === gate &&
    previous.visible === visible &&
    previous.ready === ready
  ) {
    return previous.snapshot;
  }
  const snapshot: StepSnapshot = Object.freeze({ gate, blockers, ready, visible });
  byStep.set(stepId, { blockers, gate, visible, ready, snapshot });
  return snapshot;
}

/** A blocker with the summary position it held, so a step's list keeps the summary's order. */
interface IndexedStepBlocker {
  readonly blocker: StepBlocker;
  readonly order: number;
}

/**
 * The static field set of each step, keyed by session and step id.
 *
 * Placement is a declaration fact, not a per-pass answer: `visibleWhen` moves a step's chrome,
 * never which fields it holds. The set therefore lives as long as the session's artifact or
 * draft. Two drafts may share one declaration array while their layouts place different fields.
 */
const PLACED_FIELDS = new WeakMap<FormStore, Map<string, readonly string[]>>();

/** One summary's blockers grouped by field, built once per summary rather than once per step. */
const BLOCKER_INDEX = new WeakMap<
  FormSummary,
  ReadonlyMap<string, readonly IndexedStepBlocker[]>
>();

/** The per-step answer, so a step re-read during a render does not filter again. */
const STEP_BLOCKERS = new WeakMap<
  FormStore,
  WeakMap<FormSummary, Map<string, readonly StepBlocker[]>>
>();

/**
 * The last answer each step stated, so a new summary that repeats it keeps the same array.
 *
 * `buildFormSummary` copies its blocker entries, so two summaries that state the same reasons
 * hold different objects. Comparing the reasons here is what lets `useSyncExternalStore` see one
 * answer: an edit on another page then leaves this step unrendered.
 */
const LAST_STEP_BLOCKERS = new WeakMap<FormStore, Map<string, readonly StepBlocker[]>>();

/**
 * The summary entries whose field this step places.
 *
 * The step's placed leaves are expanded through their declarations, so a member of a placed
 * array or record is attributed to the page that painted the container. The index is built
 * once per summary; this then reads only the fields this step holds, in summary order.
 */
function stepBlockersOf(
  store: FormStore,
  step: LayoutStepView,
  summary: FormSummary,
): readonly StepBlocker[] {
  let bySummary = STEP_BLOCKERS.get(store);
  if (bySummary === undefined) {
    bySummary = new WeakMap();
    STEP_BLOCKERS.set(store, bySummary);
  }
  let byStep = bySummary.get(summary);
  if (byStep === undefined) {
    byStep = new Map();
    bySummary.set(summary, byStep);
  }
  const cached = byStep.get(step.stepId);
  if (cached !== undefined) return cached;
  const index = blockerIndex(summary);
  const collected: IndexedStepBlocker[] = [];
  for (const fieldId of placedFieldIds(store, step)) {
    const entries = index.get(fieldId);
    if (entries === undefined) continue;
    for (const entry of entries) collected.push(entry);
  }
  collected.sort((left, right) => left.order - right.order);
  const next = collected.map((entry) => entry.blocker);
  const last = lastBlockersOf(store);
  const previous = last.get(step.stepId);
  const blockers: readonly StepBlocker[] =
    previous !== undefined && sameStepBlockers(previous, next) ? previous : Object.freeze(next);
  last.set(step.stepId, blockers);
  byStep.set(step.stepId, blockers);
  return blockers;
}

function lastBlockersOf(store: FormStore): Map<string, readonly StepBlocker[]> {
  const cached = LAST_STEP_BLOCKERS.get(store);
  if (cached !== undefined) return cached;
  const created = new Map<string, readonly StepBlocker[]>();
  LAST_STEP_BLOCKERS.set(store, created);
  return created;
}

/** Whether two step blocker lists state the same reasons, so a new summary may reuse the array. */
function sameStepBlockers(left: readonly StepBlocker[], right: readonly StepBlocker[]): boolean {
  return (
    left.length === right.length &&
    left.every((blocker, index) => {
      const other = right[index];
      return other !== undefined && sameStepBlocker(blocker, other);
    })
  );
}

function sameStepBlocker(left: StepBlocker, right: StepBlocker): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case 'rule':
      return (
        right.kind === 'rule' &&
        left.ruleId === right.ruleId &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params) &&
        sameSuggestions(left.suggestions, right.suggestions)
      );
    case 'required':
      return (
        right.kind === 'required' &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params)
      );
    case 'cardinality':
      return (
        right.kind === 'cardinality' &&
        left.fieldId === right.fieldId &&
        left.bound === right.bound &&
        left.count === right.count &&
        left.limit === right.limit
      );
    case 'media':
      return (
        right.kind === 'media' &&
        left.fieldId === right.fieldId &&
        left.member === right.member &&
        left.value === right.value &&
        left.index === right.index &&
        left.rowKey === right.rowKey &&
        sameMediaLimit(left.limit, right.limit)
      );
    case 'rowCount':
      return (
        right.kind === 'rowCount' &&
        left.fieldId === right.fieldId &&
        left.expected === right.expected &&
        left.actual === right.actual &&
        left.source === right.source &&
        left.reason === right.reason &&
        left.ceiling === right.ceiling
      );
    case 'invalidOption':
      return (
        right.kind === 'invalidOption' &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        sameWireValue(left.value, right.value)
      );
    case 'unavailableOption':
      return (
        right.kind === 'unavailableOption' &&
        left.fieldId === right.fieldId &&
        left.rowKey === right.rowKey &&
        left.code === right.code &&
        left.messageKey === right.messageKey &&
        left.paramsWithheld === right.paramsWithheld &&
        sameWireParams(left.params, right.params) &&
        sameSuggestions(left.suggestions, right.suggestions)
      );
    default:
      return assertNever(left);
  }
}

/** One summary's field-named blockers, in summary order, indexed by the field they name. */
function blockerIndex(summary: FormSummary): ReadonlyMap<string, readonly IndexedStepBlocker[]> {
  const cached = BLOCKER_INDEX.get(summary);
  if (cached !== undefined) return cached;
  const mutable = new Map<string, IndexedStepBlocker[]>();
  for (const [order, blocker] of summary.blockers.entries()) {
    if (!isStepBlocker(blocker)) continue;
    const entries = mutable.get(blocker.fieldId);
    const entry: IndexedStepBlocker = Object.freeze({ blocker, order });
    if (entries === undefined) mutable.set(blocker.fieldId, [entry]);
    else entries.push(entry);
  }
  const index = new Map<string, readonly IndexedStepBlocker[]>();
  for (const [fieldId, entries] of mutable) index.set(fieldId, Object.freeze(entries));
  BLOCKER_INDEX.set(summary, index);
  return index;
}

/** Whether a summary blocker names the field a step must hold to own it. */
function isStepBlocker(blocker: FormBlocker): blocker is StepBlocker {
  switch (blocker.kind) {
    case 'rule':
    case 'required':
    case 'cardinality':
    case 'scale':
    case 'media':
    case 'rowCount':
    case 'invalidOption':
    case 'unavailableOption':
      return blocker.fieldId !== undefined;
    case 'gate':
    case 'screen':
      return false;
    default:
      return assertNever(blocker);
  }
}

/**
 * Every field a step places, and every member those declarations hold.
 *
 * The walk is a step's own subtree, so the cost is the step rather than the report.
 */
function placedFieldIds(store: FormStore, step: LayoutStepView): readonly string[] {
  let byStep = PLACED_FIELDS.get(store);
  if (byStep === undefined) {
    byStep = new Map();
    PLACED_FIELDS.set(store, byStep);
  }
  const cached = byStep.get(step.stepId);
  if (cached !== undefined) return cached;
  const facts = fieldFacts(store.source.fields);
  const ids: string[] = [];
  const seen = new Set<string>();
  const addDeclaration = (fieldId: string): void => {
    if (seen.has(fieldId)) return;
    seen.add(fieldId);
    ids.push(fieldId);
    for (const member of facts.get(fieldId)?.field.fields ?? []) addDeclaration(member.fieldId);
  };
  for (const child of step.children) visitPlacedFields(child, addDeclaration);
  const placed = Object.freeze(ids);
  byStep.set(step.stepId, placed);
  return placed;
}

/** Calls `visit` for every field leaf a layout node places, depth first. */
function visitPlacedFields(node: LayoutNodeView, visit: (fieldId: string) => void): void {
  switch (node.kind) {
    case 'field':
      visit(node.fieldId);
      return;
    case 'section':
    case 'group':
    case 'step':
    case 'wizard':
      for (const child of node.children) visitPlacedFields(child, visit);
      return;
    case 'heading':
    case 'callout':
    case 'divider':
    case 'sop_block':
    case 'summary_card':
      return;
    default:
      return assertNever(node);
  }
}
