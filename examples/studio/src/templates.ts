import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { readDocument } from '@azx-pbc/axiom-builder';
import { assertNever } from '@azx-pbc/axiom-runtime';
import { offlineAssessment } from './fixtures/offline-assessment.js';
import { multiLocaleFeedback } from './fixtures/multi-locale-feedback.js';
import { timeWindowBooking } from './fixtures/time-window-booking.js';
import type { TemplateId } from './template-id.js';

/**
 * The documents the gallery offers on a first open.
 *
 * A template is not a new document format and not a starter the builder ships: each one is a
 * fixture this repository already proves. Three are the studio's own completed fixtures; three are
 * the authored `schema.json` of the business-process corpus, read through the builder's own
 * `readDocument` door so the gallery holds the same `AuthoringDocument` the editor edits.
 *
 * The set is deliberately a form shape per row — an intake, a site visit with evidence, a priced
 * quote, a feedback survey whose low score opens a comment, a booking window, and a questionnaire
 * whose answer reveals a second branch — so an adopting team reads its own process in its own
 * terms. Each card opens in the editor with its rules listed, which is what makes the gallery an
 * entry to the authoring surface rather than a brochure.
 */

/** One offered document, named by the capability it states. */
export type { TemplateId } from './template-id.js';

/** One gallery entry: the fixture document and the identity its copy is keyed by. */
export interface StudioTemplate {
  readonly id: TemplateId;
  readonly document: AuthoringDocument;
}

/** One corpus document the gallery could not offer, stated as a refusal rather than a throw. */
export interface StudioTemplateIssue {
  /** The corpus directory the gallery looked in, so the row names the failing file. */
  readonly fixture: string;
  /** The refusal code, or the gallery's own code when the bytes never reached the reader. */
  readonly code: string;
  /** The document path the refusal named, or the fixture path when nothing parsed. */
  readonly path: string;
}

/** A gallery row that loaded, or the reason its slot stays empty. */
export type StudioTemplateEntry =
  | { readonly kind: 'template'; readonly template: StudioTemplate }
  | { readonly kind: 'issue'; readonly issue: StudioTemplateIssue };

/**
 * The authored corpus documents, as raw text.
 *
 * `?raw` keeps the bytes the compiler and CLI read; `readDocument` then narrows them, so the
 * gallery never asserts the shape of a value it did not build. The glob is eager because a
 * gallery is a first paint, not a route a person navigates into later. A missing entry is not
 * an error here: `corpusOutcome` states it, so the gallery can list it beside the rows that
 * did load instead of throwing to a white screen.
 */
const AUTHORED = import.meta.glob(
  '../../../spec/corpus/business-process/{intake-request,quote-lines,branching-form}/schema.json',
  { eager: true, query: '?raw', import: 'default' },
) as Readonly<Record<string, string>>;

/** One authored corpus document, or the reason its gallery slot stays empty. */
export function corpusOutcome(
  fixture: string,
):
  | { readonly kind: 'ok'; readonly document: AuthoringDocument }
  | { readonly kind: 'refused'; readonly issue: StudioTemplateIssue } {
  const match = Object.entries(AUTHORED).find(([path]) => path.includes(`/${fixture}/`));
  if (match === undefined) {
    return {
      kind: 'refused',
      issue: { fixture, code: 'TEMPLATE_MISSING', path: `$/${fixture}` },
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    return {
      kind: 'refused',
      issue: { fixture, code: 'TEMPLATE_NOT_JSON', path: `$/${fixture}` },
    };
  }
  const read = readDocument(parsed);
  if (!read.ok) {
    return {
      kind: 'refused',
      issue: { fixture, code: read.refusal.code, path: read.refusal.path },
    };
  }
  return { kind: 'ok', document: read.document };
}

/** One gallery row by its template id: the document, or the reason its slot stays empty. */
function templateEntry(id: TemplateId): StudioTemplateEntry {
  switch (id) {
    case 'intake_request': {
      const outcome = corpusOutcome('intake-request');
      if (outcome.kind === 'refused') return { kind: 'issue', issue: outcome.issue };
      return { kind: 'template', template: { id, document: outcome.document } };
    }
    case 'site_visit':
      return { kind: 'template', template: { id, document: offlineAssessment } };
    case 'quote_lines': {
      const outcome = corpusOutcome('quote-lines');
      if (outcome.kind === 'refused') return { kind: 'issue', issue: outcome.issue };
      return { kind: 'template', template: { id, document: outcome.document } };
    }
    case 'feedback_survey':
      return { kind: 'template', template: { id, document: multiLocaleFeedback } };
    case 'time_window_booking':
      return { kind: 'template', template: { id, document: timeWindowBooking } };
    case 'branching_questionnaire': {
      const outcome = corpusOutcome('branching-form');
      if (outcome.kind === 'refused') return { kind: 'issue', issue: outcome.issue };
      return { kind: 'template', template: { id, document: outcome.document } };
    }
    default:
      return assertNever(id);
  }
}

/** Every gallery row in the order the gallery lists them, loaded or refused. */
const TEMPLATE_ORDER: readonly TemplateId[] = [
  'intake_request',
  'site_visit',
  'quote_lines',
  'feedback_survey',
  'time_window_booking',
  'branching_questionnaire',
];
const STUDIO_TEMPLATE_ENTRIES: readonly StudioTemplateEntry[] = TEMPLATE_ORDER.map(templateEntry);

/** Every document the gallery offers, in the order it lists them. */
export const STUDIO_TEMPLATES: readonly StudioTemplate[] = STUDIO_TEMPLATE_ENTRIES.filter(
  (entry): entry is { readonly kind: 'template'; readonly template: StudioTemplate } =>
    entry.kind === 'template',
).map((entry) => entry.template);

/** Every corpus row the gallery could not offer, in the order the gallery lists them. */
export const STUDIO_TEMPLATE_ISSUES: readonly StudioTemplateIssue[] =
  STUDIO_TEMPLATE_ENTRIES.filter(
    (entry): entry is { readonly kind: 'issue'; readonly issue: StudioTemplateIssue } =>
      entry.kind === 'issue',
  ).map((entry) => entry.issue);
