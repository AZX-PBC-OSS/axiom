import type { Meta, StoryObj } from '@storybook/react-vite';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { ConfiguratorStory, SOURCE_STATES, deliveryLoader } from '../fixtures/ConfiguratorStory.js';
import type { SourceState } from '../fixtures/ConfiguratorStory.js';
import { admitFixture } from '@azx-pbc/example-shared/fixtures';
import { fixtureNamed, startingValues } from '../fixtures/artifacts.js';

/**
 * The laptop configurator: parts, a computed price, a ZIP-derived tax and two carrier methods
 * that refuse Hawaii and Alaska.
 *
 * Every story reads the committed corpus artifact and the record its own vector commits to, so
 * the price, the tax and the readiness verdict are the document's, not a story's arithmetic.
 */

const FIXTURE = admitFixture(fixtureNamed('laptop'));
if (FIXTURE.kind !== 'ready') throw new Error('the committed laptop fixture was refused');
const LAPTOP = FIXTURE.artifact;
const START = startingValues('laptop', LAPTOP);
const ENV = { ...FIXTURE.vector.env, lookup: FIXTURE.store };

/** One row of the scenario matrix the ticket pins, with the record it starts from. */
type LaptopRow =
  | 'california'
  | 'texas'
  | 'oregon'
  | 'unknown-zip'
  | 'no-state'
  | 'hawaii'
  | 'alaska'
  | 'memory'
  | 'mid-checkout';

interface Row {
  readonly values: WireRecord;
  readonly title: string;
  readonly note: string;
}

const ROWS: Readonly<Record<LaptopRow, Row>> = {
  california: {
    values: START,
    title: 'California: 7.25 percent on the subtotal',
    note: 'The record is delivered to 90210. The rate readout states 0.0725, the tax is the subtotal times that rate, and the total is the subtotal plus the shipping cost plus the tax. Standard shipping costs nothing here.',
  },
  texas: {
    values: { ...START, f_state: 'TX', f_zip: '78701', f_shipping: 'expedited' },
    title: 'Texas: 8.25 percent, and a shipping cost in the total',
    note: 'The same parts delivered to 78701 with expedited freight. The rate is 0.0825, the tax is charged on the subtotal alone, and the total carries the 25.00 shipping cost the chosen method computes.',
  },
  oregon: {
    values: { ...START, f_state: 'OR', f_zip: '97201' },
    title: 'Oregon: a zero rate that is a rate, not a missing row',
    note: 'Oregon charges no sales tax, and the table has a row that says so. The rate reads 0, the tax reads 0, and the verdict stays ready: a missing table row would block the record and name the code instead.',
  },
  'unknown-zip': {
    values: { ...START, f_state: 'CA', f_zip: '00000' },
    title: 'An unknown ZIP blocks, and names the code',
    note: 'The demonstration table has no row for 00000. The rate and the total are undecided rather than zero, the summary names the code in its sentence, and the verdict is blocked.',
  },
  'no-state': {
    values: { ...START, f_state: null },
    title: 'No state chosen: both carrier methods are undetermined, and the required state blocks',
    note: 'With the state cleared, standard and expedited are undetermined with cause unknown rather than available or refused. The held code is listed as an open question, never as an invalid choice, and the state requirement is what blocks the record.',
  },
  hawaii: {
    values: { ...START, f_state: 'HI', f_zip: '96813', f_shipping: 'standard' },
    title: 'Hawaii: the held carrier method is refused, with pickup offered',
    note: 'Standard is held and unavailable. The refusal states its reason, offers pickup, and the shipping rule fails beside it. Choosing pickup from the dialog clears both in one change set and recomputes the shipping cost and the total.',
  },
  alaska: {
    values: { ...START, f_state: 'AK', f_zip: '99501', f_shipping: 'expedited' },
    title: 'Alaska: the same refusal for expedited freight',
    note: 'Expedited is held and unavailable for Alaska, with its own sentence and the same pickup alternative. Pickup stays available and clears the rule.',
  },
  memory: {
    values: START,
    title: '128 GB is offered only with the 40 core processor',
    note: 'Choose 128 GB of memory in the first step. The option is refused with its reason, the confirmation dialog opens, and its alternative switches the processor. Accept it and the 128 GB you chose is kept, the processor moves with it and the price recomputes; cancel it and the control paints the value the record still holds.',
  },
  'mid-checkout': {
    values: { ...START, f_state: 'CA', f_zip: '90210', f_shipping: 'expedited' },
    title: 'Mid-checkout: the state changes after the method was chosen',
    note: 'Expedited is chosen for California, so the record is ready and the total carries the 25.00 fee. Choose Hawaii in the second step: the held method becomes unavailable, its value is retained, and the dialog reports the new refusal and the failing shipping rule together. Accepting pickup clears both and recomputes the total.',
  },
};

interface LaptopArgs {
  readonly row: LaptopRow;
  readonly sourceState: SourceState;
  readonly step: 'step_machine' | 'step_delivery';
}

/** One matrix row, with the host's delivery area in the state the arg names. */
function LaptopSurface(args: LaptopArgs): ReactElement {
  const row = ROWS[args.row];
  return (
    <ConfiguratorStory
      key={`${args.row}:${args.sourceState}`}
      schema={LAPTOP}
      initialValues={row.values}
      note={`${row.title}. ${row.note}`}
      env={ENV}
      optionSources={{ us_states: deliveryLoader(args.sourceState) }}
      step={args.step}
    />
  );
}

const meta = {
  title: 'Configurators/Laptop',
  component: LaptopSurface,
  parameters: {
    docs: {
      description: {
        component:
          'A configurator whose price, sales tax and total are computed by the document, whose carrier methods refuse two states, and whose refusals offer the writes that clear them. The tax table is a demonstration: it is keyed by the first three digits of the ZIP code and is not authoritative.',
      },
    },
  },
  argTypes: {
    row: {
      control: 'select',
      options: Object.keys(ROWS),
      description: 'The scenario row the story starts from.',
    },
    sourceState: {
      control: 'inline-radio',
      options: SOURCE_STATES,
      description: "The state of the host's own delivery-area source.",
    },
    step: {
      control: 'inline-radio',
      options: ['step_machine', 'step_delivery'],
      description: 'The declared wizard step the story opens.',
    },
  },
  args: { row: 'california', sourceState: 'ready', step: 'step_machine' },
} satisfies Meta<LaptopArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The scenario matrix: one row per case the ticket pins. */
export const ScenarioMatrix: Story = {};

/** The delivery step, opened directly by the wizard-step arg. */
export const DeliveryStep: Story = {
  args: { row: 'mid-checkout', sourceState: 'ready', step: 'step_delivery' },
};

/** A host source whose request has not resolved. */
export const HostSourcePending: Story = {
  args: { row: 'california', sourceState: 'pending' },
};

/** A host source that refuses the request. */
export const HostSourceRejecting: Story = {
  args: { row: 'california', sourceState: 'rejecting' },
};

/** A host source that answers a page offering no code at all. */
export const HostSourceEmpty: Story = {
  args: { row: 'california', sourceState: 'empty' },
};
