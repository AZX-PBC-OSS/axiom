import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { lookupRates } from './lookup-rates.js';
import { multiColumnRequest } from './multi-column-request.js';
import { multiLocaleFeedback } from './multi-locale-feedback.js';
import { offlineAssessment } from './offline-assessment.js';
import { timeWindowBooking } from './time-window-booking.js';
import { siteAudit } from './site-audit.js';

/**
 * The documents the studio opens.
 *
 * Each one states a form shape rather than a client's workflow — a booking window, a request with
 * an approval, an assessment captured offline, a survey — so an adopting team reads their own
 * domain in their own terms. They live here, not in the builder package: a starter template
 * shipped to every host would be one client's vocabulary.
 *
 * The `id` is the fixture's identity in the studio and the file it is named after; the documents
 * are capability-named for the same reason.
 */
/**
 * One fixture the studio offers.
 *
 * The identifier is the fixture's identity and the key its label is read by: the words a reader
 * sees are the host catalogue's (`copy.ts`), so the page's fixture navigation follows the selected
 * locale exactly as the artifact's own labels do. A fixture states no English name here, because
 * a second spelling of the same label is a second authority.
 */
export interface StudioFixture {
  readonly id:
    | 'time_window_booking'
    | 'multi_column_request'
    | 'offline_assessment'
    | 'multi_locale_feedback'
    | 'lookup_rates'
    | 'site_audit';
  readonly document: AuthoringDocument;
}

/** Every fixture the studio offers, in the order its picker lists them. */
export const STUDIO_FIXTURES: readonly StudioFixture[] = [
  { id: 'time_window_booking', document: timeWindowBooking },
  { id: 'multi_column_request', document: multiColumnRequest },
  { id: 'offline_assessment', document: offlineAssessment },
  { id: 'multi_locale_feedback', document: multiLocaleFeedback },
  { id: 'lookup_rates', document: lookupRates },
];

/**
 * The layout specimens, beside the domain fixtures.
 *
 * They are deliberately not part of `STUDIO_FIXTURES`: those five are the adoption story a
 * journey drives, while this one exists for the shell's own measurements — twenty questions at
 * 40px are the width and height proof, not a client's process.
 */
export const STUDIO_LAYOUT_FIXTURES: readonly StudioFixture[] = [
  { id: 'site_audit', document: siteAudit },
];

/** Every document the fixture picker offers. */
export const ALL_STUDIO_FIXTURES: readonly StudioFixture[] = [
  ...STUDIO_FIXTURES,
  ...STUDIO_LAYOUT_FIXTURES,
];
