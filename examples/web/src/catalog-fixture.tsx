import { FormProvider, seededIdFactory, useField, useFormatMessage } from '@azx-pbc/axiom-react';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import type { EvaluationEnv, OptionItem, OptionPage, WireValue } from '@azx-pbc/axiom-runtime';
import { FormCopyContext, RenderedForm, browserDefer, formCopy } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import { readArtifact } from '@azx-pbc/example-shared/fixtures';
import artifactJson from './fixtures/catalog.artifact.json';
import { LocaleShell } from './locale-shell';

/**
 * The catalog fixture: a host-loaded measure catalog of five hundred entries the reader searches.
 *
 * A Home Energy Assessment picker over a catalog outgrows one page, and paging asks the reader to
 * guess an offset. This page answers the field's `optionSource` from a local catalog, so the
 * browser lane can prove the search end to end: one request per settled text, a narrowed page,
 * the chosen measure surviving a further search, and a form whose record never becomes the text
 * the reader typed. It is a fixture of the example, reached with `?fixture=catalog`: no API, no
 * draft and no starting record.
 */

const artifact = readArtifact(artifactJson, 'catalog.artifact.json');

/** Every field is writable; this fixture exercises the picker, not authorisation. */
const ACCESS = [{ fieldId: 'f_measure', access: 'read_write' as const }];
const VALUES: Readonly<Record<string, WireValue>> = {};
const CONTEXT: Readonly<Record<string, unknown>> = {};
const ENV: EvaluationEnv = { recordDate: '2026-09-01' };

/** How many measures the catalog holds: more than a reader will page through by hand. */
const CATALOG_SIZE = 500;

/** The trades a measure belongs to, so a search has words to find beyond the number. */
const TRADES = [
  'Loft insulation',
  'Cavity wall insulation',
  'Heat pump',
  'Solar panels',
  'Smart thermostat',
  'Draught proofing',
  'Hot water cylinder',
  'Underfloor heating',
] as const;

/**
 * The catalog this page serves.
 *
 * It is generated rather than committed: the point is a domain too long to page by eye, and a
 * hand-written list of five hundred rows would be five hundred rows nobody reads.
 */
const MEASURES: readonly OptionItem[] = Array.from({ length: CATALOG_SIZE }, (_, index) => {
  const number = String(index + 1).padStart(3, '0');
  const trade = TRADES[index % TRADES.length] ?? 'Measure';
  return { value: `measure_${number}`, labelKey: `${trade} ${number}` };
});

/**
 * The host's answer for one page of the catalog.
 *
 * The query is the reader's text, so the page is the measures whose label contains it; the
 * cursor is the offset into that filtered list, which is what makes a second page of a search
 * the next matches of the same text.
 */
const catalogLoader: OptionLoader = async (request): Promise<OptionPage> => {
  const needle = request.query.toLowerCase();
  const matches = MEASURES.filter((item) => item.labelKey.toLowerCase().includes(needle));
  const from = request.cursor === null ? 0 : Number(request.cursor);
  const items = matches.slice(from, from + request.pageSize);
  const next = from + items.length;
  return { items, nextCursor: next >= matches.length ? null : String(next) };
};

export function CatalogFixture(): ReactElement {
  return (
    <FormCopyContext.Provider value={formCopy('en')}>
      <FormProvider
        compiled={artifact}
        initialValues={VALUES}
        access={ACCESS}
        idFactory={seededIdFactory(artifact.schemaId)}
        showErrors="touched"
        context={CONTEXT}
        env={ENV}
        optionSources={{ catalog: catalogLoader }}
        defer={browserDefer}
      >
        <LocaleShell locale="en">
          <form
            onSubmit={(event) => {
              event.preventDefault();
            }}
          >
            <CatalogFixtureBody />
          </form>
        </LocaleShell>
      </FormProvider>
    </FormCopyContext.Provider>
  );
}

function CatalogFixtureBody(): ReactElement {
  const translate = useFormatMessage('en');
  const field = useField('f_measure');
  return (
    <>
      <h1>{translate('catalog.title')}</h1>
      <p data-fixture-intro="">
        {String(CATALOG_SIZE)} measures are hosted here, so the picker searches instead of asking
        the reader to page.
      </p>
      <RenderedForm fields={artifact.fields} translate={translate} />
      {/* The record's own answer, so a journey can state what the form holds while the reader is
          searching for something else. A search is not a value and never reaches this line. */}
      <p role="status" data-committed-measure={typeof field.value === 'string' ? field.value : ''}>
        {typeof field.value === 'string' ? field.value : 'none'}
      </p>
    </>
  );
}
