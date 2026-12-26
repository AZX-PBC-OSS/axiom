import {
  useEffect,
  useId,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactElement, ReactNode, Ref } from 'react';
import type {
  AccessSource,
  CancellationPort,
  EvaluationEnv,
  FieldRef,
  IdFactory,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { assertValidOptionPageSize } from './store/option-pages.js';
import type { OptionLoader, OptionPageSize, QueryDefer } from './store/option-pages.js';
import { FormContext } from './form-context.js';
import type { FormSession } from './form-context.js';
import { FormErrorBoundary } from './FormErrorBoundary.js';
import type { FormRenderError } from './FormErrorBoundary.js';
import { OptionPageSizeContext } from './option-page-size-context.js';
import { HostRenderErrorContext } from './render-error-context.js';
import { FormStore } from './form-store.js';
import type { FormHandle, PublishTrace, WriteProposal } from './form-store.js';
import { isPreviewIdentity } from './session-source.js';
import { createRevealCoordinator } from './store/reveal-coordinator.js';
import { WizardCursor } from './store/wizard-cursor.js';
import type { FormStoreConfig, FormStoreOverrides, SessionMountInputs } from './store/inputs.js';
import type { DisplayOptions, MaskedDisplay } from './store/derive.js';
import type { MissingMessageArgumentHandler } from './store/messages.js';
import type { ShowErrorsPolicy } from './store/visibility.js';
import { DEFAULT_POLICY } from './store/visibility.js';
import type { ValueDisplay } from './render/value-text.js';
import { TimeslotClockProjectorContext } from './timeslot-clock.js';
import type { TimeslotClockProjector } from './timeslot-clock.js';

/**
 * The one access source a provider may state.
 *
 * A host resolves access once, either into the runtime's 4-level `overlay` or into the flattened
 * per-reference `access` projection, and both answer the same question. Stating both leaves two
 * answers that cannot be reconciled (either could be the stale one), so this is a union rather
 * than two optional members: a TypeScript host that supplies both is refused by the compiler, and
 * `assertOneAccessSource` refuses the same call from JavaScript. A provider that states neither
 * keeps the fail-closed default in which every field resolves to `read_only`.
 *
 * It is the runtime's `AccessSource`, the same declaration `EvaluationInput` and
 * `SubmissionAuthority` use, so the rule has one spelling across the two packages.
 */
export type FormProviderAccess = AccessSource;

/**
 * Every input a form session takes besides the thing it opens over.
 *
 * A compiled form and a preview take the same session inputs; they differ only in the artifact or
 * the opaque draft handle the session evaluates. Sharing this shape is what lets one provider body
 * and one store serve both, so a hook below either provider sees identical behaviour.
 */
export interface SessionProps {
  /**
   * The values the session starts with. The provider owns them from then on.
   *
   * Read once at mount, like the artifact: a new object on a later render is not adopted, and
   * the session keeps the record it opened with. Mount a new provider (a new key) to start a
   * session from the new record, or re-baseline the open session with `reset(values)`.
   */
  readonly initialValues: Readonly<Record<string, WireValue>>;
  /**
   * The host's source of assigned row ids, `[IDENT-2.1.2]`.
   *
   * Required when the artifact declares an `assigned` array, because Axiom mints no row
   * identity: a constant prefix would make two independent sessions collide when their records
   * are merged, and a process counter would make two renders of one record disagree: an SSR
   * hydration mismatch and a different `reportHash` for the same input. Return an id that has
   * never named a row; the engine refuses a session whose rows share one.
   *
   * `seededIdFactory(seed)` is the deterministic source for a server render: build one over the
   * same seed on the server and in each client render, so a discarded StrictMode mount attempt
   * cannot advance the factory the committed attempt uses. Read once at mount, like
   * `initialValues`.
   */
  readonly idFactory?: IdFactory | undefined;
  /**
   * The identity manifest a resumed record carries, keyed by array `fieldId`.
   *
   * Replaying it keeps the row keys the record was written with, so a draft loaded here
   * addresses the same rows, and seals the same `reportHash`, rather than acquiring fresh
   * ids. Checked against `initialValues`: the engine refuses a manifest that names an id twice
   * or a count the record does not hold. Another session reopening this same record replays the
   * same manifest; an independent record needs distinct ids, or a later merge collides. Read once
   * at mount.
   */
  readonly rowManifest?: Readonly<Record<string, readonly string[]>> | undefined;
  /**
   * The prefix every element id this form emits begins with.
   *
   * A control's `id`, its label's `htmlFor` and its `aria-describedby` come from the binding
   * (`field.a11y.controlId` and friends), and `bindingKey` itself is the same in every provider
   * over one artifact, so the session needs an identity of its own. This defaults to the id
   * `useId()` mints for this mount, which is unique per provider and stable across a server
   * render and hydration. Pass your own when you want readable ids (`"claim-form"`), or when the
   * page has more than one React root (whose `useId()` sequences can otherwise overlap; React's
   * `identifierPrefix` is the other half of that answer). Pass it for a server render that has to
   * match markup produced elsewhere.
   *
   * Read once at mount, like the artifact and `initialValues`: changing it would re-key every
   * control's id under a label that still names the old one. Mount a new provider (a new `key`) to
   * start a session under a different prefix.
   */
  readonly idPrefix?: string | undefined;
  /** Declared context roots keyed without the `context.` prefix. */
  readonly context?: Readonly<Record<string, unknown>> | undefined;
  /** Values the server withheld from this device. */
  readonly redacted?: readonly FieldRef[] | undefined;
  /** Values written in this session, which a `write_only` field may still read. */
  readonly sessionWrites?: readonly FieldRef[] | undefined;
  /** The tier and access-overlay version this session evaluates at. */
  readonly env?: EvaluationEnv | undefined;
  /**
   * When a control reveals the failures it already evaluated, as one policy for the session.
   *
   * `'touched'` (the default) paints a failure only after the user has visited the binding (a
   * blur or a deliberate write), and only once every operand the rule reads has been supplied.
   * A painted failure stays painted until it is corrected or the session resets. `'always'`
   * paints every decided failure immediately. `'submit'` paints nothing until a submission is
   * attempted, then everything.
   *
   * Display only: every rule is evaluated on every pass in every policy, and the engine's
   * `verdict` is unchanged: a submission is still refused while a failure is still hidden.
   */
  readonly showErrors?: ShowErrorsPolicy | undefined;
  /**
   * The text a host shows in place of a `masked` value: one static string for every masked field,
   * a record keyed by `fieldId`, or a callback per `fieldId`. Never derived from the value or its
   * length, which would disclose both.
   */
  readonly maskedDisplay?: MaskedDisplay | undefined;
  /**
   * The text a host shows for a value no control edits: a read-only field, a summary readout.
   *
   * It is the host's locale answer for a boolean, a list, a money amount or any other value whose
   * canonical spelling is not display text. The library ships no English fallback: without this
   * port a boolean and a list render as empty text.
   *
   * Give it a stable identity (a module function or `useCallback`), as with any display input: a
   * new function on every render re-derives each binding.
   */
  readonly valueDisplay?: ValueDisplay | undefined;
  /**
   * Host fallback invoked when a declared message is missing a placeholder argument (for example
   * because a parameter was omitted or withheld). Shared by `useFormatMessage`, `useMessage`,
   * `hostMessageFormatter`, and layout slice messages; a hook-level `onMissingArgument` overrides
   * this handler, and returning `undefined` falls back to the raw message key.
   */
  readonly onMissingArgument?: MissingMessageArgumentHandler | undefined;
  /**
   * The host loaders an `optionSource` names, by `sourceId`. A loader is host code acting for
   * the current principal: the engine keys the request by the source, the declared
   * dependencies, the session context roots, row identity, record date and access version, and the
   * API that answers must return only the options this principal may select.
   *
   * Read when the session opens, like the artifact and the starting record: a page list
   * belongs to the session that started it.
   */
  readonly optionSources?: Readonly<Record<string, OptionLoader>> | undefined;
  /**
   * Default page size for host-loaded option sources: either one positive safe integer for all
   * sources or a `sourceId`-keyed map of positive safe integers. Stored outside `DisplayOptions`
   * so updating it wakes only `useAsyncOptions` consumers; an explicit hook `pageSize` wins.
   */
  readonly optionPageSize?: OptionPageSize | undefined;
  /**
   * Optional display-clock projector for `timeslot` controls, delivered via a narrow context off
   * `DisplayOptions` so toggling the display clock wakes only timeslot consumers.
   */
  readonly projectTimeslot?: TimeslotClockProjector | undefined;
  /**
   * Creates one cancellation port per option page list. The structural default cancels the
   * previous request when the next begins; a host with its own primitive supplies an adapter.
   */
  readonly cancellation?: (() => CancellationPort) | undefined;
  /**
   * The host's timer, for a search that waits for the reader to stop typing, `[MODEL-3.1.8]`.
   *
   * The bindings read no clock: the same code renders on a server, in a browser and on a device,
   * so the wait between the last edit and the loader call belongs to whoever has one. A search
   * attempted without one is refused before the pages move or a loader is called; a host whose
   * controls never search needs none. Read when the session opens, like `optionSources`.
   */
  readonly defer?: QueryDefer | undefined;
  /**
   * Imperative ref exposing the session's stable `FormHandle` directly to a parent component via
   * `useImperativeHandle`.
   */
  readonly handleRef?: Ref<FormHandle> | undefined;
  /**
   * Reports what each publish delivered and what the pass behind it evaluated, alongside the
   * session's stable `FormHandle`. A development tool, host controller, or test reads this instead
   * of a private counter.
   *
   * Committed-state publishes from descendant layout effects and later work (passive effects,
   * event handlers, and imperative writes) reach the callback the current render states.
   * Publishes owed by the commit or raised from a descendant layout effect arrive before any
   * passive `useEffect` runs. Publishes raised earlier in the mutation phase (such as a
   * descendant's layout-effect cleanup, ref detach, or insertion effect during a re-render)
   * still observe the previously installed callback. A publish a descendant raises in its
   * layout effect already derives every channel from the committed state, so it carries this
   * render's change too and the two are delivered as one; a render that commits nothing publishes
   * nothing.
   *
   * During `handleSubmit`, the opening publish runs while `isSubmitting` is `true` (so calling
   * `handle.reset()` there invalidates the attempt before export or handlers run, settling its
   * promise cleanly), whereas the settling publish runs after the attempt finishes and releases
   * its slot (`isSubmitting` becomes `false`), so calling `handle.handleSubmit(...)` from that
   * settling publish starts a fresh attempt rather than joining the completed one.
   */
  readonly onPublish?: ((trace: PublishTrace, handle: FormHandle) => void) | undefined;
  /**
   * Confirms a user write that would add a blocker offering alternatives, `[ENGINE-8.2.1]`.
   *
   * Supplying it turns every user write into a preview: a write whose change set adds a blocker
   * that carries `suggestions` is staged and reported here instead of committed, and the host
   * answers the proposal with `applyProposal` or `discardProposal` from the form handle. A write
   * that adds no such blocker commits immediately, as every write does when this prop is absent.
   *
   * One proposal is pending at a time: a newer qualifying write is reported over the one it
   * supersedes, and the older proposal is then refused with `PROPOSAL_SUPERSEDED`. `useFormState()`
   * states a value-free projection of the pending confirmation, `{ sequence, binding }`, so any
   * component can paint "awaiting confirmation", disable submit and offer a cancel without keeping
   * a second copy; the full proposal to answer is the one this callback delivered. Applying,
   * declining, resetting, unmounting or a newer committing write clears it. The current callback
   * is installed on every commit, so replacing or removing this prop changes the policy the next
   * write meets.
   */
  readonly onWriteProposed?: ((proposal: WriteProposal) => void) | undefined;
  /**
   * The starting step id for a wizard layout.
   *
   * Seeds the session's shared wizard cursor at construction (render 0 on both server and client),
   * so `<RenderedForm>` and every sibling `useWizard()` caller agree on the initial step in SSR
   * HTML without waiting for a post-hydration layout effect. A step the session's layout does not
   * declare is ignored. Read once at mount, like `initialValues`.
   */
  readonly initialStepId?: string | undefined;
  /**
   * The host's fallback for a descendant that threw while painting.
   *
   * The boundary is inside this provider, so the session keeps the record and the values already
   * typed; only the painted subtree is replaced. This is a safety net: the library's own message
   * and value paths refuse to throw for data the record can legally hold.
   *
   * A host that supplies none gets the default: on a browser or a server render, a `role="alert"`
   * diagnostic; on React Native, nothing at all, because the HTML the diagnostic is made of is a
   * second fatal error there. React Native hosts that want a visible fallback pass the themed,
   * localized `renderNativeFormError` from `@azx-pbc/axiom-native` (or a callback of their own).
   */
  readonly renderError?: FormRenderError | undefined;
  readonly children?: ReactNode;
}

/** The session props plus the mount the provider resolved from its own props. */
export type SessionProviderProps = SessionProps &
  AccessSource & { readonly config: FormStoreConfig };

/**
 * Opens one form session over the mount its config names and publishes it to the hooks below.
 *
 * The session is created once per mount: values written by a control belong to it, so a host
 * that needs a different starting record mounts a new provider; a new `key` is the React way to
 * say so. Every other input is a live prop; changing access, redaction, session writes, context,
 * environment or the display rules re-derives the session and keeps the values entered so far.
 *
 * The render derives a candidate and provides it; the commit phase adopts it. A render React
 * discards (a suspended transition, a superseded update) therefore mutates nothing, and a
 * write issued from props captured before that commit is judged by the committed session.
 */
export function SessionProvider(props: SessionProviderProps): ReactElement {
  assertValidOptionPageSize(props.optionPageSize);
  // One element-id prefix per mount: the host's when it names one, otherwise the id React mints
  // for this component instance. `useId()` is the measured hydration-safe source (the server HTML
  // and the hydrated client agree byte for byte), and it is unique per provider, which is what
  // keeps two forms over one artifact from emitting the same `id`/`htmlFor`/`aria-describedby`.
  const generatedId = useId();
  const [idPrefix] = useState(() => props.idPrefix ?? generatedId);
  // The initialiser runs once, so the store keeps the session's values across re-renders of the
  // provider while the controls below it subscribe to that one store.
  const [store] = useState(() => new FormStore(props.config, idPrefix));
  // Session-scoped reveal coordinator owned beside the wizard cursor so `Wizard` stays host- and
  // DOM-free; step mismatches inside `WizardCursor.update(...)` clear stale reveals automatically.
  const [revealControl] = useState(() => createRevealCoordinator());
  // One cursor per session, not per `useWizard` call: a header and a footer that both ask the
  // provider for the wizard are two readers of one step, one history and one answer. Seeding at
  // construction guarantees SSR HTML and client render 0 agree across all sibling `useWizard` calls;
  // an undeclared or stale `initialStepId` is ignored so callers never split-brain or get stuck.
  const [wizard] = useState(
    () =>
      new WizardCursor(
        store.declaresStep(props.initialStepId) ? props.initialStepId : undefined,
        (nextStepId) => {
          revealControl.clearIfStepMismatch(nextStepId);
        },
      ),
  );
  useImperativeHandle(props.handleRef, () => store.handle(), [store]);
  if (!sameMount(store, props.config)) {
    // A different artifact, or a preview draft whose document or datasets moved, has different
    // fields and rules, so the values entered against the old one are not a record of the new
    // one. Failing here names the fix instead of silently evaluating the host's new props against
    // what the session holds.
    throw new Error(mountMismatchMessage(store, props.config));
  }
  const display: DisplayOptions = useMemo(
    () => ({
      reveal: props.showErrors ?? DEFAULT_POLICY,
      maskedDisplay: props.maskedDisplay,
      valueDisplay: props.valueDisplay,
      onMissingArgument: props.onMissingArgument,
      idPrefix,
    }),
    [props.showErrors, props.maskedDisplay, props.valueDisplay, props.onMissingArgument, idPrefix],
  );
  // Derived during this render, before the controls below read their snapshots: a control that
  // renders with the previous access is a form that only looks locked. No committed state is
  // assigned, so a render React abandons leaves the committed session untouched.
  const candidate = store.preview(
    {
      ...(props.context === undefined ? {} : { context: props.context }),
      ...(props.overlay === undefined ? {} : { overlay: props.overlay }),
      ...(props.access === undefined ? {} : { access: props.access }),
      ...(props.redacted === undefined ? {} : { redacted: props.redacted }),
      ...(props.sessionWrites === undefined ? {} : { sessionWrites: props.sessionWrites }),
      ...(props.env === undefined ? {} : { env: props.env }),
    },
    display,
    props.config,
  );
  // Insertion effects run before child layout effects. Adopting the candidate and installing the
  // observer and interceptor here is what makes a child that writes from its own layout effect
  // answer to this commit's access and confirmation policy, and report that write to this
  // commit's `onPublish`, rather than the previous commit's. Neither registration notifies a
  // subscriber, so this phase stays free of the updates it must not schedule.
  useInsertionEffect(() => {
    store.commit(candidate);
    store.interceptWrites(props.onWriteProposed);
    store.observePublishes(props.onPublish);
    return () => {
      store.interceptWrites(undefined);
      store.observePublishes(undefined);
    };
  });
  // Layout effects run children first, so every descendant has written by now. Delivering the
  // publish this render owes here, before paint and before any passive effect, is what tells a
  // control that bailed out of this render to re-read its snapshot in time to replace a value the
  // host just revoked. A descendant's layout write published already, and that publish delivered
  // this commit's change too, so there is nothing left to deliver; a render that committed
  // nothing owes nothing, so an unrelated re-render does not re-derive every control's props.
  useLayoutEffect(() => {
    store.flushPendingPublish();
  });
  // The session's mount state, so a submission that settles after unmount publishes nothing.
  useEffect(() => {
    store.mount();
    return (): void => {
      store.unmount();
      revealControl.reset();
    };
  }, [store, revealControl]);
  // The session identity is observed: a new object would re-render every context consumer even
  // when neither the store nor the candidate changed.
  const session: FormSession = useMemo(
    () => ({ store, candidate, wizard, reveal: revealControl.coordinator }),
    [store, candidate, wizard, revealControl],
  );
  return (
    <FormContext value={session}>
      <OptionPageSizeContext value={props.optionPageSize}>
        <TimeslotClockProjectorContext value={props.projectTimeslot}>
          {/* Stated above the boundary so a renderer below can tell whether the fallback it paints
              is its own to choose, without the answer reaching `FormSession`'s observed identity. */}
          <HostRenderErrorContext value={props.renderError !== undefined}>
            <FormErrorBoundary
              {...(props.renderError === undefined ? {} : { renderError: props.renderError })}
            >
              {props.children}
            </FormErrorBoundary>
          </HostRenderErrorContext>
        </TimeslotClockProjectorContext>
      </OptionPageSizeContext>
    </FormContext>
  );
}

/**
 * Whether a mounted session was opened over the mount this render names.
 *
 * A compiled provider is compared by artifact identity, because a recompiled artifact has
 * different declarations and a different behaviour commitment even when its id is unchanged; a
 * preview provider is compared by the two identities a live session is a session of: the draft it
 * was compiled from, and the datasets it compiled. Either moving changes the rules and options the
 * entered values were evaluated against.
 */
function sameMount(store: FormStore, mount: FormStoreConfig): boolean {
  if ('preview' in mount) {
    return (
      isPreviewIdentity(store.source.sourceHash) &&
      isPreviewIdentity(store.source.datasetHash) &&
      isPreviewIdentity(mount.preview.sourceHash) &&
      isPreviewIdentity(mount.preview.datasetHash) &&
      store.source.sourceHash === mount.preview.sourceHash &&
      store.source.datasetHash === mount.preview.datasetHash
    );
  }
  return store.source.compiledArtifact === mount.compiled;
}

/** Why the mount this render names is not the one the session holds, naming the fix. */
function mountMismatchMessage(store: FormStore, mount: FormStoreConfig): string {
  if (!('preview' in mount)) {
    return '@azx-pbc/axiom-react: FormProvider received a different compiled artifact; mount a new provider (a new key) so the session starts from the new artifact';
  }
  if (!isPreviewIdentity(mount.preview.sourceHash)) {
    return '@azx-pbc/axiom-react: PreviewFormProvider requires a non-empty string sourceHash on the preview source';
  }
  if (!isPreviewIdentity(mount.preview.datasetHash)) {
    return '@azx-pbc/axiom-react: PreviewFormProvider requires a non-empty string datasetHash on the preview source';
  }
  return store.source.sourceHash === mount.preview.sourceHash
    ? '@azx-pbc/axiom-react: PreviewFormProvider received a draft compiled against different datasets; mount a new provider (a new key) so the session starts from the new datasets'
    : '@azx-pbc/axiom-react: PreviewFormProvider received a different preview draft; mount a new provider (a new key) so the session starts from the new draft';
}

/**
 * The props' session inputs as the store's opening config, without the mount.
 *
 * The runtime spells an absent access source `?: undefined` rather than `?: never`, which is the
 * same absence to every reader and what a JavaScript caller writes when it spreads an optional
 * prop. Under `exactOptionalPropertyTypes` that spelling is not assignable to the store's optional
 * `access?: readonly AccessEntry[]`, though: an explicitly-undefined member is not an absent one.
 * The provider is the boundary that owns the union, so it states the arm the host supplied and
 * omits the other rather than handing the store a member it cannot hold.
 */
export function sessionInputsOf(
  props: SessionProps & AccessSource,
): SessionMountInputs & FormStoreOverrides {
  const base: SessionMountInputs & FormStoreOverrides = {
    initialValues: props.initialValues,
    ...(props.idFactory === undefined ? {} : { idFactory: props.idFactory }),
    ...(props.rowManifest === undefined ? {} : { rowManifest: props.rowManifest }),
    ...(props.context === undefined ? {} : { context: props.context }),
    ...(props.redacted === undefined ? {} : { redacted: props.redacted }),
    ...(props.sessionWrites === undefined ? {} : { sessionWrites: props.sessionWrites }),
    ...(props.env === undefined ? {} : { env: props.env }),
    ...(props.optionSources === undefined ? {} : { optionSources: props.optionSources }),
    ...(props.cancellation === undefined ? {} : { cancellation: props.cancellation }),
    ...(props.defer === undefined ? {} : { defer: props.defer }),
  };
  if (props.overlay !== undefined) return { ...base, overlay: props.overlay };
  if (props.access !== undefined) return { ...base, access: props.access };
  return base;
}
