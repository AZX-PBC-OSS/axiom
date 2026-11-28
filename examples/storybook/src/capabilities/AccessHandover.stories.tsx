import type { Meta, StoryObj } from '@storybook/react-vite';
import type { AccessEntry, FieldRef, WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { FormStory } from '../fixtures/FormStory.js';
import {
  artifactNamed,
  maskedDisplayOf,
  startingValues,
  visitFields,
} from '../fixtures/artifacts.js';

/**
 * The access arms of one handover record, each as a reader meets it.
 *
 * The document is the committed `access-handover` fixture: a client name the server holds, a case
 * reference the overlay masks, a triage note stored `write_only`, a staff section the
 * `staff_notes` capability opens, and a summary the respondent must write.
 *
 * Every arm asks the same question — what does the page say about a value it did not receive —
 * and answers it from the runtime's own state: a withheld value states the deferral beside the
 * control, carries no required mark, and is not an editable box; a control the reader can fill
 * keeps its mark; a hidden field renders nothing at all. Each story is one cell, so the axe sweep
 * checks each one rather than only the first.
 */

const ARTIFACT = artifactNamed('access-handover');
const START = startingValues('access-handover', ARTIFACT);
const REFERRER_ROUTE = '/?fixture=access-handover&principal=referrer';
const SUPERVISOR_ROUTE = '/?fixture=access-handover&principal=supervisor';

/** Every declared field, the staff section's included. */
const EVERY_FIELD: readonly string[] = (() => {
  const ids: string[] = [];
  visitFields(ARTIFACT.fields, (field) => ids.push(field.fieldId));
  return ids;
})();

/** Every field writable, with the named ones answered the way the arm states. */
function accessWith(
  overrides: Readonly<Record<string, AccessEntry['access']>>,
): readonly AccessEntry[] {
  return EVERY_FIELD.map((fieldId) => ({
    fieldId,
    access: overrides[fieldId] ?? 'read_write',
  }));
}

/** The referrer's access answer: what the server withholds, masks and hides. */
const REFERRER = accessWith({
  f_client_name: 'read_only',
  f_case_ref: 'masked',
  f_triage_note: 'write_only',
  f_staff_ref: 'hidden',
  f_staff_notes: 'hidden',
});

/** The values the server holds and does not deliver, as the provider is told them. */
const REDACTED: readonly FieldRef[] = [
  { fieldId: 'f_client_name' },
  { fieldId: 'f_case_ref' },
  { fieldId: 'f_triage_note' },
];

/** The record with one field left out, so an arm can show what the empty case looks like. */
function withoutValues(...fieldIds: readonly string[]): WireRecord {
  const omitted = new Set(fieldIds);
  return Object.fromEntries(
    Object.entries(START).filter(([fieldId]) => !omitted.has(fieldId)),
  ) as WireRecord;
}

interface Arm {
  readonly title: string;
  readonly note: string;
  readonly element: () => ReactElement;
}

const ARMS: Readonly<Record<string, Arm>> = {
  redacted: {
    title: 'A value the server holds and redacts',
    note: 'The client name is required and the server holds it, so the page states the deferral, paints no required mark and offers no write it would discard. The record still submits: the server settles the requirement.',
    element: () => (
      <FormStory schema={ARTIFACT} initialValues={START} access={REFERRER} redacted={REDACTED} />
    ),
  },
  masked: {
    title: 'A value the overlay masks',
    note: 'The case reference is masked, so the host stand-in is the only text and the input is not painted. The deferral sentence is the answer the record gives, and the requirement carries no mark.',
    element: () => (
      <FormStory
        schema={ARTIFACT}
        initialValues={START}
        access={REFERRER}
        redacted={REDACTED}
        maskedDisplay={maskedDisplayOf(ARTIFACT)}
      />
    ),
  },
  'stored-write-only': {
    title: 'A stored write-only value',
    note: 'The triage note is recorded and never delivered. The page states the deferral and paints no editable control, so the reader is not offered a box that would replace a value it cannot show.',
    element: () => (
      <FormStory schema={ARTIFACT} initialValues={START} access={REFERRER} redacted={REDACTED} />
    ),
  },
  'session-written-write-only': {
    title: 'A value this session wrote to a write-only field',
    note: 'The session wrote the triage note, so the value reads back and the control is editable: the write-only state withholds the record’s own secret, not the answer the reader just gave.',
    element: () => (
      <FormStory
        schema={ARTIFACT}
        initialValues={START}
        access={accessWith({ f_triage_note: 'write_only' })}
        sessionWrites={[{ fieldId: 'f_triage_note' }]}
      />
    ),
  },
  'empty-write-only': {
    title: 'A genuinely empty write-only field',
    note: 'Nothing is recorded for the triage note, so the record holds no value to withhold: the control is editable and, because the field is required, marked. This is the arm a reader can act on.',
    element: () => (
      <FormStory
        schema={ARTIFACT}
        initialValues={withoutValues('f_triage_note')}
        access={accessWith({ f_triage_note: 'write_only' })}
      />
    ),
  },
  hidden: {
    title: 'A hidden field',
    note: 'The staff section is hidden by the capability the layout reads, so nothing is rendered for it: no heading, no label, no required mark and no “settled elsewhere” sentence. Naming a field that was not delivered is an existence oracle.',
    element: () => (
      <FormStory
        schema={ARTIFACT}
        initialValues={START}
        access={accessWith({ f_staff_ref: 'hidden', f_staff_notes: 'hidden' })}
      />
    ),
  },
  'capability-gated': {
    title: 'The capability-gated section',
    note: 'The same record with the staff capability: the section and its fields appear, and every handoff reads exactly as it did before. The gate is presentation, never a different record.',
    element: () => (
      <FormStory
        schema={ARTIFACT}
        initialValues={START}
        access={accessWith({
          f_client_name: 'read_only',
          f_case_ref: 'masked',
          f_triage_note: 'write_only',
        })}
        redacted={REDACTED}
        env={{ tier: 'client', capabilities: ['staff_notes'] }}
      />
    ),
  },
  'empty-required': {
    title: 'A genuinely empty permitted requirement',
    note: 'The summary is the one requirement the page can settle, and it is empty: the control is editable, marked, and the record blocks with the sentence the artifact declared. Beside the handoffs above, a reviewer can see the difference between a gap and a value the server holds.',
    element: () => <FormStory schema={ARTIFACT} initialValues={START} access={accessWith({})} />,
  },
};

function ArmSurface({ arm }: { readonly arm: keyof typeof ARMS }): ReactElement {
  const selected = ARMS[arm];
  if (selected === undefined) throw new Error(`no access arm is named ${arm}`);
  const route = arm === 'capability-gated' ? SUPERVISOR_ROUTE : REFERRER_ROUTE;
  return (
    <>
      <div className="sb-note">
        <h2>{selected.title}</h2>
        <p>{selected.note}</p>
        <p>
          Compare the served record at <code>{route}</code>.
        </p>
      </div>
      {selected.element()}
    </>
  );
}

const meta = {
  title: 'Capabilities/Access handover',
  component: ArmSurface,
  parameters: {
    docs: {
      description: {
        component:
          'One committed record served under each access state: redacted, masked, stored and session-written write-only, empty write-only, hidden and capability-gated. Every sentence is the host copy and every state is the runtime’s own answer.',
      },
    },
  },
  argTypes: {
    arm: {
      control: 'select',
      options: Object.keys(ARMS),
      description: 'The access arm the story paints.',
    },
  },
  args: { arm: 'redacted' },
} satisfies Meta<typeof ArmSurface>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Redacted: Story = { args: { arm: 'redacted' } };
export const Masked: Story = { args: { arm: 'masked' } };
export const StoredWriteOnly: Story = { args: { arm: 'stored-write-only' } };
export const SessionWrittenWriteOnly: Story = { args: { arm: 'session-written-write-only' } };
export const EmptyWriteOnly: Story = { args: { arm: 'empty-write-only' } };
export const Hidden: Story = { args: { arm: 'hidden' } };
export const CapabilityGated: Story = { args: { arm: 'capability-gated' } };
export const EmptyRequired: Story = { args: { arm: 'empty-required' } };
