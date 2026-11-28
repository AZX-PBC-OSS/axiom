import { renderValueText, useForm, useFormState, useFormatMessage } from '@azx-pbc/axiom-react';
import type { FormSummary, Proposal, ValueDisplay, WriteProposal } from '@azx-pbc/axiom-react';
import { assertNever, canonicalizeRestricted, toEngineOperations } from '@azx-pbc/axiom-runtime';
import type {
  CandidateDelta,
  CompiledField,
  CompiledSchema,
  EngineOperation,
  EvaluatedSuggestion,
  FormBlocker,
  FormUndeterminedCheck,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

/**
 * The confirmation journey a configurator host mounts: one staged write, the dialog that states
 * what applying it would move, and the alternatives that clear what it adds.
 *
 * The engine owns the decisions; this module owns only the question. `useConfirmationStage`
 * holds the staged write above the provider, and `Configurator` mounts below it to paint the
 * verdict with every blocker and the alternatives that clear it, beside the dialog that confirms
 * one change set before it is committed. Accepting commits the exact state the
 * host was shown (`applyProposal`), declining commits nothing and repaints (`discardProposal`),
 * and choosing an alternative derives its own change set first so its effect is read before it
 * is applied.
 *
 * The wording a document owns — an unavailable option's reason, a failing rule's sentence, an
 * alternative's label, a field's name — comes from the artifact through the form's own message
 * formatter. The host's own words are `ConfiguratorCopy`.
 */
type BlockerKind = FormBlocker['kind'];

/** What a host's alternative press hands the journey. */
type ChooseHandler = (suggestion: EvaluatedSuggestion, from: WriteProposal | undefined) => void;

/** The host's own words for the confirmation surface. */
interface ConfiguratorCopy {
  /** The dialog's heading. */
  readonly confirmTitle: string;
  /** The label above the reason the change set needs confirming. */
  readonly reason: string;
  /** The label above the alternatives that clear the failure. */
  readonly alternatives: string;
  /** The label above what applying the change set would move. */
  readonly effect: string;
  /** Stated when the change set moves no value and clears nothing. */
  readonly noChange: string;
  /** Accept the staged write as it stands. */
  readonly keep: string;
  /** Close the confirmation, committing nothing. */
  readonly cancel: string;
  /** Apply the alternative the dialog is showing. */
  readonly apply: string;
  /** Return to the change set that raised the confirmation. */
  readonly back: string;
  /** The label above the answers the change set writes. */
  readonly writes: string;
  /** A value the change set clears rather than sets. */
  readonly clearedValue: string;
  /** A row the change set adds. */
  readonly rowAdded: string;
  /** A row the change set removes. */
  readonly rowRemoved: string;
  /** A row the change set moves. */
  readonly rowMoved: string;
  /** The prefix of a computed value the change set moves. */
  readonly recompute: string;
  /** The prefix of a blocker the change set adds. */
  readonly adds: string;
  /** The prefix of a blocker the change set clears. */
  readonly clears: string;
  /** A check the server decides, so this device states an open question. */
  readonly pendingServer: string;
  /** A check this device could not decide from the record it holds. */
  readonly pendingDevice: string;
  /** A side of a computation the access answer withholds. */
  readonly withheld: string;
  /** An alternative the host may show but must not apply. */
  readonly readOnlyAlternative: string;
  /** The label above the readiness summary. */
  readonly verdict: string;
  readonly ready: string;
  readonly blocked: string;
  readonly undetermined: string;
  /** The label above the reasons a submission is refused. */
  readonly whyBlocked: string;
  /** Stated when nothing blocks a submission. */
  readonly nothingBlocks: string;
  /** A change set the session refused, named by its code. */
  readonly refused: (code: string) => string;
  /** The host's word for each blocker arm, used where the artifact states no sentence. */
  readonly blocker: Readonly<Record<BlockerKind, string>>;
}

/**
 * The copy for the catalogues this repository ships.
 *
 * The three configurator documents declare `en` alone, so one catalogue answers them; a host
 * serving a translated document adds its own entry rather than editing this table, exactly as
 * the renderer's own `formCopy` is extended for the sentences an artifact cannot carry.
 */
const CONFIGURATOR_COPY: Readonly<Record<string, ConfiguratorCopy>> = {
  en: {
    confirmTitle: 'Confirm this change',
    reason: 'Why this needs confirming',
    alternatives: 'Suggested alternatives',
    effect: 'What committing this would change',
    noChange: 'Nothing in the record changes.',
    keep: 'Keep this answer',
    cancel: 'Cancel',
    apply: 'Apply this change',
    back: 'Back',
    writes: 'Writes',
    clearedValue: 'no answer',
    rowAdded: 'one row added',
    rowRemoved: 'one row removed',
    rowMoved: 'one row moved',
    recompute: 'Recomputes',
    adds: 'Adds',
    clears: 'Clears',
    pendingServer: 'the server decides this check',
    pendingDevice: 'this device cannot decide this check yet',
    withheld: 'a value you may not read',
    readOnlyAlternative: 'This alternative would write a value you may read but not change.',
    verdict: 'Readiness',
    ready: 'Ready to submit',
    blocked: 'Cannot be submitted',
    undetermined: 'Waiting on a check this device cannot decide',
    whyBlocked: 'Why this cannot be submitted yet',
    nothingBlocks: 'Nothing blocks a submission.',
    refused: () =>
      'The session refused this change, so nothing was saved. Reload the record, then try again.',
    blocker: {
      rule: 'A check fails',
      required: 'A required answer is missing',
      gate: 'A check stops this form',
      cardinality: 'The row count is outside the allowed range',
      scale: 'A reading is outside its scale',
      media: 'A file does not meet its constraint',
      rowCount: 'A table needs a different number of rows',
      invalidOption: 'A chosen value is not offered',
      unavailableOption: 'A chosen option is unavailable',
      screen: 'A screen blocks the submission',
    },
  },
};

/** The copy for one locale, falling back to English for a catalogue that states none. */
function configuratorCopy(locale: string | undefined): ConfiguratorCopy {
  const entry = locale === undefined ? undefined : CONFIGURATOR_COPY[locale];
  const fallback = CONFIGURATOR_COPY['en'];
  if (fallback === undefined) throw new Error('the configurator carries no English copy');
  return entry ?? fallback;
}

/** The two blocker arms an artifact may author alternatives on, `RULES-6.1.3` and `RULES-7.1.4`. */
type SuggestingBlocker = Extract<FormBlocker, { readonly kind: 'rule' | 'unavailableOption' }>;

/** Whether a blocker offers alternatives a reader may apply. */
function offersAlternatives(blocker: FormBlocker): blocker is SuggestingBlocker {
  return (
    (blocker.kind === 'rule' || blocker.kind === 'unavailableOption') &&
    (blocker.suggestions?.length ?? 0) > 0
  );
}

/**
 * Whether a document authorises an alternative, or a condition on one of its options.
 *
 * The confirmation journey is for the documents that declare one: a form that offers no repair
 * and refuses no option keeps the surfaces it already had, because a second readiness panel over
 * a document with nothing to confirm would state the same verdict twice. This reads the
 * declarations, so a document that gains an alternative gains the panel without an edit here.
 */
export function declaresAlternatives(artifact: CompiledSchema): boolean {
  if ((artifact.rules ?? []).some((rule) => rule.suggests !== undefined)) return true;
  const offers = (field: CompiledField): boolean =>
    (field.options ?? []).some(
      (option) => option.suggests !== undefined || option.availableWhen !== undefined,
    );
  let found = false;
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      if (offers(field)) {
        found = true;
        return;
      }
      if (field.fields !== undefined) visit(field.fields);
      if (found) return;
    }
  };
  visit(artifact.fields);
  return found;
}

