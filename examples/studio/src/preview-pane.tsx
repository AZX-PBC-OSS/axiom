import {
  FormProvider,
  renderErrorSummary,
  seededIdFactory,
  useFormHandle,
  useFormState,
  useFormatMessage,
  useIdPrefix,
  useLocaleAttributes,
  useSchema,
} from '@azx-pbc/axiom-react';
import type { RenderErrorSummaryNode, RenderTranslate } from '@azx-pbc/axiom-react';
import { resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledSchema,
  FieldAccess,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';
import { useMemo, useState } from 'react';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { StudioCopyContext, studioCopy, useStudioCopy } from './copy.js';
import { DiagnosticList } from './refusal-view.js';
import { blockerErrorsOf } from './preview/blockers.js';
import { LayoutTree } from './preview/layout-tree.js';
import { withKeys } from './preview/keys.js';
import type { DraftPreview } from './studio/preview.js';
import { visibleFields } from './studio/preview.js';
import { localeAttributesOf } from './studio/locale-attributes.js';
import { authoredText } from './studio/translations.js';
import { classifyBuildDiagnostics, translationWork } from './studio/translation-work.js';

/**
 * The preview pane: the live form when the draft builds, and the draft's own state when it does
 * not.
 *
 * A draft missing a translation has no strict artifact, so the interactive form cannot exist;
 * what can exist is the opaque preview's form state, and the pane shows that instead — the fields
 * the record shows, the gaps outstanding, and the diagnostics a build will report. The moment the
 * text is complete the same pane mounts the React bindings over the strict artifact, so the
 * author tries exactly the form a device receives: the artifact's own layout, through
 * `renderLayout`, painted by the adapter in `./preview/`.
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
  compiled: CompiledSchema,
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
  visit(compiled.fields);
  return {
    overlay: { accessVersion: 0, defaultAccess: 'read_only', rules },
    ...(principal === 'masked' ? { maskedDisplay } : {}),
  };
}

/** The principal selector, outside the form so it remains reachable when every value is hidden. */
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
  readonly draft: DraftPreview;
  readonly document: AuthoringDocument;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly locale: string;
  /** The last strict artifact, so a draft that stops building keeps a usable form. */
  readonly fallback?: CompiledSchema | undefined;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const [principal, setPrincipal] = useState<PreviewPrincipal>('author');
  const { artifact, handle } = props.draft;
  if (artifact.ok) {
    return (
      <>
        <PrincipalPicker value={principal} onPick={setPrincipal} />
        <StrictPreview
          draftHash={props.draft.draftHash}
          initialValues={props.initialValues}
          locale={props.locale}
          onValueChange={props.onValueChange}
          schema={artifact.schema}
          stale={false}
          principal={principal}
        />
      </>
    );
  }
  if (props.fallback !== undefined) {
    const translation = translationWork(props.document);
    const split = classifyBuildDiagnostics(props.document, artifact.diagnostics);
    return (
      <>
        <PrincipalPicker value={principal} onPick={setPrincipal} />
        <StrictPreview
          draftHash={`${props.draft.draftHash}:stale`}
          initialValues={props.initialValues}
          locale={props.locale}
          onValueChange={props.onValueChange}
          schema={props.fallback}
          stale
          principal={principal}
        >
          <details className="ax-preview-diagnostics" data-draft-diagnostics="">
            <summary>
              {copy.preview.draftIncomplete(translation.missingCount, split.errors.length)}
            </summary>
            <DiagnosticList diagnostics={split.errors} label={copy.readiness.diagnostics} />
          </details>
        </StrictPreview>
      </>
    );
  }
  const state = handle.ok ? handle.state : undefined;
  const translation = translationWork(props.document);
  const split = classifyBuildDiagnostics(props.document, artifact.diagnostics);
  // There is no artifact to resolve the language against, which is why this branch exists, so
  // the subtree states the language the draft resolved and takes its direction from the runtime's
  // own map.
  const attributes = localeAttributesOf(props.locale);
  return (
    <div data-studio-preview="opaque" lang={attributes.lang} dir={attributes.dir}>
      <p>{copy.preview.draftIncomplete(translation.missingCount, split.errors.length)}</p>
      <p>{copy.preview.opaqueIntro}</p>
      <DiagnosticList diagnostics={split.errors} label={copy.readiness.diagnostics} />
      {state === undefined ? (
        <p>{copy.preview.noState}</p>
      ) : (
        <ul aria-label={copy.preview.previewedFields}>
          {visibleFields(state).map((field) => (
            <li key={field.fieldId}>
              {authoredText(props.document, field.labelKey ?? field.fieldId, props.locale)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One strict form, from the artifact that is current or the last one that built. */
function StrictPreview(props: {
  readonly schema: CompiledSchema;
  readonly draftHash: string;
  readonly locale: string;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly stale: boolean;
  readonly principal: PreviewPrincipal;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
  readonly children?: ReactNode;
}): ReactElement {
  // The strict surface is the rendered document, not the surrounding editor chrome. Its host
  // catalogue follows the same resolved locale as the artifact's labels and messages, including
  // when Spanish chrome is previewing an English-only document or a stale artifact predates the
  // requested language.
  const chrome = useStudioCopy();
  const resolution = resolveSchemaLocale(props.schema, props.locale);
  const locale = resolution.ok ? resolution.locale : props.locale;
  const copy = useMemo(() => studioCopy(locale), [locale]);
  const access = previewAccess(props.schema, props.principal);
  return (
    <StudioCopyContext.Provider value={copy}>
      <FormProvider
        key={`${props.draftHash}:${props.locale}:${props.principal}`}
        compiled={props.schema}
        initialValues={props.initialValues}
        idFactory={seededIdFactory(props.draftHash)}
        overlay={access.overlay}
        {...(access.maskedDisplay === undefined ? {} : { maskedDisplay: access.maskedDisplay })}
        showErrors="always"
        valueDisplay={copy.form.display}
      >
        <StrictSurface
          locale={locale}
          stale={props.stale}
          fields={props.schema.fields}
          onValueChange={props.onValueChange}
        >
          <StudioCopyContext.Provider value={chrome}>{props.children}</StudioCopyContext.Provider>
        </StrictSurface>
      </FormProvider>
    </StudioCopyContext.Provider>
  );
}

/**
 * The strict form's own element: the layout, and the language and direction it is in.
 *
 * It sits under the provider because `useLocaleAttributes` resolves the request through the
 * artifact's own catalogue, the same resolution its messages take: a preview asked for `fr-CA`
 * against an `en` and `fr` form voices `fr`, and an `ar` request runs right to left, exactly as the
 * published renderer states the form it paints.
 */
function StrictSurface(props: {
  readonly locale: string;
  readonly stale: boolean;
  readonly fields: readonly CompiledField[];
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
  readonly children?: ReactNode;
}): ReactElement {
  const copy = useStudioCopy();
  const attributes = useLocaleAttributes(props.locale);
  const idPrefix = useIdPrefix();
  const summaryId = `${idPrefix}-preview-issues`;
  return (
    <div
      data-studio-preview={props.stale ? 'stale' : 'strict'}
      data-preview-stale={props.stale ? 'true' : undefined}
      lang={attributes.lang}
      dir={attributes.dir}
    >
      {props.stale ? <p className="ax-preview-stale-note">{copy.preview.staleNotice}</p> : null}
      <PreviewSummary locale={props.locale} fields={props.fields} summaryId={summaryId} />
      <LayoutTree fields={props.fields} locale={props.locale} onValueChange={props.onValueChange} />
      {props.children}
      <PreviewSubmit locale={props.locale} summaryId={summaryId} />
    </div>
  );
}

/** The artifact formatter as the blocker projector's translation port. */
function usePreviewTranslate(locale: string): RenderTranslate {
  const format = useFormatMessage(locale);
  return useMemo(() => (key, params) => format(key, params ?? {}), [format]);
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
    </>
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
  const schema = useSchema();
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
          fields: schema.fields,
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
