import {
  PreviewFormProvider,
  renderErrorSummary,
  seededIdFactory,
  useFields,
  useFormHandle,
  useFormState,
  useFormatMessage,
  useIdPrefix,
  useLocaleAttributes,
} from '@azx-pbc/axiom-react';
import type { RenderErrorSummaryNode, RenderTranslate } from '@azx-pbc/axiom-react';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  EngineOperation,
  EvaluatedSuggestion,
  FieldAccess,
  FormBlocker,
  SuggestedOperation,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';
import { useMemo, useState } from 'react';
import type {
  AuthoringDocument,
  PreviewCompileResult,
  PreviewSuccess,
} from '@azx-pbc/axiom-builder';
import { StudioCopyContext, studioCopy, useStudioCopy } from './copy.js';
import { DiagnosticList } from './refusal-view.js';
import { blockerErrorsOf } from './preview/blockers.js';
import { LayoutTree } from './preview/layout-tree.js';
import { withKeys } from './preview/keys.js';
import { chromeLocaleAttributesOf } from './studio/locale-attributes.js';
import { classifyBuildDiagnostics, translationWork } from './studio/translation-work.js';

/**
 * The preview pane: the draft's live form, and the reasons it has none when the draft does not
 * compile at all.
 *
 * The form is the builder's own preview handle mounted through `<PreviewFormProvider>`, so an
 * author tries the form while it is still missing translations: a draft with an unwritten second
 * language compiles as a preview (the requested language, borrowing the text the author has
 * written) but not as a strict artifact, and only the latter is the publish gate's question. The
 * layout is the draft's own, through `renderLayout`, painted by the adapter in `./preview/`.
 *
 * What the preview cannot survive is a structural or expression error, which no locale fallback
 * repairs. The pane then keeps the last preview this session compiled and states the diagnostics
 * beside it, and a session that has never compiled shows the draft's outstanding work instead of
 * a blank page.
 *
 * The record starts read-write for the author. The principal selector then applies the same
 * overlay contract a host uses, so masked, read-only and withheld delivery can be checked before
 * publishing without changing the authored document or exposing the preview record.
 */

/** The principals an author can compare, with the access each one grants. */
type PreviewPrincipal = 'author' | 'masked' | 'read_only' | 'withheld';

const PRINCIPAL_ACCESS = {
  author: 'read_write',
  masked: 'masked',
  read_only: 'read_only',
  withheld: 'hidden',
} as const satisfies Readonly<Record<PreviewPrincipal, FieldAccess>>;

/** One principal's overlay and, for a masked reader, the only text a value may become. */
function previewAccess(
  fields: readonly CompiledField[],
  principal: PreviewPrincipal,
): {
  readonly overlay: AccessOverlay;
  readonly maskedDisplay?: Readonly<Record<string, string>>;
} {
  const access = PRINCIPAL_ACCESS[principal];
  const rules: { kind: 'exact'; match: string; access: FieldAccess }[] = [];
  const maskedDisplay: Record<string, string> = {};
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      rules.push({ kind: 'exact', match: field.fieldId, access });
      if (principal === 'masked') maskedDisplay[field.fieldId] = '••••';
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fields);
  return {
    overlay: { accessVersion: 0, defaultAccess: 'read_only', rules },
    ...(principal === 'masked' ? { maskedDisplay } : {}),
  };
}

/** The principal whose access the preview demonstrates, chosen by name. */
function PrincipalPicker(props: {
  readonly value: PreviewPrincipal;
  readonly onPick: (principal: PreviewPrincipal) => void;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <label>
      {copy.preview.principal}{' '}
      <select
        className="ui-input"
        value={props.value}
        onChange={(event) => {
          const principal = event.currentTarget.value;
          if (
            principal === 'author' ||
            principal === 'masked' ||
            principal === 'read_only' ||
            principal === 'withheld'
          ) {
            props.onPick(principal);
          }
        }}
      >
        <option value="author">{copy.preview.principalAuthor}</option>
        <option value="masked">{copy.preview.principalMasked}</option>
        <option value="read_only">{copy.preview.principalReadOnly}</option>
        <option value="withheld">{copy.preview.principalWithheld}</option>
      </select>
    </label>
  );
}