/** The derived alternative as the latest staged write, preserving the delta's lazy read. */
function asStagedAlternative(target: Proposal, from: WriteProposal): WriteProposal {
  return {
    outcome: target.outcome,
    operations: target.operations,
    candidate: target.candidate,
    addedBlockers: target.addedBlockers,
    get delta() {
      return target.delta;
    },
    binding: from.binding,
    sequence: from.sequence,
  };
}

/** The change set waiting for an answer. */
type Stage =
  | { readonly kind: 'staged'; readonly proposal: WriteProposal }
  | {
      readonly kind: 'choice';
      readonly proposal: Proposal;
      /** The staged write whose alternatives offered this one, when there was one. */
      readonly from: WriteProposal | undefined;
    };

/** The staged write a host answers, held above the provider that stages it. */
export interface ConfirmationStage {
  /** The write waiting for an answer, or `undefined` while nothing waits. */
  readonly proposal: WriteProposal | undefined;
  /** The interceptor `FormProvider` takes. */
  readonly onWriteProposed: (proposal: WriteProposal) => void;
}

/**
 * Holds the staged write a host confirms.
 *
 * It is a hook with no session access on purpose: `FormProvider` takes the interceptor as a
 * prop, so the host states it above the provider and mounts `Configurator` below it. The state
 * lives here, so a host re-renders when a write is staged and never on an ordinary keystroke.
 */
