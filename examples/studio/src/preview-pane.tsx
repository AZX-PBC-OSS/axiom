import {
  FormProvider,
  seededIdFactory,
  useFormState,
  useLocaleAttributes,
} from '@azx-pbc/axiom-react';
import type {
  AccessOverlay,
  CompiledField,
  CompiledSchema,
  FieldAccess,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';
import { useState } from 'react';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { useStudioCopy } from './copy.js';
import { DiagnosticList } from './refusal-view.js';
import { LayoutTree } from './preview/layout-tree.js';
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
  // There is no artifact to resolve the language against — that is why this branch exists — so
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
  const copy = useStudioCopy();
  const access = previewAccess(props.schema, props.principal);
  return (
    <FormProvider
      key={`${props.draftHash}:${props.locale}:${props.principal}`}
      compiled={props.schema}
      initialValues={props.initialValues}
      idFactory={seededIdFactory(props.draftHash)}
      overlay={access.overlay}
      {...(access.maskedDisplay === undefined ? {} : { maskedDisplay: access.maskedDisplay })}
      showErrors="touched"
      valueDisplay={copy.form.display}
    >
      <StrictSurface
        locale={props.locale}
        stale={props.stale}
        fields={props.schema.fields}
        onValueChange={props.onValueChange}
      >
        {props.children}
      </StrictSurface>
    </FormProvider>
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
  return (
    <div
      data-studio-preview={props.stale ? 'stale' : 'strict'}
      data-preview-stale={props.stale ? 'true' : undefined}
      lang={attributes.lang}
      dir={attributes.dir}
    >
      {props.stale ? <p className="ax-preview-stale-note">{copy.preview.staleNotice}</p> : null}
      <PreviewSummary />
      <LayoutTree fields={props.fields} locale={props.locale} onValueChange={props.onValueChange} />
      {props.children}
    </div>
  );
}

/** The record's evaluated headline, so an author sees whether the draft is submittable. */
function PreviewSummary(): ReactElement {
  const summary = useFormState();
  const copy = useStudioCopy();
  return (
    <p aria-live="polite" data-preview-ready={summary.verdict === 'SUBMIT'}>
      {summary.verdict === 'SUBMIT' ? copy.preview.ready : copy.preview.notReady} —{' '}
      {copy.preview.blockers(summary.blockers.length)}
    </p>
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
