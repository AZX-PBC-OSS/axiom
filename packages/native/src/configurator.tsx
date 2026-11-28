import { renderValueText, useForm, useFormState, useFormatMessage } from '@azx-pbc/axiom-react';
import type { Proposal, ValueDisplay, WriteProposal } from '@azx-pbc/axiom-react';
import { assertNever, canonicalizeRestricted, toEngineOperations } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  EngineOperation,
  EvaluatedSuggestion,
  FormBlocker,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNativeTheme } from './theme.js';
import type { NativeTheme } from './theme.js';

/**
 * The confirmation journey on the device: the same protocol the Web example mounts, painted with
 * React Native primitives.
 *
 * A phone has no `<dialog>`, so the panel is inline and non-modal: the readiness summary lists
 * the verdict with every blocker and the alternatives that clear them, and the change set waiting
 * for an answer appears directly above those actions. The store does the deciding either way —
 * accepting commits the state the reader was shown, declining commits nothing and repaints — so
 * the device and the browser reach the same record through the same three methods.
 */

/** The host's own words for the confirmation surface. */
interface NativeConfiguratorCopy {
  readonly verdict: string;
  readonly ready: string;
  readonly blocked: string;
  readonly undetermined: string;
  readonly whyBlocked: string;
  readonly nothingBlocks: string;
  readonly alternatives: string;
  readonly confirmTitle: string;
  readonly reason: string;
  readonly effect: string;
  readonly writes: string;
  readonly recompute: string;
  readonly adds: string;
  readonly clears: string;
  readonly pendingServer: string;
  readonly pendingDevice: string;
  readonly keep: string;
  readonly apply: string;
  readonly cancel: string;
  readonly noChange: string;
  readonly refused: (code: string) => string;
  readonly blocker: Readonly<Record<FormBlocker['kind'], string>>;
}

/**
 * The copy for the catalogues this repository ships.
 *
 * The three configurator documents declare `en` alone, so one entry answers them; the renderer's
 * own sentences are the parity-gated ones in `copy.ts`, and these are the host's words for the
 * confirmation surface only.
 */