export function useConfirmationStage(): ConfirmationStage {
  const [proposal, setProposal] = useState<WriteProposal | undefined>(undefined);
  const onWriteProposed = useCallback((next: WriteProposal) => {
    setProposal(next);
  }, []);
  return { proposal, onWriteProposed };
}

/** The options one host states when it mounts the journey. */
export interface ConfiguratorProps {
  /** The staged write, from `useConfirmationStage`. */
  readonly stage: ConfirmationStage;
  /** The artifact's field declarations, for the labels a change set names. */
  readonly fields: readonly CompiledField[];
  /** The locale the host renders; the artifact resolves it, and one outside its catalogue falls back. */
  readonly locale?: string;
  /** The host's formatter for a value no control edits. */
  readonly display?: ValueDisplay;
  /** Observes a successful commit, for host persistence that DOM input events cannot reach. */
  readonly onApplied?: () => void;
}

/**
 * The confirmation journey, mounted inside the form session it confirms.
 *
 * It paints the readiness summary beside the form and the modal over it while a change set
 * waits. Accepting commits the exact state the host was shown (`applyProposal`), declining
 * commits nothing and repaints (`discardProposal`), and choosing an alternative derives its own
 * change set first so its effect is read before it is applied.
 *
 * The wording a document owns — an unavailable option's reason, a failing rule's sentence, an
 * alternative's label, a field's name — comes from the artifact through the form's own message
 * formatter. The host's own words are `ConfiguratorCopy`.
 */
