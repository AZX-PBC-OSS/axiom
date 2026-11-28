/**
 * Seven-year durability and evolution: a retained record, its signature, and a moved field.
 *
 * A record captured under version 1 of an artifact is still read, verified and edited under
 * version 2 — without rewriting the identity of anything it holds. The two operations are
 * deliberately separate, because they answer different questions:
 *
 * - `verifySignature` reads the record through the version it was *recorded* under, so a
 *   faithful old signature verifies. Recomputing it over upcast values would report tampering
 *   that never happened.
 * - `upcastRecord` moves values between *declarations*, keyed by `fieldId`, so a field that
 *   moved into a record is read where version 1 put it and written where version 2 wants it.
 *   The transform is total: a value no declaration names is a refusal, never a silent drop.
 *
 * `selectEffectiveSchema` is the in-flight question — which version a draft is judged under —
 * and it answers both ways: pinned to the version it was completed under, or adopted onto the
 * newest retained one with the recorded version still first.
 */
import {
  describeFormState,
  selectEffectiveSchema,
  signatureBinding,
  upcastRecord,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import type {
  FormState,
  SchemaCatalogue,
  SchemaSelection,
  StoredSignature,
  UpcastOutcome,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';

export interface EvolutionProof {
  readonly claims: readonly ClaimResult[];
  readonly upcasted: UpcastOutcome;
  readonly adopted: SchemaSelection;
  readonly pinned: SchemaSelection;
}

/** The targets the fixture's signature covers, in the order the artifact declares them. */
const COVERED = [{ fieldId: 'f_meter_reading' }, { fieldId: 'f_reading' }] as const;

/** One reading of the stored record through the derived state, which carries wire values. */
function fieldValue(form: FormState, fieldId: string): WireValue {
  const field = form.fields.find((entry) => entry.fieldId === fieldId);
  if (field === undefined || field.value.kind !== 'value') {
    throw new Error(`the stored record holds no ${fieldId}`);
  }
  return field.value.value;
}

/** The record as it was stored under version 1, with the signature it was stored with. */
function storedRecord(fixture: Fixture): {
  readonly form: FormState;
  readonly values: Readonly<Record<string, unknown>>;
  readonly signature: StoredSignature;
} {
  const form = describeFormState(fixture.artifact, fixture.vector.input, {
    ...fixture.vector.env,
    lookup: fixture.store,
  });
  return {
    form,
    values: fixture.vector.input.values,
    signature: {
      coveredTargets: COVERED.map((target) => ({ fieldId: target.fieldId })),
      schemaVersion: fixture.artifact.schemaVersion,
      dataHash: signatureBinding(
        COVERED.map((target) => ({
          target: { fieldId: target.fieldId },
          value: fieldValue(form, target.fieldId),
        })),
        fixture.artifact.schemaVersion,
      ),
    },
  };
}

export function proveEvolution(fixture: Fixture): EvolutionProof {
  const successor = fixture.successor;
  if (successor === undefined) {
    throw new Error(`${fixture.name} publishes no successor artifact to evolve into`);
  }
  const catalogue: SchemaCatalogue = new Map([
    [fixture.artifact.schemaVersion, fixture.artifact],
    [successor.artifact.schemaVersion, successor.artifact],
  ]);
  const stored = storedRecord(fixture);
  const storedInput = {
    ...fixture.vector.input,
    values: {
      ...stored.values,
      f_signature: {
        id: 'sig_stored',
        mediaRefId: 'm2',
        signerRole: 'OCCUPANT',
        signedAt: '2026-09-10T11:00:00.000Z',
        schemaVersion: fixture.artifact.schemaVersion,
        coveredTargets: stored.signature.coveredTargets,
        dataHash: stored.signature.dataHash,
        status: 'SIGNED',
      },
    },
  };

  const verification = verifySignature(catalogue, storedInput, 'f_signature', stored.signature);
  const hop = {
    from: fixture.artifact.schemaVersion,
    to: successor.artifact.schemaVersion,
    catalogue,
    upcasters: new Map(),
  };
  const upcasted = upcastRecord({ ...hop, values: stored.values });
  const unnameable = upcastRecord({
    ...hop,
    values: { ...stored.values, f_no_longer_declared: 'orphan' },
  });
  const unretained = upcastRecord({
    ...hop,
    to: successor.artifact.schemaVersion + 1,
    values: stored.values,
  });

  const adopted = selectEffectiveSchema(catalogue, {
    recordedVersion: fixture.artifact.schemaVersion,
    adoptInFlight: true,
  });
  const pinned = selectEffectiveSchema(catalogue, {
    recordedVersion: fixture.artifact.schemaVersion,
    adoptInFlight: false,
  });
  const unretainedSelection = selectEffectiveSchema(catalogue, {
    recordedVersion: successor.artifact.schemaVersion + 1,
    adoptInFlight: true,
  });

  const relocated = upcasted.kind === 'upcasted' ? upcasted.values['f_readings'] : undefined;
  const relocatedValue =
    typeof relocated === 'object' && relocated !== null && 'f_reading' in relocated
      ? relocated['f_reading']
      : undefined;

  return {
    claims: [
      claim(
        'the stored version-1 signature verifies against the values its own version admitted',
        verification.kind === 'verified',
      ),
      claim(
        'the upcast moves the covered reading into the version-2 record by field identifier, leaving no stale top-level value',
        upcasted.kind === 'upcasted' &&
          upcasted.schemaVersion === successor.artifact.schemaVersion &&
          relocatedValue === fieldValue(stored.form, 'f_reading') &&
          !('f_reading' in upcasted.values),
      ),
      claim(
        'the members that did not move are carried unchanged',
        upcasted.kind === 'upcasted' &&
          upcasted.values['f_meter_reading'] === stored.values['f_meter_reading'] &&
          upcasted.values['f_closeout_note'] === stored.values['f_closeout_note'],
      ),
      claim(
        'the upcast is total: a value no version-1 declaration names is refused rather than dropped',
        unnameable.kind === 'field_unresolved' && unnameable.fieldId === 'f_no_longer_declared',
      ),
      claim(
        'a version the host does not retain is a refusal, never a near-enough answer',
        unretained.kind === 'version_not_retained' &&
          unretainedSelection.kind === 'version_not_retained',
      ),
      claim(
        'an in-flight draft is adopted onto the newest retained version with the recorded one still first, and pinned when the host does not adopt',
        adopted.kind === 'selected' &&
          adopted.first.schemaVersion === fixture.artifact.schemaVersion &&
          adopted.second?.schemaVersion === successor.artifact.schemaVersion &&
          pinned.kind === 'selected' &&
          pinned.first.schemaVersion === fixture.artifact.schemaVersion &&
          pinned.second === undefined,
      ),
    ],
    upcasted,
    adopted,
    pinned,
  };
}