/** The preview pane for one draft. */
export function StudioPreview(props: {
  /** What the draft's current preview compiled to, or the compiler's reasons it has none. */
  readonly preview: PreviewCompileResult;
  readonly document: AuthoringDocument;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly locale: string;
  /** The last preview this session compiled, so a draft that stops compiling keeps a form. */
  readonly fallback?: PreviewSuccess | undefined;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const [principal, setPrincipal] = useState<PreviewPrincipal>('author');
  const { preview } = props;
  if (preview.ok) {
    return (
      <PreviewSession
        initialValues={props.initialValues}
        locale={props.locale}
        onPick={setPrincipal}
        onValueChange={props.onValueChange}
        preview={preview}
        principal={principal}
      />
    );
  }
  const translation = translationWork(props.document);
  const split = classifyBuildDiagnostics(props.document, preview.diagnostics);
  const chromeAttributes = chromeLocaleAttributesOf(copy.locale);
  if (props.fallback !== undefined) {
    return (
      <PreviewSession
        initialValues={props.initialValues}
        locale={props.locale}
        onPick={setPrincipal}
        onValueChange={props.onValueChange}
        preview={props.fallback}
        principal={principal}
        stale
      >
        <details
          className="ax-preview-diagnostics"
          data-draft-diagnostics=""
          lang={chromeAttributes.lang}
          dir={chromeAttributes.dir}
        >
          <summary>
            {copy.preview.draftIncomplete(translation.missingCount, split.errors.length)}
          </summary>
          <DiagnosticList diagnostics={split.errors} label={copy.readiness.diagnostics} />
        </details>
      </PreviewSession>
    );
  }
  // Nothing compiled in this session, so the pane paints Studio chrome diagnostics rather than a
  // rendered form. Label the subtree with the active chrome copy's language and direction so
  // diagnostics match the rendered chrome copy even when the preview locale differs.
  return (
    <div data-studio-preview="opaque" lang={chromeAttributes.lang} dir={chromeAttributes.dir}>
      <p>{copy.preview.draftIncomplete(translation.missingCount, split.errors.length)}</p>
      <DiagnosticList diagnostics={split.errors} label={copy.readiness.diagnostics} />
    </div>
  );
}

/**
 * The principal picker and the form session it governs, for one preview.
 *
 * The picker sits above the provider so an author can switch back from every principal, including
 * the one that hides every value; a host that painted it inside the session would lose that door.
 */
function PreviewSession(props: {
  readonly preview: PreviewSuccess;
  readonly locale: string;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly principal: PreviewPrincipal;
  readonly onPick: (principal: PreviewPrincipal) => void;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
  readonly stale?: boolean;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <>
      <PrincipalPicker value={props.principal} onPick={props.onPick} />
      <LivePreview
        initialValues={props.initialValues}
        locale={props.locale}
        onValueChange={props.onValueChange}
        preview={props.preview}
        principal={props.principal}
        stale={props.stale ?? false}
      >
        {props.children}
      </LivePreview>
    </>
  );
}

/** One live form, from the draft's current preview or the last one that compiled. */
function LivePreview(props: {
  readonly preview: PreviewSuccess;
  readonly locale: string;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly stale: boolean;
  readonly principal: PreviewPrincipal;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
  readonly children?: ReactNode;
}): ReactElement {
  // The form's own surface is the rendered document, not the surrounding editor chrome. Its host
  // catalogue follows the same resolved locale as the draft's labels and messages, including when
  // Spanish chrome is previewing an English draft or a kept preview predates the requested
  // language.
  const chrome = useStudioCopy();
  const resolution = props.preview.resolveLocale(props.locale);
  const locale = resolution.ok ? resolution.locale : props.locale;
  const copy = useMemo(() => studioCopy(locale), [locale]);
  const access = previewAccess(props.preview.fields, props.principal);
  return (
    <StudioCopyContext.Provider value={copy}>
      {/* A locale repaint keeps the open record; a draft or dataset change starts a new session. */}
      <PreviewFormProvider
        key={`${props.preview.sourceHash}:${props.preview.datasetHash}:${props.principal}`}
        preview={props.preview}
        initialValues={props.initialValues}
        idFactory={seededIdFactory(props.preview.sourceHash)}
        overlay={access.overlay}
        {...(access.maskedDisplay === undefined ? {} : { maskedDisplay: access.maskedDisplay })}
        showErrors="always"
        valueDisplay={copy.form.display}
      >
        <LiveSurface locale={locale} stale={props.stale} onValueChange={props.onValueChange}>
          <StudioCopyContext.Provider value={chrome}>{props.children}</StudioCopyContext.Provider>
        </LiveSurface>
      </PreviewFormProvider>
    </StudioCopyContext.Provider>
  );
}

/**
 * The live form's own element: the layout, and the language and direction it is in.
 *
 * It sits under the provider because `useLocaleAttributes` resolves the request through the
 * handle's own catalogue, the same resolution its messages take: a preview asked for `fr-CA`
 * against an `en` and `fr` draft voices `fr`, and an `ar` request runs right to left, exactly as
 * the published renderer states the form it paints. The declarations are the session's, read back
 * from it rather than threaded down from the handle the session was opened over.
 */
function LiveSurface(props: {
  readonly locale: string;
  readonly stale: boolean;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
  readonly children?: ReactNode;
}): ReactElement {
  const copy = useStudioCopy();
  const fields = useFields();
  const attributes = useLocaleAttributes(props.locale);
  const idPrefix = useIdPrefix();
  const summaryId = `${idPrefix}-preview-issues`;
  return (
    <div
      data-studio-preview={props.stale ? 'stale' : 'live'}
      lang={attributes.lang}
      dir={attributes.dir}
    >
      {props.stale ? <p className="ax-preview-stale-note">{copy.preview.staleNotice}</p> : null}
      <PreviewSummary
        locale={props.locale}
        fields={fields}
        summaryId={summaryId}
        onValueChange={props.onValueChange}
      />
      <LayoutTree fields={fields} locale={props.locale} onValueChange={props.onValueChange} />
      {props.children}
      <PreviewSubmit locale={props.locale} summaryId={summaryId} />
    </div>
  );
}

/** The draft's formatter as the blocker projector's translation port. */
function usePreviewTranslate(locale: string): RenderTranslate {
  const format = useFormatMessage(locale);
  return useMemo(() => (key, params) => format(key, params ?? {}), [format]);
}

/** Maps one evaluated alternative write into an engine user operation. */
function suggestedToEngineOperation(operation: SuggestedOperation): EngineOperation {
  switch (operation.kind) {
    case 'value':
      return { kind: 'value', ref: operation.ref, value: operation.value, origin: 'user' };
    case 'null':
      return { kind: 'null', ref: operation.ref, origin: 'user' };
    case 'remove':
      return { kind: 'remove', ref: operation.ref, origin: 'user' };
    case 'append':
      return { kind: 'append', fieldId: operation.fieldId, value: operation.row, origin: 'user' };
    case 'removeRow':
      return {
        kind: 'removeRow',
        fieldId: operation.fieldId,
        rowKey: operation.rowKey,
        origin: 'user',
      };
    default:
      return assertNever(operation);
  }
}

/** Unique top-level field ids touched by a suggestion's operations. */
function affectedFieldIdsOf(operations: readonly SuggestedOperation[]): readonly string[] {
  const ids = new Set<string>();
  for (const operation of operations) {
    switch (operation.kind) {
      case 'value':
      case 'null':
      case 'remove':
        ids.add(operation.ref.fieldId);
        break;
      case 'append':
      case 'removeRow':
        ids.add(operation.fieldId);
        break;
      default:
        assertNever(operation);
    }
  }
  return [...ids];
}

/** Every guided alternative carried by the active blockers. */
function blockerSuggestionsOf(blockers: readonly FormBlocker[]): readonly EvaluatedSuggestion[] {
  const found: EvaluatedSuggestion[] = [];
  for (const blocker of blockers) {
    if (
      (blocker.kind === 'rule' || blocker.kind === 'unavailableOption') &&
      blocker.suggestions !== undefined
    ) {
      found.push(...blocker.suggestions);
    }
  }
  return found;
}

/**
 * The record's evaluated headline and every reason it cannot be submitted.
 *
 * The readiness fold already states the complete blocker list, so this reads it alone: a decided
 * rule, a missing requirement, a count, a gate item and a screen each appear once, with the field
 * they name linked so a reader reaches the control from the announcement. The box is an alert and
 * is focusable, which is where a refused submission moves when the reason belongs to the record
 * rather than to one control.
 */
function PreviewSummary(props: {
  readonly locale: string;
  readonly fields: readonly CompiledField[];
  readonly summaryId: string;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const summary = useFormState();
  const copy = useStudioCopy();
  const idPrefix = useIdPrefix();
  const translate = usePreviewTranslate(props.locale);
  const errors = useMemo(
    () =>
      blockerErrorsOf({
        blockers: summary.blockers,
        fields: props.fields,
        translate,
        copy,
        idPrefix,
      }),
    [summary.blockers, props.fields, translate, copy, idPrefix],
  );
  const issues = useMemo(
    () =>
      renderErrorSummary({
        errors,
        fields: props.fields,
        translate,
        idPrefix,
        summaryId: props.summaryId,
      }),
    [errors, props.fields, translate, idPrefix, props.summaryId],
  );
  const suggestions = useMemo(() => blockerSuggestionsOf(summary.blockers), [summary.blockers]);
  const blocked = summary.blockers.length > 0;
  return (
    <>
      <p
        aria-live="polite"
        data-preview-ready={summary.verdict === 'SUBMIT'}
        id={`${idPrefix}-preview-status`}
        tabIndex={-1}
      >
        {summary.verdict === 'SUBMIT' ? copy.preview.ready : copy.preview.notReady}
        {blocked
          ? ` \u2014 ${copy.preview.blockers(summary.blockers.length)}`
          : summary.verdict === 'SUBMIT'
            ? null
            : ` \u2014 ${copy.preview.notDecided}`}
      </p>
      {issues === undefined ? null : <PreviewIssues issues={issues} summaryId={props.summaryId} />}
      {suggestions.length === 0 ? null : (
        <PreviewSuggestions
          suggestions={suggestions}
          translate={translate}
          onValueChange={props.onValueChange}
        />
      )}
    </>
  );
}

/** Guided alternatives the current blockers offer, applied through `form.propose`. */
function PreviewSuggestions(props: {
  readonly suggestions: readonly EvaluatedSuggestion[];
  readonly translate: RenderTranslate;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const form = useFormHandle();
  const apply = (suggestion: EvaluatedSuggestion): void => {
    const operations = suggestion.operations.map(suggestedToEngineOperation);
    const proposal = form.propose(operations);
    if (proposal.outcome !== 'proposed') return;
    const outcome = form.applyProposal(proposal);
    if (outcome.outcome !== 'committed') return;
    const values = form.getValues();
    for (const fieldId of affectedFieldIdsOf(suggestion.operations)) {
      props.onValueChange(fieldId, values[fieldId]);
    }
  };
  return (
    <div
      className="ax-preview-suggestions"
      role="region"
      aria-label={copy.preview.suggestionsHeading}
      data-preview-suggestions=""
    >
      <p className="ax-preview-suggestions__heading">{copy.preview.suggestionsHeading}</p>
      <ul>
        {withKeys(props.suggestions, (suggestion) => suggestion.labelKey).map(({ item, key }) => {
          const label = props.translate(item.labelKey);
          return (
            <li key={key}>
              <button
                type="button"
                data-preview-suggestion={item.labelKey}
                disabled={item.disabledReason !== undefined}
                onClick={() => apply(item)}
              >
                {copy.preview.applySuggestion(label)}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A blocker target that can receive focus, or `null` when the alert must carry the reader. */
function focusableBlockerTarget(targetId: string): HTMLElement | null {
  const element = globalThis.document.getElementById(targetId);
  if (element === null || element.closest('[hidden]') !== null || element.matches(':disabled')) {
    return null;
  }
  return element;
}

/** Every blocking reason, announced, with a link to the control each one names. */
function PreviewIssues(props: {
  readonly issues: RenderErrorSummaryNode;
  readonly summaryId: string;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <div
      id={props.summaryId}
      className="ax-preview-issues"
      role="alert"
      data-preview-issues=""
      tabIndex={-1}
    >
      <p className="ax-preview-issues__heading">{copy.preview.issuesHeading}</p>
      <ul aria-label={copy.preview.blockingReasons}>
        {withKeys(props.issues.items, (item) => `${item.targetId}\u0000${item.message}`).map(
          ({ item, key }) => {
            // A reason about the record has no control to reach, so it is painted as text and
            // the reader stays where they are. Every other reason targets its control, falling
            // back to this alert when that control is collapsed or not mounted.
            if (item.targetId === props.summaryId) {
              return (
                <li key={key}>
                  <span>{item.message}</span>
                </li>
              );
            }
            return (
              <li key={key}>
                <button
                  type="button"
                  className="ax-preview-issues__link"
                  onClick={() => {
                    // A collapsed section or an unmounted wizard step has no control to focus.
                    // Keep the reader on the announced reason rather than leaving a dead link.
                    const target =
                      focusableBlockerTarget(item.targetId) ??
                      globalThis.document.getElementById(props.summaryId);
                    target?.focus();
                  }}
                >
                  {item.label ?? item.message}
                </button>
                {item.label === undefined ? null : <span>{item.message}</span>}
              </li>
            );
          },
        )}
      </ul>
    </div>
  );
}

/**
 * The preview's own submission attempt, and the answer it gives.
 *
 * The session's `handleSubmit` is the whole submission path a device runs, so trying it here is
 * the honest test an author needs before publishing. A refusal moves the reader to the first
 * control a blocker names, and to the announced summary when the reason belongs to the record or
 * its control cannot take focus; a success states that the record can be submitted, which is still
 * only a local proposal.
 */
function PreviewSubmit(props: {
  readonly locale: string;
  readonly summaryId: string;
}): ReactElement {
  const form = useFormHandle();
  const fields = useFields();
  const copy = useStudioCopy();
  const idPrefix = useIdPrefix();
  const translate = usePreviewTranslate(props.locale);
  const summary = useFormState();
  const [note, setNote] = useState<string | undefined>(undefined);
  // A confirmation belongs to the record it describes: the note is read only while the verdict
  // still allows a submission, so an edit that blocks the form cannot leave a success beside the
  // reasons it is refused.
  const confirmation = summary.verdict === 'SUBMIT' ? (note ?? '') : '';
  const submit = (): void => {
    void form.handleSubmit(
      () => {
        setNote(copy.preview.submitPassed);
      },
      (_errors, blockers) => {
        setNote(undefined);
        // A declared media, scale or option-availability blocker has no binding-error projection,
        // so an aria-invalid search cannot find its control. Read the same targets as the alert.
        const fieldTarget = blockerErrorsOf({
          blockers,
          fields,
          translate,
          copy,
          idPrefix,
        })
          .map((error) =>
            error.targetId === undefined ? null : focusableBlockerTarget(error.targetId),
          )
          .find((element) => element !== null);
        const target =
          fieldTarget ??
          globalThis.document.getElementById(props.summaryId) ??
          globalThis.document.getElementById(`${idPrefix}-preview-status`);
        target?.focus();
      },
    );
  };
  return (
    <div className="ax-preview-actions">
      <button type="button" onClick={submit}>
        {copy.preview.testSubmit}
      </button>
      <p aria-live="polite" data-preview-submit-note="">
        {confirmation}
      </p>
    </div>
  );
}

/** The locale the preview shows: the document's declared set, one button each. */
export function LocalePicker(props: {
  readonly locales: readonly string[];
  readonly locale: string;
  readonly onPick: (locale: string) => void;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <nav aria-label={copy.languageNav}>
      {props.locales.map((locale) => (
        <button
          key={locale}
          type="button"
          aria-pressed={locale === props.locale}
          onClick={() => props.onPick(locale)}
        >
          {locale}
        </button>
      ))}
    </nav>
  );
}