export function Configurator({
  stage,
  fields,
  locale,
  display,
  onApplied,
}: ConfiguratorProps): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const copy = configuratorCopy(locale);
  const [choice, setChoice] = useState<
    { readonly proposal: Proposal; readonly from: WriteProposal | undefined } | undefined
  >(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  /**
   * Derives one alternative and shows its own change set.
   *
   * The alternative repairs the change set that raised the confirmation, so it is applied over
   * it: a reader who selects an unavailable option and then accepts the alternative that fixes
   * the selection keeps the selection. The bindings the alternative writes are dropped from the
   * staged change set, because an alternative that names one of them has decided it — choosing
   * the 19 inch wheels replaces the 21 inch ones rather than writing both.
   *
   * `propose` commits nothing and moves no basis, so the effect the host is about to confirm is
   * the effect of the writes it will apply: the recomputed values and the cleared blockers are
   * the candidate's, not a second derivation.
   */
  const choose = useCallback<ChooseHandler>(
    (suggestion, from) => {
      const alternative = toEngineOperations(suggestion.operations, 'user');
      const decided = new Set(alternative.map(operationTarget));
      const kept = (from?.operations ?? []).filter(
        (operation) => !decided.has(operationTarget(operation)),
      );
      const proposed = form.propose([...kept, ...alternative]);
      switch (proposed.outcome) {
        case 'refused':
          setNotice(copy.refused(proposed.code));
          return;
        case 'proposed':
          setNotice(undefined);
          setChoice({ proposal: proposed, from });
          return;
        default:
          return assertNever(proposed);
      }
    },
    [copy, form],
  );

  /**
   * Commits one change set, ending the confirmation either way.
   *
   * A staged write is committed through `applyProposal` as the host was shown it. An alternative
   * carries the staged write's sequence and binding, so the same apply retires the pending write
   * it replaces and commits the combined candidate. There is no separate decline to repaint or
   * publish: acceptance is one evaluation, one report and one publish.
   */
  const apply = useCallback(
    (target: Proposal) => {
      const from = choice?.from;
      const outcome = form.applyProposal(
        from === undefined ? target : asStagedAlternative(target, from),
      );
      if (outcome.outcome === 'committed') onApplied?.();
      setChoice(undefined);
      setNotice(outcome.outcome === 'refused' ? copy.refused(outcome.code) : undefined);
    },
    [choice, copy, form, onApplied],
  );

  /** Declines the change set: nothing is written, and every control repaints its committed value. */
  const decline = useCallback(() => {
    if (choice !== undefined) {
      if (choice.from !== undefined) form.discardProposal(choice.from);
    } else if (stage.proposal !== undefined) form.discardProposal(stage.proposal);
    setChoice(undefined);
    setNotice(undefined);
  }, [choice, form, stage]);

  /**
   * The staged write is only confirmable while the session still holds it.
   *
   * A newer write, a reset or a provider remount retires it, and the summary is the session's
   * own statement of that fact. Reading it here is what keeps a stale dialog off the screen.
   */
  const held = stage.proposal;
  const staged =
    choice === undefined &&
    held !== undefined &&
    summary.pendingProposal?.sequence === held.sequence
      ? held
      : undefined;
  const waiting: Stage | undefined =
    choice === undefined
      ? staged === undefined
        ? undefined
        : { kind: 'staged', proposal: staged }
      : { kind: 'choice', proposal: choice.proposal, from: choice.from };
  return (
    <>
      <ConfiguratorStatus
        fields={fields}
        copy={copy}
        locale={locale}
        from={staged}
        onChoose={choose}
        // The dialog states the refusal while it is open; once it closes, the summary is the only
        // surface left, and a refused commit must not look like a commit.
        notice={waiting === undefined ? notice : undefined}
      />
      {waiting === undefined ? null : (
        <ProposalDialog
          stage={waiting}
          copy={copy}
          fields={fields}
          locale={locale}
          display={display}
          notice={notice}
          onApply={() => {
            apply(waiting.proposal);
          }}
          onDecline={decline}
          onBack={() => {
            setNotice(undefined);
            setChoice(undefined);
          }}
          onChoose={choose}
        />
      )}
    </>
  );
}

/**
 * One operation's identity when an alternative replaces it.
 *
 * Scalar writes and row removals name their exact binding. Row creation also names its payload,
 * so composing an alternative never discards an unrelated row write; an exact duplicate is one
 * write. Canonical values keep numeric and textual row keys distinct.
 */
function operationTarget(operation: EngineOperation): string {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return `binding\u0000${operation.ref.fieldId}\u0000${canonicalizeRestricted(operation.ref.rowKey ?? null)}`;
    case 'append':
      return `append\u0000${operation.fieldId}\u0000${canonicalizeRestricted(operation.value)}`;
    case 'insert':
      return `insert\u0000${operation.fieldId}\u0000${String(operation.index)}\u0000${canonicalizeRestricted(operation.value)}`;
    case 'removeRow':
      return `removeRow\u0000${operation.fieldId}\u0000${canonicalizeRestricted(operation.rowKey)}`;
    case 'move':
      return `move\u0000${operation.fieldId}\u0000${canonicalizeRestricted(operation.rowKey)}\u0000${String(operation.toIndex)}`;
    case 'context':
      return `context\u0000${operation.root}`;
    case 'env':
    case 'access':
      return operation.kind;
    default:
      return assertNever(operation);
  }
}

