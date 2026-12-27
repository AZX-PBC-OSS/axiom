import { AxiomError, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  ContextRoot,
  EngineOperation,
  EngineOutcome,
  FieldRef,
  LastPass,
  OptionDomains,
  OptionSource,
  SessionRefusal,
  ValueState,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { SessionCandidate, SessionEngine, SessionFormState } from '../session-engine.js';
import { fieldFactsOf } from './fields.js';
import type { FieldFacts } from './fields.js';
import { createFormStateIndex } from './form-state-index.js';
import type { FormStateIndex } from './form-state-index.js';
import { foldCommittedInputs, optionContextDerivationOf } from './inputs.js';
import type { OptionContextDerivation, SessionInputs } from './inputs.js';
import { optionPageKey } from './option-pages.js';
import type { OptionBasis, OptionEntryBasis, OptionPages } from './option-pages.js';

/**
 * Shadow-engine backing for a proposal whose operations moved one or more option-domain bases.
 *
 * The shadow engine evaluates the candidate against only the surviving option domains without
 * mutating the live page machine, and `commitCandidate` verifies that committed state has not moved
 * before committing the candidate on that shadow engine.
 */
interface FilteredProposalBacking {
  readonly committedEngine: SessionEngine;
  readonly committedMutation: number;
  readonly committedForm: SessionFormState;
  readonly committedPass: LastPass;
  readonly shadowEngine: SessionEngine;
  readonly shadowInputs: SessionInputs;
}

/** Narrow store surface that `createOptionLifecycle` needs to coordinate domains and engines. */
export interface OptionLifecycleHost {
  readonly schemaId: string;
  readonly facts: ReadonlyMap<string, FieldFacts>;
  readonly contextRoots: readonly ContextRoot[] | undefined;
  readonly optionPages: OptionPages;
  readonly openEngine: (
    inputs: SessionInputs,
    values: Readonly<Record<string, WireValue>>,
    sessionWrites: readonly FieldRef[],
    identity: Readonly<Record<string, readonly string[]>> | undefined,
  ) => SessionEngine;
}

/** Result of opening a preview engine with pure option-domain filtering. */
interface PreviewOptionEngine {
  readonly engine: SessionEngine;
  readonly inputs: SessionInputs;
}

/** Outcome of reconciling retained option entries against a newly committed session state. */
type ReconcileCommittedResult =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'inputs-only'; readonly inputs: SessionInputs }
  | { readonly kind: 'reopened'; readonly engine: SessionEngine; readonly inputs: SessionInputs };

/** Outcome of checking whether the page machine's offered domains moved since the last sync. */
type DomainSyncResult =
  | { readonly changed: false }
  | { readonly changed: true; readonly domains: OptionDomains | undefined };

/** Outcome of committing a derived candidate directly or through its shadow engine backing. */
type CommitCandidateResult =
  | { readonly kind: 'direct'; readonly outcome: EngineOutcome }
  | {
      readonly kind: 'shadow';
      readonly outcome: EngineOutcome;
      readonly engine: SessionEngine;
      readonly inputs: SessionInputs;
    }
  | { readonly kind: 'stale'; readonly outcome: SessionRefusal };

