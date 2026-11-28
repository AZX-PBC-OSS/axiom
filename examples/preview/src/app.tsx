import {
  FormProvider,
  useDirection,
  useForm,
  useFormState,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import { ErrorSummary, FormCopyContext, formCopy, RenderedForm } from '@azx-pbc/axiom-web';
import type { ReactElement, ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import type { PreviewDocument, SubmitAnswer } from './protocol';
import { readSubmitAnswer } from './protocol';

/**
 * The preview page: one draft, one session, one submit.
 *
 * It is deliberately the shape a host would write — a provider over a compiled artifact, the
 * shared renderer, an error summary and a submit — with three development-aid decisions: the
 * starting record is empty, every field is writable, and the submit report is evaluated and
 * printed by the server that compiled the draft.
 */
export function PreviewApp({ document }: { readonly document: PreviewDocument }): ReactElement {
  const artifact = document.artifact;
  const locales = artifact.locales ?? [];
  const [locale, setLocale] = useState<string | undefined>(artifact.defaultLocale ?? locales[0]);
  const copy = useMemo(() => formCopy(locale), [locale]);
  return (
    <main>
      <FormCopyContext.Provider value={copy}>
        <FormProvider
          compiled={artifact}
          initialValues={{}}
          access={document.access}
          valueDisplay={copy.display}
          showErrors="touched"
        >
          <header>
            <p role="note" data-dev-aid="">
              <strong>Development aid.</strong> This page renders one draft and saves nothing. It
              runs on your machine and accepts any answer you type.
            </p>
            <Title document={document} locale={locale} />
            <p data-document-path="" dir="ltr">
              {document.documentPath}
            </p>
          </header>
          <LocaleShell locale={locale}>
            {locales.length <= 1 ? null : (
              <nav aria-label="Language">
                {locales.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={option === locale}
                    onClick={() => setLocale(option)}
                  >
                    {option}
                  </button>
                ))}
              </nav>
            )}
            <SubmitPanel fields={artifact.fields} locale={locale} />
          </LocaleShell>
        </FormProvider>
      </FormCopyContext.Provider>
    </main>
  );
}

/** The artifact's own title, in the locale the page is painting. */
function Title({
  document,
  locale,
}: {
  readonly document: PreviewDocument;
  readonly locale: string | undefined;
}): ReactElement {
  const format = useFormatMessage(locale);
  const { artifact } = document;
  return <h1>{artifact.titleKey === undefined ? artifact.schemaId : format(artifact.titleKey)}</h1>;
}

/** The page's direction and language, both page facts the library deliberately does not set. */
function LocaleShell({
  locale,
  children,
}: {
  readonly locale: string | undefined;
  readonly children: ReactNode;
}): ReactElement {
  const direction = useDirection(locale);
  // One draft, one locale, one page: the root can take the direction so the scrollbar and the
  // host's own chrome mirror too. `lang` stays on the container, where the draft's text lives.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute('dir');
    root.setAttribute('dir', direction);
    return () => {
      if (previous === null) root.removeAttribute('dir');
      else root.setAttribute('dir', previous);
    };
  }, [direction]);
  return (
    <div lang={locale} dir={direction} data-locale={locale ?? ''}>
      {children}
    </div>
  );
}

/** The form body, the submit action and the report it produces. */
function SubmitPanel({
  fields,
  locale,
}: {
  readonly fields: PreviewDocument['artifact']['fields'];
  readonly locale: string | undefined;
}): ReactElement {
  const translate = useFormatMessage(locale);
  const form = useForm();
  const summary = useFormState();
  const [answer, setAnswer] = useState<SubmitAnswer | undefined>(undefined);
  const [requestFailure, setRequestFailure] = useState<string | undefined>(undefined);
  const submit = (): void => {
    setAnswer(undefined);
    setRequestFailure(undefined);
    void form
      .handleSubmit(async (values) => {
        const response = await fetch('/submit', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ values }),
        });
        const body: unknown = await response.json();
        setAnswer(readSubmitAnswer(body));
      })
      .catch(() => {
        setRequestFailure(
          'The preview server did not answer. Check that it is still running, then submit again.',
        );
      });
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <ErrorSummary fields={fields} translate={translate} />
      <RenderedForm fields={fields} translate={translate} />
      <button type="submit" disabled={summary.isSubmitting}>
        Submit
      </button>
      {requestFailure === undefined ? null : <p role="alert">{requestFailure}</p>}
      {answer === undefined ? null : <Report answer={answer} />}
    </form>
  );
}

/** The verdict the server decided, in a sentence, and the canonical report it printed. */
function Report({ answer }: { readonly answer: SubmitAnswer }): ReactElement {
  if (answer.kind === 'refused') {
    return (
      <section aria-labelledby="report-title" data-report="refused">
        <h2 id="report-title">What the server decided</h2>
        <p role="alert">{answer.detail}</p>
      </section>
    );
  }
  return (
    <section aria-labelledby="report-title" data-report="ok">
      <h2 id="report-title">What the server decided</h2>
      <p role="status" data-verdict={answer.verdict}>
        {verdictSentence(answer.verdict)}
      </p>
      <pre data-testid="preview-report">{answer.report}</pre>
      <p>The same canonical report was printed in the terminal running the preview.</p>
    </section>
  );
}

/** The checks' verdict as a sentence, with the report below carrying the token itself. */
function verdictSentence(verdict: string): string {
  if (verdict === 'PASS') return 'The checks passed.';
  if (verdict === 'FAIL') return 'The checks did not pass.';
  return 'The checks could not all be decided.';
}