/** The label key of every declared field that states one, a record's members included. */
function labelsOf(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  const visit = (entries: readonly CompiledField[]): void => {
    for (const field of entries) {
      // A field with no label key is unnamed in the document; its id is the only name it has.
      if (field.labelKey !== undefined) labels.set(field.fieldId, field.labelKey);
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fields);
  return labels;
}

/**
 * The sentence a blocker reads as.
 *
 * A blocker that carries a message key states the document's own words. A blocker that carries
 * none has no artifact sentence by design — a missing required value, an entry count, a screen
 * with no message — so the host names the kind of failure instead of inventing a sentence for a
 * document that declared none.
 */
function blockerSentence(
  blocker: FormBlocker,
  copy: ConfiguratorCopy,
  translate: (key: string, params?: Readonly<Record<string, WireValue>>) => string,
): string {
  switch (blocker.kind) {
    case 'rule':
    case 'required':
    case 'gate':
      return blocker.messageKey === undefined
        ? copy.blocker[blocker.kind]
        : translate(blocker.messageKey, blocker.params);
    case 'unavailableOption':
      return blocker.messageKey === undefined
        ? copy.blocker.unavailableOption
        : translate(blocker.messageKey, blocker.params);
    case 'screen':
      return blocker.messageKey === undefined ? copy.blocker.screen : translate(blocker.messageKey);
    case 'scale':
    case 'cardinality':
    case 'rowCount':
    case 'media':
    case 'invalidOption':
      return copy.blocker[blocker.kind];
    default:
      return assertNever(blocker);
  }
}

/** The one word a verdict reads as. */
function verdictWord(summary: FormSummary, copy: ConfiguratorCopy): string {
  switch (summary.verdict) {
    case 'SUBMIT':
      return copy.ready;
    case 'BLOCKED':
      return copy.blocked;
    case 'UNDETERMINED':
      return copy.undetermined;
    default:
      return assertNever(summary.verdict);
  }
}

/** The label key of every declared option, keyed by the field and the code it holds. */
function optionLabelsOf(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  const visit = (entries: readonly CompiledField[]): void => {
    for (const field of entries) {
      for (const option of field.options ?? []) {
        labels.set(`${field.fieldId}\u0000${String(option.code)}`, option.labelKey);
      }
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fields);
  return labels;
}

/**
 * The sentence one undecided check reads as.
 *
 * A rule or a screen states the message the artifact declared. A held option states the option's
 * own label, because "an option is unavailable" would leave a reader unable to tell which one is
 * the open question.
 */
function checkSentence(
  check: FormUndeterminedCheck,
  copy: ConfiguratorCopy,
  translate: (key: string) => string,
  optionLabel: (fieldId: string, code: string | number) => string,
): string {
  switch (check.kind) {
    case 'rule':
    case 'required':
    case 'screen':
      return check.messageKey === undefined
        ? copy.blocker[check.kind === 'screen' ? 'screen' : check.kind]
        : translate(check.messageKey);
    case 'gate':
      return copy.blocker.gate;
    case 'unavailableOption':
      return optionLabel(check.fieldId, check.code);
    default:
      return assertNever(check);
  }
}

/**
 * The readiness summary: one verdict, every blocker, and the alternatives that clear them.
 *
 * It is what a phone user and a browser user both need before pressing Submit, and the place an
 * alternative is reachable from: a failing check that offers a repair shows it here whether or
 * not the write that caused it was staged.
 */
function ConfiguratorStatus({
  fields,
  copy,
  locale,
  from,
  onChoose,
  notice,
}: {
  readonly fields: readonly CompiledField[];
  readonly copy: ConfiguratorCopy;
  readonly locale: string | undefined;
  /** The staged write a summary alternative repairs, when one waits. */
  readonly from: WriteProposal | undefined;
  readonly onChoose: ChooseHandler;
  /** A change set the session refused, when no confirmation is open to state it. */
  readonly notice: string | undefined;
}): ReactElement {
  const summary = useFormState();
  const translate = useFormatMessage(locale);
  const optionLabels = useMemo(() => optionLabelsOf(fields), [fields]);
  const titleId = `${useId()}-readiness`;
  const openChecks = summary.hasDeferredChecks
    ? copy.pendingServer
    : summary.undeterminedChecks.length === 0
      ? undefined
      : copy.pendingDevice;
  return (
    <section className="ax-configurator" aria-labelledby={titleId} data-configurator="">
      <h3 className="ax-configurator__title" id={titleId}>
        {copy.verdict}
      </h3>
      <p className="ax-configurator__verdict" data-configurator-verdict={summary.verdict}>
        {verdictWord(summary, copy)}
      </p>
      {notice === undefined ? null : (
        <p className="ax-configurator__notice" role="alert" data-configurator-notice="">
          {notice}
        </p>
      )}
      {summary.blockers.length === 0 ? (
        <p data-configurator-clear="">{copy.nothingBlocks}</p>
      ) : (
        <>
          <h4 className="ax-configurator__section">{copy.whyBlocked}</h4>
          <ul className="ax-configurator__blockers" data-configurator-blockers="">
            {summary.blockers.map((blocker, index) => (
              <li key={`${blocker.kind}:${String(index)}`} data-configurator-blocker={blocker.kind}>
                <p>{blockerSentence(blocker, copy, translate)}</p>
                <Alternatives
                  suggestions={offersAlternatives(blocker) ? blocker.suggestions : undefined}
                  copy={copy}
                  translate={translate}
                  // A summary press repairs the change set that is waiting, when one is: the
                  // alternative is applied over it, so the reader cannot end up with two
                  // competing proposals and a refusal they did not ask for.
                  from={from}
                  onChoose={onChoose}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {openChecks === undefined ? null : (
        <div className="ax-configurator__pending" data-configurator-pending="">
          <p>{openChecks}</p>
          <ul>
            {summary.undeterminedChecks.map((check, index) => (
              <li key={`${check.kind}:${String(index)}`} data-check-kind={check.kind}>
                {checkSentence(check, copy, translate, (fieldId, code) => {
                  const key = optionLabels.get(`${fieldId}\u0000${String(code)}`);
                  return key === undefined ? `${fieldId} ${String(code)}` : translate(key);
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The alternatives one blocker offers, each pressing into the confirmation. */
function Alternatives({
  suggestions,
  copy,
  translate,
  from,
  onChoose,
}: {
  readonly suggestions: readonly EvaluatedSuggestion[] | undefined;
  readonly copy: ConfiguratorCopy;
  readonly translate: (key: string) => string;
  readonly from: WriteProposal | undefined;
  readonly onChoose: ChooseHandler;
}): ReactElement | null {
  if (suggestions === undefined || suggestions.length === 0) return null;
  return (
    <ul className="ax-configurator__alternatives" data-configurator-alternatives="">
      {suggestions.map((suggestion, index) => (
        <li key={`${suggestion.labelKey}:${String(index)}`}>
          <button
            type="button"
            className="ax-button ax-button--secondary"
            data-configurator-alternative={suggestion.labelKey}
            {...(suggestion.disabledReason === undefined
              ? {}
              : { disabled: true, title: copy.readOnlyAlternative })}
            onClick={() => {
              onChoose(suggestion, from);
            }}
          >
            {translate(suggestion.labelKey)}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * One change set, stated before it is committed.
 *
 * A native `<dialog>` is the modal: it owns the top layer, Escape, the focus trap and the focus
 * return, so the host states the sentence and the actions and the browser decides the rest. The
 * heading is the accessible name; nothing sets `aria-label` beside it.
 */
function ProposalDialog({
  stage,
  copy,
  fields,
  locale,
  display,
  notice,
  onApply,
  onDecline,
  onBack,
  onChoose,
}: {
  readonly stage: Stage;
  readonly copy: ConfiguratorCopy;
  readonly fields: readonly CompiledField[];
  readonly locale: string | undefined;
  readonly display: ValueDisplay | undefined;
  readonly notice: string | undefined;
  readonly onApply: () => void;
  readonly onDecline: () => void;
  readonly onBack: () => void;
  readonly onChoose: ChooseHandler;
}): ReactElement {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const titleId = `${useId()}-confirm`;
  const translate = useFormatMessage(locale);
  const labels = useMemo(() => labelsOf(fields), [fields]);
  const label = useCallback(
    (fieldId: string) => {
      const key = labels.get(fieldId);
      return key === undefined ? fieldId : translate(key);
    },
    [labels, translate],
  );
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    // The heading names the dialog, so a screen reader announces it before the actions. A change
    // between the staged write and an alternative replaces the focused controls, so focus returns
    // here rather than falling out of the still-open dialog.
    const kind = stage.kind;
    switch (kind) {
      case 'staged':
      case 'choice':
        titleRef.current?.focus();
        return;
      default:
        return assertNever(kind);
    }
  }, [stage.kind]);
  /** Close through the platform before unmounting, so the browser restores the trigger's focus. */
  const finish = (action: () => void): void => {
    const dialog = dialogRef.current;
    if (dialog?.open === true) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    action();
  };
  const trigger = stage.kind === 'staged' ? stage.proposal : stage.from;
  const reason = trigger?.addedBlockers.find(offersAlternatives);
  return (
    <dialog
      ref={dialogRef}
      className="ax-configurator__dialog"
      aria-labelledby={titleId}
      data-configurator-dialog={stage.kind}
      onCancel={(event) => {
        event.preventDefault();
        finish(onDecline);
      }}
    >
      <h2
        className="ax-configurator__title"
        id={titleId}
        ref={titleRef}
        tabIndex={-1}
        data-configurator-title=""
      >
        {copy.confirmTitle}
      </h2>
      {reason === undefined ? null : (
        <section className="ax-configurator__reason" data-configurator-reason="">
          <h3 className="ax-configurator__section">{copy.reason}</h3>
          <p>{blockerSentence(reason, copy, translate)}</p>
          <h3 className="ax-configurator__section">{copy.alternatives}</h3>
          <Alternatives
            suggestions={reason.suggestions}
            copy={copy}
            translate={translate}
            from={stage.kind === 'staged' ? stage.proposal : stage.from}
            onChoose={onChoose}
          />
        </section>
      )}
      <section className="ax-configurator__effect" data-configurator-effect="">
        <h3 className="ax-configurator__section">{copy.effect}</h3>
        <Delta
          candidate={stage.proposal.candidate}
          delta={stage.proposal.delta}
          operations={stage.proposal.operations}
          copy={copy}
          label={label}
          display={display}
          translate={translate}
        />
      </section>
      {notice === undefined ? null : (
        <p className="ax-configurator__notice" role="alert" data-configurator-notice="">
          {notice}
        </p>
      )}
      <div className="ax-actions ax-configurator__actions">
        <button
          type="button"
          className="ax-button"
          data-configurator-apply=""
          onClick={() => {
            finish(onApply);
          }}
        >
          {stage.kind === 'staged' ? copy.keep : copy.apply}
        </button>
        {stage.kind === 'staged' ? null : (
          <button
            type="button"
            className="ax-button ax-button--secondary"
            data-configurator-back=""
            onClick={onBack}
          >
            {copy.back}
          </button>
        )}
        <button
          type="button"
          className="ax-button ax-button--secondary"
          data-configurator-decline=""
          onClick={() => {
            finish(onDecline);
          }}
        >
          {copy.cancel}
        </button>
      </div>
    </dialog>
  );
}

/**
 * What applying one change set would move: the computed values, the blockers it adds and
 * clears, and the checks it leaves undecided.
 *
 * The values are the runtime's own delta, so nothing here re-derives a price or guesses at a
 * blocker: a total the change set recomputes and a row it removes are the engine's facts.
 */
function Delta({
  candidate,
  delta,
  operations,
  copy,
  label,
  display,
  translate,
}: {
  readonly candidate: Proposal['candidate'];
  readonly delta: CandidateDelta;
  readonly operations: readonly EngineOperation[];
  readonly copy: ConfiguratorCopy;
  readonly label: (fieldId: string) => string;
  readonly display: ValueDisplay | undefined;
  readonly translate: (key: string, params?: Readonly<Record<string, WireValue>>) => string;
}): ReactElement {
  // The delta names checks that became pending. The confirmation also owes the reader a check
  // that was already pending and remains so after this change, which the candidate's own report
  // states with the artifact's message rather than a rule id recovered from the committed view.
  const pending = candidate.report.rules.filter(
    (result) => result.status === 'DEFERRED' || result.status === 'UNKNOWN',
  );
  const writes = operations.filter(isValueWrite);
  const empty =
    writes.length === 0 &&
    delta.changedComputations.length === 0 &&
    delta.addedBlockers.length === 0 &&
    delta.clearedBlockers.length === 0 &&
    pending.length === 0;
  return (
    <>
      {empty ? <p data-configurator-no-change="">{copy.noChange}</p> : null}
      {writes.length === 0 ? null : (
        <ul className="ax-configurator__writes" data-configurator-writes="">
          {writes.map((operation, index) => (
            <li key={`${operationTarget(operation)}:${String(index)}`} data-write="">
              <span className="ax-configurator__row-label">
                {rowLabel(label(writtenFieldOf(operation)), writtenRowOf(operation))}
              </span>
              <span data-write-value="">{writtenTextOf(operation, copy, display)}</span>
            </li>
          ))}
        </ul>
      )}
      {delta.changedComputations.length === 0 ? null : (
        <ul className="ax-configurator__computations" data-configurator-computations="">
          {delta.changedComputations.map((change, index) => (
            <li key={`${change.fieldId}:${String(index)}`} data-computed={change.fieldId}>
              <span className="ax-configurator__row-label">
                {`${copy.recompute} ${rowLabel(label(change.fieldId), change.rowKey)}`}
              </span>
              {change.withheld === true ? (
                <span>{copy.withheld}</span>
              ) : (
                <span data-computation-change="">
                  {renderValueText(change.before, display)}
                  {' → '}
                  {renderValueText(change.after, display)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {delta.addedBlockers.length === 0 ? null : (
        <ul className="ax-configurator__blockers" data-configurator-added="">
          {delta.addedBlockers.map((blocker, index) => (
            <li key={`${blocker.kind}:${String(index)}`} data-blocker-change="added">
              {`${copy.adds} ${blockerSentence(blocker, copy, translate)}`}
            </li>
          ))}
        </ul>
      )}
      {delta.clearedBlockers.length === 0 ? null : (
        <ul className="ax-configurator__blockers" data-configurator-cleared="">
          {delta.clearedBlockers.map((blocker, index) => (
            <li key={`${blocker.kind}:${String(index)}`} data-blocker-change="cleared">
              {`${copy.clears} ${blockerSentence(blocker, copy, translate)}`}
            </li>
          ))}
        </ul>
      )}
      {pending.length === 0 ? null : (
        <ul className="ax-configurator__pending" data-configurator-checks="">
          {pending.map((check, index) => (
            <li key={`${check.ruleId}:${String(index)}`} data-check-status={check.status}>
              {check.messageKey === undefined
                ? check.ruleId
                : translate(check.messageKey, check.params)}
              {' — '}
              {check.status === 'DEFERRED' ? copy.pendingServer : copy.pendingDevice}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The answers a change set writes, which are the operations a reader can see the effect of. */
function isValueWrite(operation: EngineOperation): boolean {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
    case 'append':
    case 'insert':
    case 'removeRow':
    case 'move':
      return true;
    case 'context':
    case 'env':
    case 'access':
      // A session input moves the evaluation, not the record: the effect it has on the record is
      // stated by the computed values and blockers beside it.
      return false;
    default:
      return assertNever(operation);
  }
}

/** The field one written operation names. */
function writtenFieldOf(operation: EngineOperation): string {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return operation.ref.fieldId;
    case 'append':
    case 'insert':
    case 'removeRow':
    case 'move':
      return operation.fieldId;
    case 'context':
    case 'env':
    case 'access':
      throw new Error(`${operation.kind} names no field`);
    default:
      return assertNever(operation);
  }
}

/** The row one written operation names, when it names one. */
function writtenRowOf(operation: EngineOperation): string | number | undefined {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return operation.ref.rowKey;
    case 'removeRow':
      return operation.rowKey;
    case 'append':
    case 'insert':
    case 'move':
    case 'context':
    case 'env':
    case 'access':
      return undefined;
    default:
      return assertNever(operation);
  }
}

/** What one written operation states as its effect. */
function writtenTextOf(
  operation: EngineOperation,
  copy: ConfiguratorCopy,
  display: ValueDisplay | undefined,
): string {
  switch (operation.kind) {
    case 'value':
      return renderValueText(operation.value, display);
    case 'null':
    case 'remove':
      return copy.clearedValue;
    case 'append':
    case 'insert':
      return copy.rowAdded;
    case 'removeRow':
      return copy.rowRemoved;
    case 'move':
      return copy.rowMoved;
    case 'context':
    case 'env':
    case 'access':
      return '';
    default:
      return assertNever(operation);
  }
}

/** A field's label, with the row a repeating record's change belongs to. */
function rowLabel(label: string, rowKey: string | number | undefined): string {
  return rowKey === undefined ? label : `${label} (${String(rowKey)})`;
}
