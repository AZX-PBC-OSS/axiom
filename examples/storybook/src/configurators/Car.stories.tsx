import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactElement } from 'react';
import { ConfiguratorStory } from '../fixtures/ConfiguratorStory.js';
import { artifactNamed, startingValues } from '../fixtures/artifacts.js';

/**
 * The car configurator: a trim, wheels and a computed price, where the 21 inch wheels are
 * offered only with the Sport trim.
 *
 * The story starts from the committed vector's record — Base trim with the 21 inch wheels — so
 * the refusal and its three alternatives are the ones the corpus pins.
 */

const CAR = artifactNamed('car');
const START = startingValues('car', CAR);

/** One alternative the failing rule offers, with what accepting it does. */
type CarRow = 'refused' | 'sport' | 'nineteen' | 'dealer';

interface Row {
  readonly title: string;
  readonly note: string;
}

const ROWS: Readonly<Record<CarRow, Row>> = {
  refused: {
    title: 'The 21 inch wheels are refused on the Base trim',
    note: 'The wheels control states its reason, the readiness summary lists the failing wheel rule, and the confirmation dialog offers three alternatives. The price is the Base trim plus the wheel option.',
  },
  sport: {
    title: 'Switching the trim to Sport keeps the wheels and reprices the car',
    note: 'Press "Switch to the Sport trim" in the alternatives, then apply the change set. The trim becomes Sport, the wheels stay 21 inch, the wheel refusal clears, and the price recomputes from 38,500.00 to 44,500.00.',
  },
  nineteen: {
    title: 'Choosing 19 inch wheels keeps the Base trim and drops the wheel option',
    note: 'Press "Choose the 19 inch wheels" and apply the change set. The wheels become 19 inch, the refusal clears, and the price returns to the Base trim’s own 36,000.00.',
  },
  dealer: {
    title: 'The dealer alternative writes two fields in one change set',
    note: 'Press "Ask the dealer to fit 19 inch wheels" and apply the change set. It writes the 19 inch wheels and the delivery note together, so the refusal clears and the note states what was asked for.',
  },
};

interface CarArgs {
  readonly row: CarRow;
}

function CarSurface(args: CarArgs): ReactElement {
  const row = ROWS[args.row];
  return (
    <ConfiguratorStory
      key={args.row}
      schema={CAR}
      initialValues={START}
      note={`${row.title}. ${row.note}`}
    />
  );
}

const meta = {
  title: 'Configurators/Car',
  component: CarSurface,
  parameters: {
    docs: {
      description: {
        component:
          'A configurator whose availability condition, its reason and its alternatives are authored on the option itself, and whose price is a computed field the change set moves.',
      },
    },
  },
  argTypes: {
    row: {
      control: 'select',
      options: Object.keys(ROWS),
      description: 'The alternative the story asks the reviewer to apply.',
    },
  },
  args: { row: 'refused' },
} satisfies Meta<CarArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const ScenarioMatrix: Story = {};
