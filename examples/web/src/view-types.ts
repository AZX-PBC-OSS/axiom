import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';
import type { EvaluationBase } from './form-support';

/** Every view the workspace offers, in the order the tab list paints them. */
export const TAB_ORDER = [
  'form',
  'capabilities',
  'schema',
  'rules',
  'validation',
  'report',
  'access',
  'builder',
  'records',
] as const;

export type TabId = (typeof TAB_ORDER)[number];

/** The tab's visible label. */
export const TAB_LABELS: Readonly<Record<TabId, string>> = {
  form: 'Form',
  capabilities: 'Capabilities',
  schema: 'Schema',
  rules: 'Rules',
  validation: 'Validation',
  report: 'Report',
  access: 'Access',
  builder: 'Builder',
  records: 'Records',
};

/** Which authority produced the report on screen. */
export type ReportOrigin = 'server' | 'offline';

/**
 * Why a device-sealed offline receipt exists:
 * - `'queued'`: a submission did not reach the server (or ran offline with an API) and waits for retry;
 * - `'local-only'`: saved on this device while the browser cannot queue automatic sending;
 * - `'simulated'`: the reader explicitly chose Simulate offline, so the record is never queued.
 */
export type OfflineReceiptMode = 'queued' | 'local-only' | 'simulated';

/** One sealed report, with the authority that produced it. */
export interface ShownReport {
  readonly origin: ReportOrigin;
  readonly offlineMode?: OfflineReceiptMode;
  /** Whether the submitted answers were persisted to browser draft storage. */
  readonly draftPersisted?: boolean;
  /** The principal under which the receipt was sealed, when known. */
  readonly principal?: string;
  /** The submission intent's idempotency key, carried so a queued receipt keeps its retry identity. */
  readonly clientId?: string;
  readonly text: string;
  /** When the record was recorded: the server's submission time, or the device's seal time. */
  readonly recordedAt: string;
  /**
   * The short reference a person quotes. The server's own record id (`rec_N`), or the first
   * eight characters of the report digest when a device sealed the record with no server id.
   */
  readonly recordId: string;
}

/** The session a view describes: the admitted fixture and the evaluation it runs under. */
export interface SessionFacts extends EvaluationBase {
  readonly fixture: AdmittedFixture;
  readonly locale: string | undefined;
  readonly principal: string;
  /** Whether this page is served by an API (as opposed to a static build). */
  readonly online: boolean;
}
