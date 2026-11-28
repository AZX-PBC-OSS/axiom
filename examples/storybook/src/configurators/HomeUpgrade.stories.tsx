import type { Meta, StoryObj } from '@storybook/react-vite';
import type { EvaluationEnv, WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { ConfiguratorStory } from '../fixtures/ConfiguratorStory.js';
import { artifactNamed, startingValues } from '../fixtures/artifacts.js';

/**
 * The home upgrade configurator: heating, income band and a grant that is unavailable to some
 * households and decided again by the server.
 *
 * The client clears what it can and defers the means test, so the same record reads differently
 * at the two tiers. The tier is a real arg: the story is the same document evaluated twice.
 */

const HOME_UPGRADE = artifactNamed('home-upgrade');
const START = startingValues('home-upgrade', HOME_UPGRADE);

/** The records the story starts from, each one a case the document distinguishes. */
type HomeRow = 'quoted-works' | 'high-band' | 'gas-boiler';

interface Row {
  readonly values: WireRecord;
  readonly title: string;
  readonly note: string;
}

const ROWS: Readonly<Record<HomeRow, Row>> = {
  'quoted-works': {
    values: { ...START },
    title: 'A heat-pump household with two quoted works',
    note: 'The grant is claimed and available. The second quoted work is over the cap and the record quotes no heat pump installation, so two rules fail: the row rule offers to remove that row and the array rule offers to append the installation. The server-tier means test is deferred here.',
  },
  'high-band': {
    values: { ...START, f_income_band: 'high' },
    title: 'The high band cannot claim the grant',
    note: 'The grant option states its reason and offers dropping the claim, because a condition two applicant answers decide has no single alternative that clears it. At the server tier the eligibility rule decides instead: choose the tier arg and the verdict names the server’s refusal.',
  },
  'gas-boiler': {
    values: { ...START, f_heating: 'gas_boiler' },
    title: 'A gas boiler is offered the heating switch',
    note: 'The claim is refused, and the rule that asks for the heat pump offers the write that changes the answer. Applying it clears both the refusal and the rule, and leaves the quoted-work failures this record also carries untouched.',
  },
};

interface HomeArgs {
  readonly row: HomeRow;
  readonly tier: 'client' | 'server';
}

function HomeSurface(args: HomeArgs): ReactElement {
  const row = ROWS[args.row];
  const env: EvaluationEnv = { tier: args.tier };
  return (
    <ConfiguratorStory
      key={args.row}
      schema={HOME_UPGRADE}
      initialValues={row.values}
      env={env}
      note={`${row.title}. ${row.note}`}
    />
  );
}

const meta = {
  title: 'Configurators/Home upgrade',
  component: HomeSurface,
  parameters: {
    docs: {
      description: {
        component:
          'A means-tested grant: an availability condition on the option, a client rule that offers the write which changes the applicant’s own answer, a row rule and an array rule with their own repairs, and a server-tier eligibility rule the device defers instead of guessing.',
      },
    },
  },
  argTypes: {
    row: {
      control: 'select',
      options: Object.keys(ROWS),
      description: 'The household the story starts from.',
    },
    tier: {
      control: 'inline-radio',
      options: ['client', 'server'],
      description:
        'The tier the session evaluates at: the device, or the server that decides again.',
    },
  },
  args: { row: 'quoted-works', tier: 'client' },
} satisfies Meta<HomeArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const ScenarioMatrix: Story = {};

/** The same record with the server tier's own answer. */
export const ServerTier: Story = {
  args: { row: 'high-band', tier: 'server' },
};
