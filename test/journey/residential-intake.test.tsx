// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  FormProvider,
  seededIdFactory,
  useAsyncOptions,
  useForm,
  useFormState,
} from '@azx-pbc/axiom-react';
import type { FormHandle, OptionLoader, OptionRequest } from '@azx-pbc/axiom-react';
import {
  accessFor,
  artifactBehaviour,
  canonicalizeRestricted,
  describeFormState,
  evaluateSubmission,
  isRecord,
  projectAccessEntries,
  resolveOverlay,
  sameWireValue,
  sha256Hex,
  signatureBinding,
  toWireValue,
  utf8BytesOf,
  verifySignature,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  AccessOverlay,
  CapturedSignature,
  CompiledField,
  CompiledSchema,
  CoveredValue,
  EvaluationReport,
  OptionItem,
  OptionPage,
  StoredSignature,
  TimeslotValue,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { readSealedReport, verifyArtifactHash } from '@azx-pbc/axiom-runtime/cache';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import { HostActionsContext, RenderedForm, formCopy, rangeLabel, slotOf } from '@azx-pbc/axiom-web';
import type { ControlComponentProps, HostActions } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * Full-featured residential intake end-to-end journey through the published doors:
 * native `address`, repeating household `array` rows with natural keys, computed income `money`
 * totals, `media_ref` upload with `accept` and byte bounds, `signature_ref` consent attestation
 * covering applicant/income/wording targets, and a host-backed availability slot.
 */

const ID_PREFIX = 'residential-intake';
const RECORD_DATE = '2026-07-01';
const SIGNED_AT = '2026-07-01T15:00:00.000Z';
const SAMPLE_SHA256 = 'a'.repeat(64);

const DOCUMENT_TEXT = readFileSync(
  resolve(import.meta.dirname, '../../examples/schemas/residential-intake.json'),
  'utf8',
);

function compileTarget(target: 'client' | 'server'): CompiledSchema {
  const result = compile(DOCUMENT_TEXT, { target });
  if (!result.ok) {
    throw new Error(
      `residential-intake failed to compile (${target}): ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

const CLIENT_SCHEMA = compileTarget('client');
const SERVER_SCHEMA = compileTarget('server');

function translate(key: string): string {
  const catalogue = CLIENT_SCHEMA.messages;
  if (catalogue === undefined || !Object.hasOwn(catalogue, key)) return key;
  return formatCatalogueMessage(CLIENT_SCHEMA, key, 'en');
}

const INTAKE_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

function allFieldRefs(fields: readonly CompiledField[]): readonly { readonly fieldId: string }[] {
  const refs: { readonly fieldId: string }[] = [];
  for (const field of fields) {
    refs.push({ fieldId: field.fieldId });
    if (field.fields !== undefined) {
      refs.push(...allFieldRefs(field.fields));
    }
  }
  return refs;
}

function accessEntriesFor(
  compiled: CompiledSchema,
  overlay: AccessOverlay,
): readonly AccessEntry[] {
  const resolved = resolveOverlay(compiled.fields, overlay);
  return projectAccessEntries(resolved, allFieldRefs(compiled.fields), new Set());
}

function findField(fields: readonly CompiledField[], fieldId: string): CompiledField | undefined {
  for (const field of fields) {
    if (field.fieldId === fieldId) return field;
    if (field.fields !== undefined) {
      const nested = findField(field.fields, fieldId);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

function makeTimeslot(slotId: string, localDate: string, startHour: number): TimeslotValue {
  const pad = (hour: number): string => String(hour).padStart(2, '0');
  return {
    slotId,
    localDate,
    start: `${localDate}T${pad(startHour)}:00:00.000Z`,
    end: `${localDate}T${pad(startHour + 2)}:00:00.000Z`,
  };
}

function makeMediaRef(id: string, mime: string, byteSize: number): WireRecord {
  return {
    id,
    sha256: SAMPLE_SHA256,
    mime,
    byteSize,
    tags: ['income_proof'],
    status: 'CAPTURED',
  };
}

interface AvailabilityRequestLog {
  readonly postalCode: string | undefined;
  readonly preferredDate: string | undefined;
  readonly cursor: string | null;
}

type SignerOutcome =
  | { readonly ok: true; readonly signature: WireRecord; readonly capture: CapturedSignature }
  | { readonly ok: false; readonly fieldId: string; readonly detail: string };

interface AcceptedIntake {
  readonly values: Readonly<Record<string, unknown>>;
  readonly report: EvaluationReport;
  readonly verdict: string;
  readonly signature: StoredSignature;
}

type SubmitOutcome =
  | { readonly ok: true; readonly receiptId: string }
  | { readonly ok: false; readonly code: string; readonly detail: string };

function postalCodeOf(address: WireValue | undefined): string | undefined {
  if (!isRecord(address)) return undefined;
  return typeof address['postalCode'] === 'string' ? address['postalCode'] : undefined;
}

/**
 * External host boundary double: owns availability lookup, media picker responses,
 * strict signature capture, and server-side `evaluateSubmission` verification.
 */
function createIntakeHost(mediaQueue: readonly WireRecord[] = []): {
  readonly availabilityRequests: AvailabilityRequestLog[];
  readonly mediaRequests: {
    readonly fieldId: string;
    readonly accept?: readonly string[];
    readonly minBytes?: number;
    readonly maxBytes?: number;
  }[];
  readonly captureRefusals: { readonly fieldId: string; readonly detail: string }[];
  readonly latestCaptures: ReadonlyMap<string, CapturedSignature>;
  readonly accepted: AcceptedIntake[];
  readonly offeredDomainFor: (postalCode: string, preferredDate: string) => readonly OptionItem[];
  readonly loadAvailability: OptionLoader;
  readonly nextMedia: (
    fieldId: string,
    request?: {
      readonly accept?: readonly string[];
      readonly minBytes?: number;
      readonly maxBytes?: number;
    },
  ) => Promise<WireRecord | undefined>;
  readonly captureConsent: (
    fieldId: string,
    values: Readonly<Record<string, WireValue>>,
  ) => Promise<SignerOutcome>;
  readonly submitIntake: (values: Readonly<Record<string, unknown>>) => Promise<SubmitOutcome>;
} {
  const availabilityRequests: AvailabilityRequestLog[] = [];
  const mediaRequests: {
    readonly fieldId: string;
    readonly accept?: readonly string[];
    readonly minBytes?: number;
    readonly maxBytes?: number;
  }[] = [];
  const captureRefusals: { readonly fieldId: string; readonly detail: string }[] = [];
  const latestCaptures = new Map<string, CapturedSignature>();
  const accepted: AcceptedIntake[] = [];
  const queuedMedia = [...mediaQueue];
  let signatureSequence = 0;

  const slotPages = (
    postalCode: string,
    preferredDate: string,
  ): readonly {
    readonly cursor: string | null;
    readonly items: readonly OptionItem[];
    readonly nextCursor: string | null;
  }[] => {
    const prefix = postalCode.slice(0, 5);
    return [
      {
        cursor: null,
        items: [
          {
            value: makeTimeslot(`slot_${prefix}_${preferredDate}_09`, preferredDate, 9),
            labelKey: '',
            available: false,
            unavailableMessageKey: 'slot.taken',
          },
          {
            value: makeTimeslot(`slot_${prefix}_${preferredDate}_11`, preferredDate, 11),
            labelKey: '',
          },
        ],
        nextCursor: `${prefix}_${preferredDate}_p2`,
      },
      {
        cursor: `${prefix}_${preferredDate}_p2`,
        items: [
          {
            value: makeTimeslot(`slot_${prefix}_${preferredDate}_14`, preferredDate, 14),
            labelKey: '',
          },
        ],
        nextCursor: null,
      },
    ];
  };

  const offeredDomainFor = (postalCode: string, preferredDate: string): readonly OptionItem[] =>
    slotPages(postalCode, preferredDate).flatMap((page) =>
      page.items.filter((item) => item.available !== false),
    );

  const loadAvailability: OptionLoader = async (request: OptionRequest): Promise<OptionPage> => {
    const postalCode = postalCodeOf(request.dependsOn['f_service_address']);
    const rawDate = request.dependsOn['f_preferred_date'];
    const preferredDate = typeof rawDate === 'string' ? rawDate : undefined;
    availabilityRequests.push({ postalCode, preferredDate, cursor: request.cursor });
    if (postalCode === undefined || preferredDate === undefined) {
      return { items: [], nextCursor: null };
    }
    const page = slotPages(postalCode, preferredDate).find(
      (entry) => entry.cursor === request.cursor,
    );
    if (page === undefined) return { items: [], nextCursor: null };
    return { items: page.items, nextCursor: page.nextCursor };
  };

  const nextMedia = async (
    fieldId: string,
    request?: {
      readonly accept?: readonly string[];
      readonly minBytes?: number;
      readonly maxBytes?: number;
    },
  ): Promise<WireRecord | undefined> => {
    mediaRequests.push({
      fieldId,
      ...(request?.accept === undefined ? {} : { accept: request.accept }),
      ...(request?.minBytes === undefined ? {} : { minBytes: request.minBytes }),
      ...(request?.maxBytes === undefined ? {} : { maxBytes: request.maxBytes }),
    });
    return queuedMedia.shift();
  };

  const captureConsent = async (
    fieldId: string,
    values: Readonly<Record<string, WireValue>>,
  ): Promise<SignerOutcome> => {
    const declaration = findField(SERVER_SCHEMA.fields, fieldId);
    if (declaration?.covers === undefined || declaration.covers.length === 0) {
      const detail = `${fieldId} declares no signature coverage`;
      captureRefusals.push({ fieldId, detail });
      return { ok: false, fieldId, detail };
    }

    const resolved = resolveOverlay(SERVER_SCHEMA.fields, INTAKE_OVERLAY);
    const state = describeFormState(
      SERVER_SCHEMA,
      { values, overlay: INTAKE_OVERLAY },
      { tier: 'server', recordDate: RECORD_DATE },
    );
    const byField = new Map(state.fields.map((entry) => [entry.fieldId, entry]));

    const covered: CoveredValue[] = [];
    for (const targetId of declaration.covers) {
      const access = accessFor(resolved, { fieldId: targetId }, new Set());
      if (access !== 'read_write' && access !== 'read_only') {
        const detail = `Covered target ${targetId} is withheld.`;
        captureRefusals.push({ fieldId: targetId, detail });
        return { ok: false, fieldId: targetId, detail };
      }
      const fieldState = byField.get(targetId);
      if (fieldState !== undefined && !fieldState.visible) {
        const detail = `Covered target ${targetId} is hidden and cannot be dropped from coverage.`;
        captureRefusals.push({ fieldId: targetId, detail });
        return { ok: false, fieldId: targetId, detail };
      }
      const value = values[targetId];
      if (value === undefined || value === null) {
        const detail = `Covered target ${targetId} is absent; complete it before signing.`;
        captureRefusals.push({ fieldId: targetId, detail });
        return { ok: false, fieldId: targetId, detail };
      }
      covered.push({ target: { fieldId: targetId }, value });
    }

    signatureSequence += 1;
    const coveredTargets = covered.map((entry) => entry.target);
    const wireCoveredTargets: readonly WireRecord[] = covered.map((entry) => ({
      fieldId: entry.target.fieldId,
    }));
    const schemaVersion = SERVER_SCHEMA.schemaVersion;
    const dataHash = signatureBinding(covered, schemaVersion);
    const capture: CapturedSignature = {
      ref: { fieldId },
      signature: { coveredTargets, schemaVersion, dataHash },
    };
    latestCaptures.set(fieldId, capture);
    return {
      ok: true,
      capture,
      signature: {
        id: `sig_intake_${String(signatureSequence)}`,
        mediaRefId: `media_sig_${String(signatureSequence)}`,
        signerRole: 'APPLICANT',
        signedAt: SIGNED_AT,
        schemaVersion,
        coveredTargets: wireCoveredTargets,
        dataHash,
        status: 'SIGNED',
      },
    };
  };

  const submitIntake = async (
    values: Readonly<Record<string, unknown>>,
  ): Promise<SubmitOutcome> => {
    const entries = accessEntriesFor(SERVER_SCHEMA, INTAKE_OVERLAY);
    const addressValue = isRecord(values['f_service_address'])
      ? values['f_service_address']
      : undefined;
    const postalCode =
      addressValue !== undefined && typeof addressValue['postalCode'] === 'string'
        ? addressValue['postalCode']
        : undefined;
    const preferredDate =
      typeof values['f_preferred_date'] === 'string' ? values['f_preferred_date'] : undefined;
    const optionDomains =
      postalCode !== undefined && preferredDate !== undefined
        ? new Map<string, readonly OptionItem[]>([
            ['f_visit_slot', offeredDomainFor(postalCode, preferredDate)],
          ])
        : undefined;

    const outcome = evaluateSubmission(
      SERVER_SCHEMA,
      { values },
      { tier: 'server', accessVersion: INTAKE_OVERLAY.accessVersion, recordDate: RECORD_DATE },
      {},
      { kind: 'access', entries, signatures: [...latestCaptures.values()] },
      optionDomains === undefined ? {} : { optionDomains },
    );

    if (outcome.outcome === 'refused') {
      return {
        ok: false,
        code: outcome.refusal.code,
        detail: `${outcome.refusal.path}: ${outcome.refusal.detail}`,
      };
    }
    if (outcome.report.status !== 'PASS' || outcome.readiness.verdict !== 'SUBMIT') {
      return {
        ok: false,
        code: outcome.readiness.verdict,
        detail: `Submission was ${outcome.report.status} / ${outcome.readiness.verdict}`,
      };
    }
    const consentCapture = latestCaptures.get('f_consent_signature');
    if (consentCapture === undefined) {
      return { ok: false, code: 'MISSING_CAPTURE', detail: 'No consent signature captured' };
    }
    accepted.push({
      values,
      report: outcome.report,
      verdict: outcome.readiness.verdict,
      signature: consentCapture.signature,
    });
    return { ok: true, receiptId: `intake_${String(accepted.length)}` };
  };

  return {
    availabilityRequests,
    mediaRequests,
    captureRefusals,
    latestCaptures,
    accepted,
    offeredDomainFor,
    loadAvailability,
    nextMedia,
    captureConsent,
    submitIntake,
  };
}

/**
 * Custom paged `timeslot` control wired to `useAsyncOptions`, presenting unavailable
 * slots as disabled and exposing cursor paging via "Load more windows".
 */
function PagedTimeslotControl({
  controlId,
  field,
  value,
  setValue,
  required,
  disabled,
  readOnly,
  locale,
}: ControlComponentProps): ReactElement {
  const pages = useAsyncOptions(field.fieldId, field.rowKey);
  return (
    <div data-testid="visit-slot-picker">
      <div
        id={controlId}
        role="listbox"
        aria-label="Available visit slot"
        aria-required={required}
        aria-busy={pages.loading}
      >
        {pages.items.map((item) => {
          const parsed = slotOf(item.value);
          if (parsed === undefined) return null;
          const isUnavailable = item.available === false;
          const selected = value !== undefined && sameWireValue(item.value, value);
          const label = `${parsed.localDate} ${rangeLabel(parsed, locale)}`;
          return (
            <button
              key={parsed.value.slotId}
              type="button"
              role="option"
              aria-selected={selected}
              aria-disabled={isUnavailable || disabled || readOnly}
              data-slot-id={parsed.value.slotId}
              data-option-state={isUnavailable ? 'unavailable' : 'available'}
              onClick={() => {
                if (isUnavailable || disabled || readOnly) return;
                setValue(item.value);
              }}
            >
              <span>{label}</span>
              {isUnavailable ? <span> (Unavailable)</span> : null}
            </button>
          );
        })}
      </div>
      {pages.hasMore ? (
        <button type="button" onClick={pages.loadMore} disabled={pages.loading}>
          Load more windows
        </button>
      ) : null}
    </div>
  );
}

function IntakeSurface({
  host,
  onForm,
}: {
  readonly host: ReturnType<typeof createIntakeHost>;
  readonly onForm: (form: FormHandle) => void;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  useEffect(() => {
    onForm(form);
  }, [form, onForm]);

  const [submitError, setSubmitError] = useState<string | undefined>(undefined);
  const [receipt, setReceipt] = useState<string | undefined>(undefined);

  const actions = useMemo<HostActions>(
    () => ({
      captureMedia: (fieldId, request) => host.nextMedia(fieldId, request),
      captureSignature: async (fieldId) => {
        const declaration = findField(CLIENT_SCHEMA.fields, fieldId);
        if (declaration === undefined) return `Unknown signature field ${fieldId}.`;
        const outcome = await host.captureConsent(fieldId, form.getValues());
        if (!outcome.ok) return outcome.detail;
        const written = form.batch([
          {
            kind: 'value',
            ref: { fieldId },
            value: toWireValue(outcome.signature, '$.signature', wireDeclarationOf(declaration)),
            origin: 'system',
          },
        ]);
        return written.outcome === 'refused'
          ? 'The form refused the captured signature.'
          : undefined;
      },
    }),
    [form, host],
  );

  const handleSubmit = (): void => {
    setSubmitError(undefined);
    void form.handleSubmit(async (values) => {
      const outcome = await host.submitIntake(values);
      if (!outcome.ok) {
        setReceipt(undefined);
        setSubmitError(`${outcome.code}: ${outcome.detail}`);
        return;
      }
      setReceipt(outcome.receiptId);
    });
  };

  return (
    <HostActionsContext.Provider value={actions}>
      <RenderedForm
        fields={CLIENT_SCHEMA.fields}
        translate={translate}
        locale="en"
        components={{ timeslot: PagedTimeslotControl }}
      />
      <output data-testid="verdict">{summary.verdict}</output>
      <output data-testid="blocker-kinds">
        {summary.blockers.map((blocker) => blocker.kind).join(',')}
      </output>
      {submitError === undefined ? null : (
        <p role="alert" data-testid="submit-error">
          {submitError}
        </p>
      )}
      {receipt === undefined ? null : (
        <p role="status" data-testid="submit-receipt">
          {`Submitted ${receipt}`}
        </p>
      )}
      <button type="button" onClick={handleSubmit} disabled={summary.isSubmitting}>
        Submit application
      </button>
    </HostActionsContext.Provider>
  );
}

function mountIntake(
  host: ReturnType<typeof createIntakeHost>,
  options: {
    readonly initialValues?: Readonly<Record<string, WireValue>>;
    readonly showErrors?: 'always' | 'submit';
  } = {},
): { readonly getForm: () => FormHandle } {
  let current: FormHandle | undefined;
  const onForm = (form: FormHandle): void => {
    current = form;
  };
  render(
    <FormProvider
      compiled={CLIENT_SCHEMA}
      initialValues={options.initialValues ?? {}}
      overlay={INTAKE_OVERLAY}
      optionSources={{ visit_availability: host.loadAvailability }}
      idPrefix={ID_PREFIX}
      idFactory={seededIdFactory(ID_PREFIX)}
      showErrors={options.showErrors ?? 'submit'}
      env={{ recordDate: RECORD_DATE }}
    >
      <IntakeSurface host={host} onForm={onForm} />
    </FormProvider>,
  );
  return {
    getForm: () => {
      if (current === undefined) throw new Error('expected mounted FormHandle');
      return current;
    },
  };
}

function enter(element: HTMLElement, text: string): void {
  fireEvent.change(element, { target: { value: text } });
  fireEvent.blur(element);
}

function fillServiceAddress(address: {
  readonly line1: string;
  readonly line2?: string;
  readonly city: string;
  readonly region?: string;
  readonly postalCode: string;
  readonly country: string;
}): void {
  const group = screen.getByRole('group', { name: /^Service address/ });
  enter(within(group).getByLabelText(/^Line 1/), address.line1);
  if (address.line2 !== undefined) {
    enter(within(group).getByLabelText(/^Line 2/), address.line2);
  }
  enter(within(group).getByLabelText(/^City/), address.city);
  if (address.region !== undefined) {
    enter(within(group).getByLabelText(/^Region \/ state/), address.region);
  }
  enter(within(group).getByLabelText(/^Postal code/), address.postalCode);
  fireEvent.change(within(group).getByLabelText(/^Country/), {
    target: { value: address.country },
  });
  fireEvent.blur(within(group).getByLabelText(/^Country/));
}

function householdRows(): readonly HTMLElement[] {
  return within(screen.getByRole('group', { name: /^Household members/ })).getAllByRole('listitem');
}

function fillHouseholdRow(
  rowIndex: number,
  member: {
    readonly key: string;
    readonly name: string;
    readonly relationship: string;
    readonly monthlyIncome: string;
  },
): HTMLElement {
  const initialRow = householdRows()[rowIndex];
  if (initialRow === undefined) {
    throw new Error(`expected household row at index ${String(rowIndex)}`);
  }
  enter(within(initialRow).getByLabelText(/^Member key/), member.key);
  // Changing the natural key updates the row's binding identity and remounts the list item.
  const row = householdRows()[rowIndex];
  if (row === undefined) {
    throw new Error(`expected re-keyed household row at index ${String(rowIndex)}`);
  }
  expect(row.getAttribute('data-row')).toBe(member.key);
  enter(within(row).getByLabelText(/^Member name/), member.name);
  fireEvent.change(within(row).getByLabelText(/^Relationship/), {
    target: { value: member.relationship },
  });
  enter(within(row).getByLabelText(/^Monthly income/), member.monthlyIncome);
  return row;
}

describe('full-featured residential intake end-to-end journey', () => {
  const attachButtonLabel = formCopy('en').attachMedia();
  const signButtonLabel = formCopy('en').captureSignature('Consent signature');

  it('compiles client and server artifacts with zero diagnostics and matching behaviorHash', () => {
    const client = compile(DOCUMENT_TEXT, { target: 'client' });
    const server = compile(DOCUMENT_TEXT, { target: 'server' });

    expect(client.ok).toBe(true);
    expect(server.ok).toBe(true);
    if (!client.ok) throw new Error(JSON.stringify(client.diagnostics));
    if (!server.ok) throw new Error(JSON.stringify(server.diagnostics));

    expect(client.schema.schemaId).toBe('residential_intake');
    expect(server.schema.schemaId).toBe('residential_intake');
    expect(artifactBehaviour(client.schema).behaviorHash).toBe(
      artifactBehaviour(server.schema).behaviorHash,
    );

    const canonicalServerBytes = utf8BytesOf(canonicalizeRestricted(server.schema));
    const expectedHash = sha256Hex(canonicalizeRestricted(server.schema));
    expect(verifyArtifactHash({ bytes: canonicalServerBytes }, expectedHash)).toBe(true);
  });

  it('exercises address validation, repeating household rows, computed money totals, and income ceiling', async () => {
    const host = createIntakeHost();
    mountIntake(host, { showErrors: 'always' });

    // Invalid email fails format rule; repairing clears it.
    enter(screen.getByLabelText(/^Applicant full name/), 'Jordan Ellis');
    enter(screen.getByLabelText(/^Applicant email/), 'not-an-email');
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    enter(screen.getByLabelText(/^Applicant email/), 'jordan.ellis@example.org');
    expect(screen.queryByText('Enter a valid email address.')).toBeNull();

    // Native address control writes nothing until required members are complete, then validates postal code.
    fillServiceAddress({
      line1: '140 Maple Street',
      city: 'Springfield',
      region: 'MA',
      postalCode: '!!',
      country: 'US',
    });
    expect(screen.getByText('Enter a valid postal code.')).toBeTruthy();
    fillServiceAddress({
      line1: '140 Maple Street',
      line2: 'Apt 2B',
      city: 'Springfield',
      region: 'MA',
      postalCode: '01103',
      country: 'US',
    });
    expect(screen.queryByText('Enter a valid postal code.')).toBeNull();

    // Zero household rows blocks submission with a cardinality blocker until at least one row is added.
    expect(screen.getByTestId('blocker-kinds').textContent).toContain('cardinality');

    // Repeating household rows with natural keys and computed monthly + annual money totals.
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    expect(screen.getByTestId('blocker-kinds').textContent).not.toContain('cardinality');
    const firstRow = fillHouseholdRow(0, {
      key: 'member_self',
      name: 'Jordan Ellis',
      relationship: 'self',
      monthlyIncome: '-50.00',
    });
    expect(screen.getByText('Monthly income cannot be negative.')).toBeTruthy();

    enter(within(firstRow).getByLabelText(/^Monthly income/), '6500.00');
    expect(screen.queryByText('Monthly income cannot be negative.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    const secondRow = fillHouseholdRow(1, {
      key: 'member_partner',
      name: 'Devon Ellis',
      relationship: 'partner',
      monthlyIncome: '7000.00',
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/^Household size/).textContent).toBe('2');
      expect(screen.getByLabelText(/^Total monthly income/).textContent).toBe('$13,500.00');
      expect(screen.getByLabelText(/^Total annual income/).textContent).toBe('$162,000.00');
    });
    expect(
      screen.getByText('Total annual household income exceeds the allowed limit.'),
    ).toBeTruthy();

    // Lowering income brings computed annual total under the $150,000 ceiling.
    enter(within(secondRow).getByLabelText(/^Monthly income/), '3500.00');
    await waitFor(() => {
      expect(screen.getByLabelText(/^Total monthly income/).textContent).toBe('$10,000.00');
      expect(screen.getByLabelText(/^Total annual income/).textContent).toBe('$120,000.00');
    });
    expect(
      screen.queryByText('Total annual household income exceeds the allowed limit.'),
    ).toBeNull();

    // Removing the second row updates size and computed totals immediately.
    fireEvent.click(within(secondRow).getByRole('button', { name: /Remove row/ }));
    expect(householdRows()).toHaveLength(1);
    await waitFor(() => {
      expect(screen.getByLabelText(/^Household size/).textContent).toBe('1');
      expect(screen.getByLabelText(/^Total monthly income/).textContent).toBe('$6,500.00');
      expect(screen.getByLabelText(/^Total annual income/).textContent).toBe('$78,000.00');
    });
  });

  it('enforces media_ref accept and byte bounds in the UI and on server evaluation', async () => {
    const host = createIntakeHost([
      makeMediaRef('media_bad_type', 'text/plain', 2048),
      makeMediaRef('media_too_small', 'application/pdf', 64),
      makeMediaRef('media_too_large', 'application/pdf', 6_000_000),
      makeMediaRef('media_valid_pdf', 'application/pdf', 48_120),
    ]);
    mountIntake(host);

    // Attempt 1: disallowed MIME type refused by the media control.
    fireEvent.click(screen.getByRole('button', { name: attachButtonLabel }));
    await waitFor(() => {
      const failure = document.querySelector('[data-media-failure="constraint"]');
      expect(failure).not.toBeNull();
      expect(failure?.textContent).toContain('plain-text');
    });
    expect(host.mediaRequests[0]).toEqual({
      fieldId: 'f_income_document',
      accept: ['application/pdf', 'image/*'],
      minBytes: 256,
      maxBytes: 5_000_000,
    });

    // Attempt 2: below minBytes refused.
    fireEvent.click(screen.getByRole('button', { name: attachButtonLabel }));
    await waitFor(() => {
      const failure = document.querySelector('[data-media-failure="constraint"]');
      expect(failure).not.toBeNull();
      expect(failure?.textContent).toContain('256');
    });

    // Attempt 3: above maxBytes refused.
    fireEvent.click(screen.getByRole('button', { name: attachButtonLabel }));
    await waitFor(() => {
      expect(document.querySelector('[data-media-failure="too-large"]')).not.toBeNull();
    });

    // Attempt 4: valid PDF within declared bounds is accepted and rendered.
    fireEvent.click(screen.getByRole('button', { name: attachButtonLabel }));
    await waitFor(() => {
      expect(document.querySelector('[data-media-failure]')).toBeNull();
      const mediaOutput = document.querySelector('[data-readonly="f_income_document"]');
      expect(mediaOutput?.textContent).toContain('media_valid_pdf');
    });

    // Server evaluation independently blocks media constraint violations even on direct payloads.
    const entries = accessEntriesFor(SERVER_SCHEMA, INTAKE_OVERLAY);
    for (const [label, media, expectedMember] of [
      ['bad mime', makeMediaRef('srv_bad_mime', 'text/plain', 2048), 'accept'],
      ['too small', makeMediaRef('srv_small', 'application/pdf', 64), 'minBytes'],
      ['too large', makeMediaRef('srv_large', 'application/pdf', 6_000_000), 'maxBytes'],
    ] as const) {
      const outcome = evaluateSubmission(
        SERVER_SCHEMA,
        { values: { f_income_document: media } },
        { tier: 'server', accessVersion: INTAKE_OVERLAY.accessVersion, recordDate: RECORD_DATE },
        {},
        { kind: 'access', entries },
      );
      expect(outcome.outcome, label).toBe('evaluated');
      if (outcome.outcome !== 'evaluated') throw new Error(JSON.stringify(outcome.refusal));
      expect(outcome.readiness.verdict, label).toBe('BLOCKED');
      expect(outcome.readiness.blockers, label).toContainEqual(
        expect.objectContaining({
          kind: 'media',
          fieldId: 'f_income_document',
          member: expectedMember,
        }),
      );
    }
  });

  it('reloads host availability from address and date, supports paging, and refuses incomplete consent signing', async () => {
    const host = createIntakeHost();
    mountIntake(host);

    enter(screen.getByLabelText(/^Applicant full name/), 'Morgan Reyes');
    fillServiceAddress({
      line1: '55 Cedar Lane',
      city: 'Worcester',
      region: 'MA',
      postalCode: '01608',
      country: 'US',
    });
    enter(screen.getByLabelText(/^Preferred visit date/), '2026-07-15');

    const picker = screen.getByTestId('visit-slot-picker');
    const unavailable = await within(picker).findByRole('option', {
      name: /2026-07-15 9:00 AM.*Unavailable/,
    });
    expect(unavailable.getAttribute('aria-disabled')).toBe('true');

    // Unavailable slot cannot be selected.
    fireEvent.click(unavailable);
    expect(unavailable.getAttribute('aria-selected')).toBe('false');

    // Cursor paging loads page 2 without dropping page 1.
    fireEvent.click(within(picker).getByRole('button', { name: 'Load more windows' }));
    const afternoon = await within(picker).findByRole('option', { name: /2026-07-15 2:00 PM/ });
    expect(within(picker).getByRole('option', { name: /2026-07-15 11:00 AM/ })).toBeTruthy();
    fireEvent.click(afternoon);
    expect(afternoon.getAttribute('aria-selected')).toBe('true');

    // Changing preferred date reloads the dependent host source cleanly.
    enter(screen.getByLabelText(/^Preferred visit date/), '2026-07-16');
    await within(picker).findByRole('option', { name: /2026-07-16 11:00 AM/ });
    expect(host.availabilityRequests).toContainEqual({
      postalCode: '01608',
      preferredDate: '2026-07-15',
      cursor: null,
    });
    expect(host.availabilityRequests).toContainEqual({
      postalCode: '01608',
      preferredDate: '2026-07-15',
      cursor: '01608_2026-07-15_p2',
    });
    expect(host.availabilityRequests).toContainEqual({
      postalCode: '01608',
      preferredDate: '2026-07-16',
      cursor: null,
    });

    // Attempting to sign while covered targets (household rows, income proof, consent) are missing fails closed.
    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));
    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('f_household_members');
    });
    expect(host.latestCaptures.size).toBe(0);
    expect(host.captureRefusals).toEqual([
      {
        fieldId: 'f_household_members',
        detail: 'Covered target f_household_members is absent; complete it before signing.',
      },
    ]);
  });

  it('drives all six features end-to-end to PASS/SUBMIT, seals and verifies the report, and detects post-sign tampering', async () => {
    const validProof = makeMediaRef('media_income_proof_1', 'application/pdf', 32_768);
    const host = createIntakeHost([validProof]);
    mountIntake(host);

    // 1. Applicant details and native address.
    enter(screen.getByLabelText(/^Applicant full name/), 'Taylor Nguyen');
    enter(screen.getByLabelText(/^Applicant email/), 'taylor.nguyen@example.org');
    fillServiceAddress({
      line1: '88 Oak Avenue',
      line2: 'Unit 3',
      city: 'Lowell',
      region: 'MA',
      postalCode: '01852',
      country: 'US',
    });

    // 2. Repeating household rows with natural keys and computed income totals.
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    fillHouseholdRow(0, {
      key: 'member_self',
      name: 'Taylor Nguyen',
      relationship: 'self',
      monthlyIncome: '4200.00',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    const row2 = fillHouseholdRow(1, {
      key: 'member_partner',
      name: 'Sam Nguyen',
      relationship: 'partner',
      monthlyIncome: '2800.00',
    });

    await waitFor(() => {
      expect(screen.getByLabelText(/^Household size/).textContent).toBe('2');
      expect(screen.getByLabelText(/^Total monthly income/).textContent).toBe('$7,000.00');
      expect(screen.getByLabelText(/^Total annual income/).textContent).toBe('$84,000.00');
    });

    // 3. Valid media_ref upload within declared accept and byte bounds.
    fireEvent.click(screen.getByRole('button', { name: attachButtonLabel }));
    await waitFor(() => {
      const mediaOutput = document.querySelector('[data-readonly="f_income_document"]');
      expect(mediaOutput?.textContent).toContain('media_income_proof_1');
    });

    // 4. Host-backed availability slot dependent on address and preferred date.
    enter(screen.getByLabelText(/^Preferred visit date/), '2026-07-20');
    const picker = screen.getByTestId('visit-slot-picker');
    const morningSlot = await within(picker).findByRole('option', { name: /2026-07-20 11:00 AM/ });
    fireEvent.click(morningSlot);
    expect(morningSlot.getAttribute('aria-selected')).toBe('true');

    // 5. In-document consent wording rendered, acknowledgement checked, and signature captured.
    expect(
      screen.getByText(
        'I certify that the applicant details, service address, household income entries, and uploaded verification document are accurate and authorize review of this application.',
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByLabelText(/^I have read and agree to the applicant consent statement/),
    );

    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));

    await waitFor(() => {
      expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    });
    expect(screen.getByTestId('blocker-kinds').textContent).toBe('');

    // 6. Submit through FormProvider -> server evaluateSubmission -> sealed report verification.
    fireEvent.click(screen.getByRole('button', { name: 'Submit application' }));
    await waitFor(() => {
      expect(screen.getByTestId('submit-receipt').textContent).toBe('Submitted intake_1');
    });
    expect(screen.queryByTestId('submit-error')).toBeNull();

    expect(host.accepted).toHaveLength(1);
    const stored = host.accepted[0];
    if (stored === undefined) throw new Error('expected accepted intake record');

    expect(stored.report.status).toBe('PASS');
    expect(stored.verdict).toBe('SUBMIT');
    expect(stored.report.behaviorHash).toBe(artifactBehaviour(SERVER_SCHEMA).behaviorHash);
    expect(stored.report.reportHash).toMatch(/^[0-9a-f]{64}$/);

    const sizeRule = stored.report.rules.find((rule) => rule.ruleId === 'r_household_size');
    const monthlyRule = stored.report.rules.find(
      (rule) => rule.ruleId === 'r_total_monthly_income',
    );
    const annualRule = stored.report.rules.find((rule) => rule.ruleId === 'r_total_annual_income');
    const signatureRule = stored.report.rules.find((rule) => rule.ruleId === 'r_consent_signature');
    const gateRule = stored.report.rules.find((rule) => rule.ruleId === 'r_intake_gate');

    expect(sizeRule?.value).toBe(2);
    expect(monthlyRule?.value).toEqual({ minor: '700000', currency: 'USD', scale: 2 });
    expect(annualRule?.value).toEqual({ minor: '8400000', currency: 'USD', scale: 2 });
    expect(signatureRule?.status).toBe('PASS');
    expect(gateRule?.status).toBe('PASS');

    // Sealed report round-trips through JSON persistence and detects tampering.
    const serialized: unknown = JSON.parse(JSON.stringify(stored.report));
    const sealedAdmission = readSealedReport(serialized);
    expect(sealedAdmission.ok).toBe(true);
    if (sealedAdmission.ok) {
      expect(sealedAdmission.report.reportHash).toBe(stored.report.reportHash);
    }
    const tamperedReport = { ...stored.report, status: 'FAIL' };
    const tamperedAdmission = readSealedReport(JSON.parse(JSON.stringify(tamperedReport)));
    expect(tamperedAdmission.ok).toBe(false);

    // Archival signature verification succeeds with retained version and fails closed without it.
    const retainedCatalogue = new Map<number, CompiledSchema>([
      [SERVER_SCHEMA.schemaVersion, SERVER_SCHEMA],
    ]);
    const verified = verifySignature(
      retainedCatalogue,
      { values: stored.values, overlay: INTAKE_OVERLAY },
      'f_consent_signature',
      stored.signature,
    );
    expect(verified).toEqual({ kind: 'verified', dataHash: stored.signature.dataHash });

    const missingCatalogue = new Map<number, CompiledSchema>();
    const unverifiable = verifySignature(
      missingCatalogue,
      { values: stored.values, overlay: INTAKE_OVERLAY },
      'f_consent_signature',
      stored.signature,
    );
    expect(unverifiable.kind).toBe('unverifiable');

    // Editing a covered household income value after signing invalidates the signature in UI and on server.
    enter(within(row2).getByLabelText(/^Monthly income/), '3000.00');
    await waitFor(() => {
      expect(screen.getByLabelText(/^Total annual income/).textContent).toBe('$86,400.00');
      expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    });

    const entries = accessEntriesFor(SERVER_SCHEMA, INTAKE_OVERLAY);
    const tamperedPayload = {
      ...stored.values,
      f_household_members: [
        {
          f_member_key: 'member_self',
          f_member_name: 'Taylor Nguyen',
          f_relationship: 'self',
          f_monthly_income: { minor: '420000', currency: 'USD', scale: 2 },
        },
        {
          f_member_key: 'member_partner',
          f_member_name: 'Sam Nguyen',
          f_relationship: 'partner',
          f_monthly_income: { minor: '300000', currency: 'USD', scale: 2 },
        },
      ],
    };
    const tamperedSubmission = evaluateSubmission(
      SERVER_SCHEMA,
      { values: tamperedPayload },
      { tier: 'server', accessVersion: INTAKE_OVERLAY.accessVersion, recordDate: RECORD_DATE },
      {},
      { kind: 'access', entries, signatures: [...host.latestCaptures.values()] },
      {
        optionDomains: new Map([['f_visit_slot', host.offeredDomainFor('01852', '2026-07-20')]]),
      },
    );
    expect(tamperedSubmission.outcome).toBe('refused');
    if (tamperedSubmission.outcome === 'refused') {
      expect(tamperedSubmission.refusal.path).toBe('$.values.f_consent_signature');
      expect(tamperedSubmission.refusal.cause?.kind).toBe('signature');
    }

    // Server evaluation also blocks a submitted visit slot that is not in the offered domain.
    const unofferedSlotSubmission = evaluateSubmission(
      SERVER_SCHEMA,
      {
        values: {
          ...stored.values,
          f_visit_slot: makeTimeslot('slot_unoffered_99', '2026-07-20', 17),
        },
      },
      { tier: 'server', accessVersion: INTAKE_OVERLAY.accessVersion, recordDate: RECORD_DATE },
      {},
      { kind: 'access', entries, signatures: [...host.latestCaptures.values()] },
      {
        optionDomains: new Map([['f_visit_slot', host.offeredDomainFor('01852', '2026-07-20')]]),
      },
    );
    expect(unofferedSlotSubmission.outcome).toBe('evaluated');
    if (unofferedSlotSubmission.outcome === 'evaluated') {
      expect(unofferedSlotSubmission.readiness.verdict).toBe('BLOCKED');
      expect(unofferedSlotSubmission.readiness.blockers).toContainEqual(
        expect.objectContaining({ kind: 'invalidOption', fieldId: 'f_visit_slot' }),
      );
    }

    // Re-signing after the edit produces a fresh binding and submits cleanly.
    fireEvent.click(screen.getByRole('button', { name: signButtonLabel }));
    await waitFor(() => {
      expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit application' }));
    await waitFor(() => {
      expect(screen.getByTestId('submit-receipt').textContent).toBe('Submitted intake_2');
    });
    const revised = host.accepted[1];
    if (revised === undefined) throw new Error('expected revised intake record');
    expect(revised.report.reportHash).not.toBe(stored.report.reportHash);
    expect(revised.signature.dataHash).not.toBe(stored.signature.dataHash);
    expect(
      revised.report.rules.find((rule) => rule.ruleId === 'r_total_annual_income')?.value,
    ).toEqual({ minor: '8640000', currency: 'USD', scale: 2 });
  });
});
