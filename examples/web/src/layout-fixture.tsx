import {
  FormProvider,
  seededIdFactory,
  useFormState,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type { AccessOverlay, EvaluationEnv, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useMemo, useState } from 'react';
import { FormCopyContext, formCopy, RenderedForm } from '@azx-pbc/axiom-web';
import layoutArtifact from './fixtures/layout-fixture.artifact.json';
import { readArtifact } from '@azx-pbc/example-shared/fixtures';
import { LocaleShell } from './locale-shell';

/**
 * The layout fixture: one compiled artifact with an RTL locale, a long locale and text no font
 * can break, so a browser can measure what a phone user actually gets.
 *
 * This is a fixture of the example application, not a product screen. It exists because a
 * jsdom test can prove a relation or an attribute but cannot measure a width, and the layout
 * rules this page exercises — a mirrored column, a wrapping 2,000-character help text, a
 * 200-character label, an identifier with no space, a select whose longest option is longer
 * than the phone, a record row and a 44-pixel target — are only true if a real layout engine
 * says so.
 */

const artifact = readArtifact(layoutArtifact, 'layout-fixture.artifact.json');

/** Every field is writable except the reference, which is the read-only value a page shows. */
const ACCESS: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [{ kind: 'exact', match: 'f_identifier', access: 'read_only' }],
};

/** The identifier is deliberately unbroken: a `word-break` failure widens the page, not the box. */
const IDENTIFIER =
  'urn:axiom:reference:2026:09:01:site:000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000:revision:000000000000000000000000000000000000000000000000000000000000000001';

/** A starting record with two rows: the natural keys are short, the notes are not. */
const VALUES = {
  f_long_label: 'Short answer',
  f_identifier: IDENTIFIER,
  f_amount: { minor: '123456789', currency: 'AUD', scale: 2 },
  f_count: 3,
  f_choice: 'standard',
  f_rows: [
    {
      f_row_id: 'kitchen',
      f_row_note:
        'kitchen-reference-with-no-spaces-000000000000000000000000000000000000000000000000000000',
    },
    {
      f_row_id: 'garage',
      f_row_note:
        'garage-reference-with-no-spaces-0000000000000000000000000000000000000000000000000000000',
    },
  ],
} satisfies Readonly<Record<string, WireValue>>;

const LOCALES = ['en', 'ar', 'de'] as const;
const CONTEXT: Readonly<Record<string, unknown>> = {};
const ENV: EvaluationEnv = { recordDate: '2026-09-01' };

export function LayoutFixture(): ReactElement {
  const [locale, setLocale] = useState<string>('en');
  const [submitted, setSubmitted] = useState(false);
  const copy = useMemo(() => formCopy(locale), [locale]);
  return (
    <main>
      <FormCopyContext.Provider value={copy}>
        <FormProvider
          compiled={artifact}
          initialValues={VALUES}
          idFactory={seededIdFactory(artifact.schemaId)}
          overlay={ACCESS}
          valueDisplay={copy.display}
          showErrors="touched"
          context={CONTEXT}
          env={ENV}
        >
          <LocaleShell locale={locale}>
            <nav aria-label="Language">
              {LOCALES.map((option) => (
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
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setSubmitted(true);
              }}
            >
              <LayoutFixtureBody locale={locale} />
              <button type="submit" data-fixture-submit="">
                Submit
              </button>
              {submitted ? (
                <p role="status" data-fixture-submitted="">
                  Submitted
                </p>
              ) : null}
            </form>
          </LocaleShell>
        </FormProvider>
      </FormCopyContext.Provider>
    </main>
  );
}

function LayoutFixtureBody({ locale }: { readonly locale: string }): ReactElement {
  const translate = useFormatMessage(locale);
  const summary = useFormState();
  const truncated = translate('fixture.truncated');
  return (
    <>
      <h1>{translate('fixture.title')}</h1>
      <p data-fixture-intro="">{translate('fixture.intro')}</p>
      {/* A host may shorten a reference to one line. The full text stays in `title`; an
          ellipsis without it would be a value the screen reader never hears. */}
      <p className="axiom-truncate" data-fixture-truncated="" title={truncated}>
        {truncated}
      </p>
      {/* The plural branch is chosen by the artifact's own CLDR registry, not by the device. */}
      <p data-fixture-plural="">{translate('fixture.plural', { count: 3 })}</p>
      <p role="status" data-fixture-verdict={summary.verdict}>
        {summary.verdict}
      </p>
      <RenderedForm fields={artifact.fields} translate={translate} />
    </>
  );
}