/** Session-scoped coordinator for option basis derivation, shadow proposals, and reconciliation. */
export interface OptionLifecycle {
  /** Canonical current option domains, with an empty domain always represented as `undefined`. */
  domains(): OptionDomains | undefined;
  /** The basis one option page list is keyed by for `(engine, inputs)`. */
  basisOf(
    engine: SessionEngine,
    inputs: SessionInputs,
    fieldId: string,
    rowKey?: string | number,
  ): OptionBasis;
  /** The declared host option `sourceId` for one field, refusing fields with no host source. */
  sourceId(fieldId: string, rowKey?: string | number): string;
  /** The bindings whose changes re-key one host option list. */
  dependencyRefs(fieldId: string, rowKey?: string | number): readonly FieldRef[];
  /** Registers for the basis members published here; context moves wake through page reconciliation. */
  subscribeBasis(listener: () => void): () => void;
  /** Notifies basis listeners when `recordDate` or `accessVersion` moved since the last publish. */
  publishBasis(recordDate: string | undefined, accessVersion: number): void;
  /** Opens a preview engine after purely filtering out domains whose basis moved. */
  openPreviewEngine(
    baseInputs: SessionInputs,
    values: Readonly<Record<string, WireValue>>,
    sessionWrites: readonly FieldRef[],
    manifest: Readonly<Record<string, readonly string[]>>,
  ): PreviewOptionEngine;
  /** Reconciles retained option entries in place during a render commit and returns aligned inputs. */
  reconcileCommit(engine: SessionEngine, inputs: SessionInputs): SessionInputs;
  /** Reconciles retained option entries after an imperative write or session-input update. */
  reconcileCommitted(engine: SessionEngine, inputs: SessionInputs): ReconcileCommittedResult;
  /** Resets retained option entries for a new session and clears canonical domains. */
  resetSession(): void;
  /** Syncs canonical domains when `optionPages` notifies a change. */
  syncDomainChange(): DomainSyncResult;
  /** Derives a proposal without mutating `optionPages`, filtering out stale option domains. */
  propose(
    engine: SessionEngine,
    inputs: SessionInputs,
    committedMutation: number,
    operations: readonly EngineOperation[],
  ): ReturnType<SessionEngine['propose']>;
  /** Commits a derived candidate on either the live engine or its recorded shadow engine. */
  commitCandidate(
    candidate: SessionCandidate,
    engine: SessionEngine,
    committedMutation: number,
  ): CommitCandidateResult;
  /** Claims and clears whether reconciled or reset entries owe a post-publish `notifyAll()`. */
  takePendingNotify(): boolean;
}

/** Normalises empty domain maps to `undefined` so empty domains keep one canonical representation. */
function normalizeOptionDomains(domains: OptionDomains | undefined): OptionDomains | undefined {
  return domains === undefined || domains.size === 0 ? undefined : domains;
}

/** Whether two option-domain maps state the exact same binding keys and domain entries. */
function sameDomainEntries(
  left: OptionDomains | undefined,
  right: OptionDomains | undefined,
): boolean {
  if (left === right) return true;
  const leftSize = left?.size ?? 0;
  const rightSize = right?.size ?? 0;
  if (leftSize !== rightSize) return false;
  if (leftSize === 0) return true;
  if (left === undefined || right === undefined) return false;
  for (const [key, entry] of right) {
    if (left.get(key) !== entry) return false;
  }
  return true;
}

/**
 * The host source one field declares, refusing a field the caller cannot page.
 *
 * A `field` source takes its domain from another field's array, without a loader; asking for
 * pages of one is a programming error, named rather than answered with an empty domain.
 */
