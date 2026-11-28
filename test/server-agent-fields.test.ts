import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  describeFormState,
  parseRestrictedJson,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlayRule,
  CompiledField,
  CompiledSchema,
  FormState,
} from '@azx-pbc/axiom-runtime';
import { agentFieldsOf } from '../examples/web/server.js';

/**
 * The agent hand-off's projection, at the boundary that owns it.
 *
 * The served page's agent route answers with the form state an agent acts on. A value may only
 * appear there for a field the record actually shows that principal: the capability-less case
 * below is the state `describeFormState` produces for `f_staff_notes` — the artifact names the
 * field, its `visible` rule fails for a principal without `staff_notes`, and the record still
 * holds the value — so a projection that trusts a host's list of readable fields instead of the
 * artifact's answer discloses it.
 */

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(REPOSITORY_ROOT, 'spec/corpus/business-process/signup');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields'])
  );
}

/** The signup record as a capability-less agent's session sees it. */
async function signupState(capabilities: readonly string[]): Promise<FormState> {
  const artifact = parseRestrictedJson(await readFile(path.join(FIXTURE, 'artifact.json'), 'utf8'));
  if (!isCompiledSchema(artifact)) throw new Error('signup/artifact.json is not a compiled schema');
  const vector = parseRestrictedJson(await readFile(path.join(FIXTURE, 'vector.json'), 'utf8'));
  if (!isRecord(vector) || !isRecord(vector['input']) || !isRecord(vector['env'])) {
    throw new Error('signup/vector.json declares no input and environment');
  }
  const input = toEvaluationInput(vector['input']);

  // The overlay the server serves its agent principal: every field read-only except the ones an
  // agent may fill.
  const rules: AccessOverlayRule[] = [];
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      rules.push({ kind: 'exact', match: field.fieldId, access: 'read_only' });
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(artifact.fields);

  return describeFormState(
    artifact,
    {
      values: input.values,
      ...(input.context === undefined ? {} : { context: input.context }),
      overlay: { accessVersion: 3, defaultAccess: 'read_only', rules },
    },
    { ...toEvaluationEnv(vector['env']), tier: 'client', capabilities },
  );
}

describe('the agent projection', () => {
  it('names a field the record hides without carrying its value', async () => {
    const state = await signupState([]);
    const notes = state.fields.find((field) => field.fieldId === 'f_staff_notes');
    if (notes === undefined) throw new Error('the artifact declares no staff notes');
    // The precondition the projection exists for: the record holds the value and the artifact
    // does not show the field to this principal.
    expect(notes.visible).toBe(false);
    expect(notes.value.kind).toBe('value');

    const answer = agentFieldsOf(state.fields);
    expect(answer.find((field) => field.fieldId === 'f_staff_notes')).toEqual({
      fieldId: 'f_staff_notes',
      fillable: false,
    });
  });

  it('still carries the value of every field the record does show', async () => {
    const state = await signupState([]);
    const name = agentFieldsOf(state.fields).find((field) => field.fieldId === 'f_full_name');
    if (name === undefined) throw new Error('no full name in the answer');
    expect(name.value).toBe('Ada Lovelace');
  });
});