const NATIVE_CONFIGURATOR_COPY: Readonly<Record<string, NativeConfiguratorCopy>> = {
  en: {
    verdict: 'Readiness',
    ready: 'Ready to submit',
    blocked: 'Cannot be submitted',
    undetermined: 'Waiting on a check this device cannot decide',
    whyBlocked: 'Why this cannot be submitted yet',
    nothingBlocks: 'Nothing blocks a submission.',
    alternatives: 'Suggested alternatives',
    confirmTitle: 'Confirm this change',
    reason: 'Why this needs confirming',
    effect: 'What committing this would change',
    writes: 'Writes',
    recompute: 'Recomputes',
    adds: 'Adds',
    clears: 'Clears',
    pendingServer: 'the server decides this check',
    pendingDevice: 'this device cannot decide this check yet',
    keep: 'Keep this answer',
    apply: 'Apply this change',
    cancel: 'Cancel',
    noChange: 'Nothing in the record changes.',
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
function nativeConfiguratorCopy(locale: string | undefined): NativeConfiguratorCopy {
  const entry = locale === undefined ? undefined : NATIVE_CONFIGURATOR_COPY[locale];
  const fallback = NATIVE_CONFIGURATOR_COPY['en'];
  if (fallback === undefined) throw new Error('the configurator carries no English copy');
  return entry ?? fallback;
}

/**
 * Whether a document authorises an alternative, or a condition on one of its options.
 *
 * The journey is for the documents that declare one. This is the Web example's predicate, stated
 * again here rather than imported: the shared module paints `<dialog>` and DOM containers, and a
 * React Native program has no such intrinsics, so the two hosts share the protocol and not the
 * module. Both sides are pinned by behaviour — this one by the case that mounts a document with
 * nothing to confirm and expects no panel.
 */
export function declaresAlternatives(artifact: CompiledSchema): boolean {
  if ((artifact.rules ?? []).some((rule) => rule.suggests !== undefined)) return true;
  let found = false;
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      if (
        (field.options ?? []).some(
          (option) => option.suggests !== undefined || option.availableWhen !== undefined,
        )
      ) {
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

/** The staged write a screen answers, held above the provider that stages it. */
export interface ConfirmationStage {
  readonly proposal: WriteProposal | undefined;
  readonly onWriteProposed: (proposal: WriteProposal) => void;
}

/**
 * Holds the staged write the screen confirms.
 *
 * `FormProvider` takes the interceptor as a prop, so the state lives above it and the panel below
 * it. The same ten lines are the Web example's `useConfirmationStage`; the two hosts share the
 * protocol and not the module, because a device bundle carries no DOM renderer.
 */
export function useConfirmationStage(): ConfirmationStage {
  const [proposal, setProposal] = useState<WriteProposal | undefined>(undefined);
  const onWriteProposed = useCallback((next: WriteProposal) => {
    setProposal(next);
  }, []);
  return { proposal, onWriteProposed };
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
      if (field.labelKey !== undefined) labels.set(field.fieldId, field.labelKey);
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fields);
  return labels;
}

/**
 * The readiness summary and the change set waiting for an answer.
 *
 * It must be mounted inside the form's provider: it reads the session, stages the alternative the
 * reader presses, and commits or declines the change set through the handle.
 */
export function NativeConfigurator({
  stage,
  fields,
  locale,
  display,
}: {
  readonly stage: ConfirmationStage;
  readonly fields: readonly CompiledField[];
  readonly locale: string | undefined;
  readonly display: ValueDisplay | undefined;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const translate = useFormatMessage(locale);
  const activeTheme = useNativeTheme();
  const styles = configuratorStylesFor(activeTheme);
  const copy = nativeConfiguratorCopy(locale);
  const labels = useMemo(() => labelsOf(fields), [fields]);
  const label = useCallback(
    (fieldId: string) => {
      const key = labels.get(fieldId);
      return key === undefined ? fieldId : translate(key);
    },
    [labels, translate],
  );
  const [choice, setChoice] = useState<
    { readonly proposal: Proposal; readonly from: WriteProposal | undefined } | undefined
  >(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  /**
   * Derives one alternative and shows its own change set.
   *
   * The alternative repairs the change set that raised the confirmation, so it is applied over
   * it; the bindings it writes itself are dropped from the staged change set, because an
   * alternative that names one of them has decided it.
   */
  const stageAlternative = useCallback(
    (chosen: EvaluatedSuggestion, from: WriteProposal | undefined) => {
      const alternative = toEngineOperations(chosen.operations, 'user');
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

  const apply = useCallback(
    (target: Proposal) => {
      // The staged sequence lets this apply retire the write the alternative replaces. A separate
      // decline would publish once before the commit, making one accepted change two publishes.
      const from = choice?.from;
      const outcome = form.applyProposal(
        from === undefined ? target : asStagedAlternative(target, from),
      );
      setChoice(undefined);
      setNotice(outcome.outcome === 'refused' ? copy.refused(outcome.code) : undefined);
    },
    [choice, copy, form],
  );

  const decline = useCallback(() => {
    if (choice?.from !== undefined) form.discardProposal(choice.from);
    else if (stage.proposal !== undefined) form.discardProposal(stage.proposal);
    setChoice(undefined);
    setNotice(undefined);
  }, [choice, form, stage]);

  const staged =
    choice === undefined &&
    stage.proposal !== undefined &&
    summary.pendingProposal?.sequence === stage.proposal.sequence
      ? stage.proposal
      : undefined;

  return (
    <View style={styles.panel} testID="configurator">
      <Text style={styles.heading}>{copy.verdict}</Text>
      <Text testID="configurator-verdict" style={styles.verdict}>
        {verdictWord(summary.verdict, copy)}
      </Text>
      {notice === undefined || choice !== undefined || staged !== undefined ? null : (
        <Text style={styles.danger} accessibilityRole="alert" testID="configurator-notice">
          {notice}
        </Text>
      )}
      {summary.blockers.length === 0 ? (
        <Text style={styles.body}>{copy.nothingBlocks}</Text>
      ) : (
        <>
          <Text style={styles.section}>{copy.whyBlocked}</Text>
          {summary.blockers.map((blocker, index) => (
            <View key={`${blocker.kind}:${String(index)}`} testID={`blocker:${blocker.kind}`}>
              <Text style={styles.body}>{blockerSentence(blocker, copy, translate)}</Text>
              {staged === undefined
                ? alternativesOf(blocker).map((suggestion) => (
                    <Pressable
                      key={suggestion.labelKey}
                      accessibilityRole="button"
                      accessibilityLabel={translate(suggestion.labelKey)}
                      testID={`alternative:${suggestion.labelKey}`}
                      onPress={() => {
                        stageAlternative(suggestion, choice?.from);
                      }}
                      style={styles.action}
                    >
                      <Text style={styles.actionText}>{translate(suggestion.labelKey)}</Text>
                    </Pressable>
                  ))
                : null}
            </View>
          ))}
        </>
      )}
      {summary.hasDeferredChecks ? (
        <Text style={styles.pending} testID="configurator-deferred">
          {copy.pendingServer}
        </Text>
      ) : null}
      {choice === undefined && staged === undefined ? null : (
        <View style={styles.panel} testID="configurator-confirm">
          <Text style={styles.section}>{copy.confirmTitle}</Text>
          <PendingChange
            proposal={choice?.proposal ?? staged}
            from={choice === undefined ? staged : choice.from}
            copy={copy}
            label={label}
            display={display}
            translate={translate}
            styles={styles}
            onChoose={(suggestion, from) => {
              stageAlternative(suggestion, from);
            }}
          />
          {notice === undefined ? null : (
            <Text style={styles.danger} accessibilityRole="alert">
              {notice}
            </Text>
          )}
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={choice === undefined ? copy.keep : copy.apply}
              testID="configurator-apply"
              onPress={() => {
                const target = choice?.proposal ?? staged;
                if (target !== undefined) apply(target);
              }}
              style={styles.action}
            >
              <Text style={styles.actionText}>{choice === undefined ? copy.keep : copy.apply}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.cancel}
              testID="configurator-cancel"
              onPress={decline}
              style={styles.action}
            >
              <Text style={styles.actionText}>{copy.cancel}</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

/** The alternatives one blocker offers, from the two arms an artifact may author. */
function alternativesOf(blocker: FormBlocker): readonly EvaluatedSuggestion[] {
  switch (blocker.kind) {
    case 'rule':
    case 'unavailableOption':
      return blocker.suggestions ?? [];
    case 'required':
    case 'gate':
    case 'cardinality':
    case 'scale':
    case 'media':
    case 'rowCount':
    case 'invalidOption':
    case 'screen':
      return [];
    default:
      return assertNever(blocker);
  }
}

/** The change set the reader is confirming: what it writes and what it recomputes. */
function PendingChange({
  proposal,
  from,
  copy,
  label,
  display,
  translate,
  styles,
  onChoose,
}: {
  readonly proposal: Proposal | undefined;
  readonly from: WriteProposal | undefined;
  readonly copy: NativeConfiguratorCopy;
  readonly label: (fieldId: string) => string;
  readonly display: ValueDisplay | undefined;
  readonly translate: (key: string, params?: Readonly<Record<string, WireValue>>) => string;
  readonly styles: ConfiguratorStyles;
  readonly onChoose: (suggestion: EvaluatedSuggestion, from: WriteProposal | undefined) => void;
}): ReactElement | null {
  if (proposal === undefined) return null;
  const trigger = from?.addedBlockers.find((blocker) => alternativesOf(blocker).length > 0);
  const writes = proposal.operations.filter((operation) => isValueWrite(operation));
  const delta = proposal.delta;
  // A check that was already pending still belongs in this candidate's answer, even though the
  // delta names only checks whose status moved.
  const pending = proposal.candidate.report.rules.filter(
    (result) => result.status === 'DEFERRED' || result.status === 'UNKNOWN',
  );
  return (
    <>
      {trigger === undefined ? null : (
        <>
          <Text style={styles.section}>{copy.reason}</Text>
          <Text style={styles.body} testID="configurator-reason">
            {blockerSentence(trigger, copy, translate)}
          </Text>
          <Text style={styles.section}>{copy.alternatives}</Text>
          {alternativesOf(trigger).map((suggestion) => (
            <Pressable
              key={suggestion.labelKey}
              accessibilityRole="button"
              accessibilityLabel={translate(suggestion.labelKey)}
              testID={`alternative:${suggestion.labelKey}`}
              onPress={() => {
                onChoose(suggestion, from);
              }}
              style={styles.action}
            >
              <Text style={styles.actionText}>{translate(suggestion.labelKey)}</Text>
            </Pressable>
          ))}
        </>
      )}
      <Text style={styles.section}>{copy.effect}</Text>
      {writes.length === 0 && delta.changedComputations.length === 0 ? (
        <Text style={styles.body}>{copy.noChange}</Text>
      ) : null}
      {writes.map((operation, index) => (
        <Text key={`${operationTarget(operation)}:${String(index)}`} style={styles.body}>
          {`${copy.writes} ${label(writtenFieldOf(operation))}: ${writtenTextOf(
            operation,
            display,
          )}`}
        </Text>
      ))}
      {delta.changedComputations.map((change, index) => (
        <Text
          key={`${change.fieldId}:${String(index)}`}
          style={styles.body}
          testID={`computed:${change.fieldId}`}
        >
          {`${copy.recompute} ${label(change.fieldId)}: ${renderValueText(
            change.before,
            display,
          )} → ${renderValueText(change.after, display)}`}
        </Text>
      ))}
      {delta.clearedBlockers.map((blocker, index) => (
        <Text key={`cleared:${String(index)}`} style={styles.body}>
          {`${copy.clears} ${blockerSentence(blocker, copy, translate)}`}
        </Text>
      ))}
      {delta.addedBlockers.map((blocker, index) => (
        <Text key={`added:${String(index)}`} style={styles.body}>
          {`${copy.adds} ${blockerSentence(blocker, copy, translate)}`}
        </Text>
      ))}
      {pending.map((check, index) => (
        <Text key={`pending:${String(index)}`} style={styles.pending}>
          {`${
            check.messageKey === undefined
              ? check.ruleId
              : translate(check.messageKey, check.params)
          } — ${check.status === 'DEFERRED' ? copy.pendingServer : copy.pendingDevice}`}
        </Text>
      ))}
    </>
  );
}

/** The answers a change set writes. */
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

/** What one written operation states as its effect. */
function writtenTextOf(operation: EngineOperation, display: ValueDisplay | undefined): string {
  switch (operation.kind) {
    case 'value':
      return renderValueText(operation.value, display);
    case 'null':
    case 'remove':
      return '—';
    case 'append':
    case 'insert':
      return '+1';
    case 'removeRow':
      return '-1';
    case 'move':
      return '↕';
    case 'context':
    case 'env':
    case 'access':
      return '';
    default:
      return assertNever(operation);
  }
}

/** The one word a verdict reads as. */
function verdictWord(
  verdict: 'SUBMIT' | 'BLOCKED' | 'UNDETERMINED',
  copy: NativeConfiguratorCopy,
): string {
  switch (verdict) {
    case 'SUBMIT':
      return copy.ready;
    case 'BLOCKED':
      return copy.blocked;
    case 'UNDETERMINED':
      return copy.undetermined;
    default:
      return assertNever(verdict);
  }
}

/** The sentence a blocker reads as. */
function blockerSentence(
  blocker: FormBlocker,
  copy: NativeConfiguratorCopy,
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

function createConfiguratorStyles(activeTheme: NativeTheme) {
  return StyleSheet.create({
    panel: {
      marginTop: activeTheme.space.section,
      padding: activeTheme.space.medium,
      borderWidth: 1,
      borderColor: activeTheme.color.border,
      borderRadius: activeTheme.radius.panel,
      backgroundColor: activeTheme.color.surface,
      gap: activeTheme.space.tight,
    },
    heading: {
      fontSize: activeTheme.text.section,
      fontWeight: activeTheme.weight.semibold,
      color: activeTheme.color.ink,
    },
    section: {
      marginTop: activeTheme.space.small,
      fontSize: activeTheme.text.label,
      fontWeight: activeTheme.weight.semibold,
      color: activeTheme.color.ink,
    },
    verdict: { fontSize: activeTheme.text.body, color: activeTheme.color.ink },
    body: { fontSize: activeTheme.text.body, color: activeTheme.color.ink },
    pending: { fontSize: activeTheme.text.caption, color: activeTheme.color.muted },
    danger: { fontSize: activeTheme.text.body, color: activeTheme.color.danger },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: activeTheme.space.small },
    action: {
      minHeight: activeTheme.size.target,
      minWidth: activeTheme.size.target,
      paddingHorizontal: activeTheme.space.medium,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: activeTheme.color.accent,
      borderRadius: activeTheme.radius.chip,
      marginTop: activeTheme.space.tight,
    },
    actionText: { fontSize: activeTheme.text.body, color: activeTheme.color.accent },
  });
}

type ConfiguratorStyles = ReturnType<typeof createConfiguratorStyles>;

const CONFIGURATOR_STYLES = new WeakMap<NativeTheme, ConfiguratorStyles>();

function configuratorStylesFor(activeTheme: NativeTheme): ConfiguratorStyles {
  const cached = CONFIGURATOR_STYLES.get(activeTheme);
  if (cached !== undefined) return cached;
  const created = createConfiguratorStyles(activeTheme);
  CONFIGURATOR_STYLES.set(activeTheme, created);
  return created;
}