function hostOptionSource(
  source: CompiledField['optionSource'],
  fieldId: string,
): Extract<OptionSource, { kind: 'host' }> {
  if (source?.kind !== 'host') {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${JSON.stringify(fieldId)} declares no host option source, so it has no pages to load`,
      fieldId,
    );
  }
  return source;
}

/**
 * One dependency value, spelled so two bases differ exactly when the values differ.
 *
 * The wire contract's equality is member-order-insensitive (`sameWireValue`), so the text has to
 * be canonical: `JSON.stringify` spells `{a,b}` and `{b,a}` differently for one value, and a
 * dependency that is a record would then reload every page of the list on a render that changed
 * nothing. The restricted canonical form is the same text the engine hashes, so the basis cannot
 * disagree with the wire contract about when two values are the same.
 */
function valueSignature(value: WireValue | undefined): string {
  return value === undefined ? '-' : canonicalizeRestricted(value);
}

/** Computes the declared dependency references for one host-sourced binding. */
function optionDependencyRefsOf(
  facts: ReadonlyMap<string, FieldFacts>,
  schemaId: string,
  fieldId: string,
  rowKey?: string | number,
): readonly FieldRef[] {
  const entry = fieldFactsOf(facts, fieldId, rowKey, schemaId);
  const source = hostOptionSource(entry.field.optionSource, fieldId);
  return (source.dependsOn ?? []).map((depId) => {
    const dependency = facts.get(depId);
    return dependency?.arrayContainerId !== undefined && rowKey !== undefined
      ? { fieldId: depId, rowKey }
      : { fieldId: depId };
  });
}

function buildOptionBasis(
  facts: ReadonlyMap<string, FieldFacts>,
  schemaId: string,
  fieldId: string,
  rowKey: string | number | undefined,
  sourceId: string,
  context: OptionContextDerivation,
  recordDate: string | undefined,
  accessVersion: number,
  readValue: (ref: FieldRef) => ValueState,
): OptionBasis {
  const dependsOn: Record<string, WireValue | undefined> = {};
  let readable = true;
  for (const ref of optionDependencyRefsOf(facts, schemaId, fieldId, rowKey)) {
    const value = readValue(ref);
    if (value.kind === 'withheld') {
      readable = false;
      dependsOn[ref.fieldId] = undefined;
      continue;
    }
    dependsOn[ref.fieldId] = value.kind === 'value' ? value.value : undefined;
  }
  const dependencies = Object.keys(dependsOn)
    .map((depId) => `${depId}=${valueSignature(dependsOn[depId])}`)
    .join('\u0001');
  const pageKey = optionPageKey(fieldId, rowKey);
  const signature = [
    schemaId,
    pageKey,
    sourceId,
    recordDate ?? '',
    String(accessVersion),
    readable ? '1' : '0',
    dependencies,
    context.canonicalText,
  ].join('\u0000');
  return {
    fieldId,
    ...(rowKey === undefined ? {} : { rowKey }),
    sourceId,
    dependsOn: Object.freeze(dependsOn),
    context: context.context,
    readable,
    signature,
  };
}

/** Derives one binding's option basis directly from `(engine, inputs)`. */
function optionBasisFor(
  facts: ReadonlyMap<string, FieldFacts>,
  schemaId: string,
  engine: SessionEngine,
  inputs: SessionInputs,
  fieldId: string,
  rowKey?: string | number,
): OptionBasis {
  const entry = fieldFactsOf(facts, fieldId, rowKey, schemaId);
  const source = hostOptionSource(entry.field.optionSource, fieldId);
  return buildOptionBasis(
    facts,
    schemaId,
    fieldId,
    rowKey,
    source.sourceId,
    optionContextDerivationOf(inputs.context),
    inputs.env.recordDate,
    engine.lastPass().accessVersion,
    (ref) => engine.getField(ref.fieldId, ref.rowKey).value,
  );
}

/**
 * Derives one binding's option basis from a derived form snapshot, returning `undefined` only when
 * the binding's row is no longer addressable in the snapshot.
 *
 * Declaration and host-source violations, missing dependency declarations, and canonicalisation
 * failures still throw so real derivation defects surface instead of disguising themselves as a
 * disappeared row.
 */
function optionBasisFromForm(
  facts: ReadonlyMap<string, FieldFacts>,
  schemaId: string,
  index: FormStateIndex,
  recordDate: string | undefined,
  context: OptionContextDerivation,
  accessVersion: number,
  fieldId: string,
  rowKey?: string | number,
): OptionBasis | undefined {
  const entry = fieldFactsOf(facts, fieldId, rowKey, schemaId);
  const source = hostOptionSource(entry.field.optionSource, fieldId);
  if (rowKey !== undefined) {
    const containerId = entry.arrayContainerId ?? fieldId;
    const container = index.field(containerId);
    if (container === undefined || !index.hasAddressableRow(container, rowKey)) return undefined;
  }
  let missingRow = false;
  const basis = buildOptionBasis(
    facts,
    schemaId,
    fieldId,
    rowKey,
    source.sourceId,
    context,
    recordDate,
    accessVersion,
    (ref) => {
      const field = index.field(ref.fieldId);
      if (field === undefined) {
        throw new AxiomError('ENGINE_ERROR', `no field is named ${ref.fieldId}`, ref.fieldId);
      }
      if (ref.rowKey === undefined) return field.value;
      const row = index.row(field, ref.rowKey);
      if (row === undefined) {
        missingRow = true;
        return { kind: 'absent' };
      }
      return row.value;
    },
  );
  return missingRow ? undefined : basis;
}

/** Builds a pure basis-matching predicate over a derived `SessionFormState`. */
export function formBasisMatcher(
  facts: ReadonlyMap<string, FieldFacts>,
  schemaId: string,
  form: SessionFormState,
  recordDate: string | undefined,
  rawContext: Readonly<Record<string, unknown>> | undefined,
): (entry: OptionEntryBasis) => boolean {
  const index = createFormStateIndex(form);
  const accessVersion = form.report.accessVersion;
  const context = optionContextDerivationOf(rawContext);
  return (entry: OptionEntryBasis): boolean => {
    const current = optionBasisFromForm(
      facts,
      schemaId,
      index,
      recordDate,
      context,
      accessVersion,
      entry.fieldId,
      entry.rowKey,
    );
    return (
      current !== undefined &&
      current.signature === entry.basis.signature &&
      current.readable === entry.basis.readable
    );
  };
}

/** Builds a pure basis-matching predicate over an engine's derived form state without swallowing defects. */
export function basisMatcherFor(
  facts: ReadonlyMap<string, FieldFacts>,
  schemaId: string,
  engine: SessionEngine,
  inputs: SessionInputs,
): (entry: OptionEntryBasis) => boolean {
  return formBasisMatcher(
    facts,
    schemaId,
    engine.getFormState(),
    inputs.env.recordDate,
    inputs.context,
  );
}

/** Creates the session-scoped option-lifecycle coordinator owned by `FormStore`. */
export function createOptionLifecycle(host: OptionLifecycleHost): OptionLifecycle {
  const { facts, schemaId, contextRoots, optionPages, openEngine } = host;
  let optionDomains: OptionDomains | undefined;
  let pendingOptionNotify = false;
  const filteredProposalBackings = new WeakMap<SessionCandidate, FilteredProposalBacking>();
  const basisSubscriptions = new Set<() => void>();
  let publishedBasis:
    | { readonly recordDate: string | undefined; readonly accessVersion: number }
    | undefined;

  return {
    domains(): OptionDomains | undefined {
      return optionDomains;
    },

    basisOf(
      engine: SessionEngine,
      inputs: SessionInputs,
      fieldId: string,
      rowKey?: string | number,
    ): OptionBasis {
      return optionBasisFor(facts, schemaId, engine, inputs, fieldId, rowKey);
    },

    sourceId(fieldId: string, rowKey?: string | number): string {
      const entry = fieldFactsOf(facts, fieldId, rowKey, schemaId);
      return hostOptionSource(entry.field.optionSource, fieldId).sourceId;
    },

    dependencyRefs(fieldId: string, rowKey?: string | number): readonly FieldRef[] {
      return optionDependencyRefsOf(facts, schemaId, fieldId, rowKey);
    },

    subscribeBasis(listener: () => void): () => void {
      basisSubscriptions.add(listener);
      return (): void => {
        basisSubscriptions.delete(listener);
      };
    },

    publishBasis(recordDate: string | undefined, accessVersion: number): void {
      const next = { recordDate, accessVersion };
      const previous = publishedBasis;
      publishedBasis = next;
      if (
        previous !== undefined &&
        previous.recordDate === next.recordDate &&
        previous.accessVersion === next.accessVersion
      ) {
        return;
      }
      for (const listener of [...basisSubscriptions]) listener();
    },

    openPreviewEngine(
      baseInputs: SessionInputs,
      values: Readonly<Record<string, WireValue>>,
      sessionWrites: readonly FieldRef[],
      manifest: Readonly<Record<string, readonly string[]>>,
    ): PreviewOptionEngine {
      if (optionDomains === undefined) {
        return {
          engine: openEngine(baseInputs, values, sessionWrites, manifest),
          inputs: baseInputs,
        };
      }
      // Open provisionally without stale option domains, filter purely with `domainsFor`, and
      // only re-open if surviving domains remain. Zero mutation to `optionPages` keeps `preview`
      // safe under React Concurrent rendering and StrictMode.
      const provisionalInputs: SessionInputs = { ...baseInputs, optionDomains: undefined };
      const provisional = openEngine(provisionalInputs, values, sessionWrites, manifest);
      const filtered = normalizeOptionDomains(
        optionPages.domainsFor(basisMatcherFor(facts, schemaId, provisional, provisionalInputs)),
      );
      const inputs: SessionInputs = { ...baseInputs, optionDomains: filtered };
      const engine =
        filtered === undefined ? provisional : openEngine(inputs, values, sessionWrites, manifest);
      return { engine, inputs };
    },

    reconcileCommit(engine: SessionEngine, inputs: SessionInputs): SessionInputs {
      if (!optionPages.hasEntries()) return inputs;
      const before = optionPages.domains();
      const after = optionPages.reconcile(basisMatcherFor(facts, schemaId, engine, inputs));
      if (after === before) return inputs;
      // Preview already opened `engine` with the exact surviving domains for this basis, so commit
      // reconciliation only resets stale entries in place, aligns the cached map reference on
      // `inputs`, and schedules the post-publish option notification.
      const normalized = normalizeOptionDomains(after);
      optionDomains = normalized;
      pendingOptionNotify = true;
      return { ...inputs, optionDomains: normalized };
    },

    reconcileCommitted(engine: SessionEngine, inputs: SessionInputs): ReconcileCommittedResult {
      if (!optionPages.hasEntries()) return { kind: 'unchanged' };
      const before = optionPages.domains();
      const after = optionPages.reconcile(basisMatcherFor(facts, schemaId, engine, inputs));
      if (after === before) return { kind: 'unchanged' };
      const normalized = normalizeOptionDomains(after);
      const nextInputs: SessionInputs = { ...inputs, optionDomains: normalized };
      optionDomains = normalized;
      pendingOptionNotify = true;
      if (sameDomainEntries(inputs.optionDomains, normalized)) {
        return { kind: 'inputs-only', inputs: nextInputs };
      }
      const nextEngine = openEngine(
        nextInputs,
        engine.values(),
        engine.sessionWrites(),
        engine.rowManifest(),
      );
      return { kind: 'reopened', engine: nextEngine, inputs: nextInputs };
    },

    resetSession(): void {
      const hadOptions = optionPages.resetSession();
      optionDomains = undefined;
      pendingOptionNotify = hadOptions;
    },

    syncDomainChange(): DomainSyncResult {
      const next = normalizeOptionDomains(optionPages.domains());
      if (sameDomainEntries(optionDomains, next)) return { changed: false };
      optionDomains = next;
      return { changed: true, domains: next };
    },

    propose(
      engine: SessionEngine,
      inputs: SessionInputs,
      committedMutation: number,
      operations: readonly EngineOperation[],
    ): ReturnType<SessionEngine['propose']> {
      const initial = engine.propose(operations);
      if (initial.outcome === 'refused') return initial;
      if (optionDomains === undefined) return initial;
      const folded = foldCommittedInputs({
        inputs,
        operations,
        contextRoots,
        accessVersion: initial.candidate.form.report.accessVersion,
      });
      const candidateInputs = folded.kind === 'changed' ? folded.inputs : inputs;
      const filtered = normalizeOptionDomains(
        optionPages.domainsFor(
          formBasisMatcher(
            facts,
            schemaId,
            initial.candidate.form,
            candidateInputs.env.recordDate,
            candidateInputs.context,
          ),
        ),
      );
      if (sameDomainEntries(optionDomains, filtered)) return initial;
      const shadowInputs: SessionInputs = { ...inputs, optionDomains: filtered };
      const shadowEngine = openEngine(
        shadowInputs,
        engine.values(),
        engine.sessionWrites(),
        engine.rowManifest(),
      );
      const clean = shadowEngine.propose(operations);
      if (clean.outcome === 'refused') return clean;
      filteredProposalBackings.set(clean.candidate, {
        committedEngine: engine,
        committedMutation,
        committedForm: engine.getFormState(),
        committedPass: engine.lastPass(),
        shadowEngine,
        shadowInputs,
      });
      return clean;
    },

    commitCandidate(
      candidate: SessionCandidate,
      engine: SessionEngine,
      committedMutation: number,
    ): CommitCandidateResult {
      const backing = filteredProposalBackings.get(candidate);
      if (backing === undefined) {
        return { kind: 'direct', outcome: engine.commit(candidate) };
      }
      if (
        backing.committedEngine !== engine ||
        backing.committedMutation !== committedMutation ||
        backing.committedForm !== engine.getFormState() ||
        backing.committedPass !== engine.lastPass()
      ) {
        return {
          kind: 'stale',
          outcome: Object.freeze({
            outcome: 'refused' as const,
            code: 'STALE_BASIS' as const,
            basis: candidate.basis,
          }),
        };
      }
      const outcome = backing.shadowEngine.commit(candidate);
      if (outcome.outcome !== 'committed') {
        return { kind: 'direct', outcome };
      }
      return {
        kind: 'shadow',
        outcome,
        engine: backing.shadowEngine,
        inputs: backing.shadowInputs,
      };
    },

    takePendingNotify(): boolean {
      const pending = pendingOptionNotify;
      pendingOptionNotify = false;
      return pending;
    },
  };
}
