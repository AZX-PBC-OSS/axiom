import type { Meta, StoryObj } from '@storybook/react-vite';
import { CONTROLS } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, Control } from '@azx-pbc/axiom-runtime';
import type { HostActions } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import {
  CONTROL_FIXTURES,
  CONTROL_STATES,
  READ_ONLY_CAPTURE_FIXTURES,
  STORY_OPTION_SOURCES,
  rulesFor,
  schemaFor,
} from '../fixtures/control-fixtures.js';
import type { ControlFixture, ControlState } from '../fixtures/control-fixtures.js';
import { FormStory } from '../fixtures/FormStory.js';

/** The two states every story exposes as args, beside the control's own declaration. */
type Direction = 'ltr' | 'rtl';
type Device = 'auto' | '320';

/** One control's review story, across the state matrix the contract gate states. */
export interface ControlStoryArgs {
  readonly fieldControl: Control;
  readonly state: ControlState;
  readonly direction: Direction;
  readonly device: Device;
  /**
   * The code a host scanner answers with, or absent for a page that supplies no scanner.
   *
   * A barcode control paints its manual entry either way; the port is what adds the trigger, so
   * this arg is how a reviewer sees both states of the same declaration.
   */
  readonly scanCode?: string;
}

/** The fixture a control paints, including the two read-only capability declarations. */
function fixtureFor(control: Control): ControlFixture | undefined {
  return CONTROL_FIXTURES[control] ?? READ_ONLY_CAPTURE_FIXTURES[control];
}

/** The access answer a state names; only the two access states move it off `read_write`. */
function accessFor(state: ControlState): readonly AccessEntry[] {
  switch (state) {
    case 'read-only':
      return [{ fieldId: 'f_value', access: 'read_only' }];
    case 'masked':
      return [{ fieldId: 'f_value', access: 'masked' }];
    case 'write_only':
      return [{ fieldId: 'f_value', access: 'write_only' }];
    case 'rest':
    case 'invalid':
    case 'required':
    case 'disabled':
      return [{ fieldId: 'f_value', access: 'read_write' }];
  }
}

/** A sentence a reviewer can read above the control, so the state is not guessed from chrome. */
function stateNote(state: ControlState): string {
  switch (state) {
    case 'rest':
      return 'Rest: a writable binding with no failing rule.';
    case 'invalid':
      return 'Invalid: a blocking validate rule with its catalogue message.';
    case 'required':
      return 'Required: a blocking required rule with its catalogue message.';
    case 'read-only':
      return 'Read-only: access is read_only, so the value is a static reading.';
    case 'disabled':
      return 'Disabled: an enabled rule fails, which disables the affordance.';
    case 'masked':
      return 'Masked: access withholds the value; the host supplies the stand-in text.';
    case 'write_only':
      return 'Write-only: access withholds any stored value while letting the reader write a replacement.';
  }
}

/** The host ports a story supplies: a scanner only when its args name a code to read. */
function actionsFor(args: ControlStoryArgs): HostActions | undefined {
  // A cleared text control states the empty string rather than nothing, and neither is a code a
  // scanner could read, so both leave the page with no port at all.
  const scanCode = args.scanCode?.trim() ?? '';
  if (scanCode === '') return undefined;
  return { scanBarcode: (): Promise<string> => Promise.resolve(scanCode) };
}

function ControlStory(args: ControlStoryArgs): ReactElement {
  const actions = actionsFor(args);
  const fixture = fixtureFor(args.fieldControl);
  if (fixture === undefined) {
    return (
      <p className="sb-note">
        <strong>{args.fieldControl}</strong> has no declaration the reference adapter can paint.
      </p>
    );
  }
  const locale = args.direction === 'rtl' ? 'ar' : 'en';
  const schema = schemaFor(args.fieldControl, fixture, { rules: rulesFor(args.state) });
  const width = args.device === '320' ? 20 : undefined;
  return (
    <div className={args.device === '320' ? 'sb-device-320' : undefined}>
      <p className="sb-note">
        <strong>{args.fieldControl}</strong> — {stateNote(args.state)}{' '}
        {args.direction === 'rtl' ? 'RTL locale (ar).' : 'LTR locale (en).'}{' '}
        {args.device === '320' ? '320 px device column.' : 'Auto width.'}
      </p>
      <div className="sb-surface">
        <FormStory
          key={`${args.fieldControl}-${args.state}-${args.direction}-${args.device}`}
          schema={schema}
          locale={locale}
          access={accessFor(args.state)}
          showErrors="always"
          {...(args.state === 'masked' ? { maskedDisplay: { f_value: '••••' } } : {})}
          {...(width === undefined ? {} : { width })}
          {...(fixture.needsLoader === true ? { optionSources: STORY_OPTION_SOURCES } : {})}
          {...(actions === undefined ? {} : { actions })}
        />
      </div>
    </div>
  );
}

/** The code the scanning story's host scanner reads, as a site reader would scan it. */
const DEMO_SCAN_CODE = 'TRF-2026-0142';

const meta = {
  title: 'Controls',
  component: ControlStory,
  parameters: {
    docs: {
      description: {
        component:
          "Every control in the runtime's closed `CONTROLS` tuple, painted by the package's own `RenderedForm` over a compiled schema. Use the args to move through rest, invalid, required, read-only, disabled and masked, and to switch direction and the 320 px column. The invalid and required messages are the catalogue's, not Storybook prose.",
      },
    },
  },
  args: {
    fieldControl: 'text',
    state: 'rest',
    direction: 'ltr',
    device: 'auto',
  },
  argTypes: {
    fieldControl: {
      control: 'select',
      options: CONTROLS,
      description: 'The declared control. Each named story below is one member of this tuple.',
    },
    state: {
      control: 'inline-radio',
      options: CONTROL_STATES,
      description: 'Rules and access the binding is mounted under.',
    },
    direction: {
      control: 'inline-radio',
      options: ['ltr', 'rtl'],
      description: 'The locale the form states; RTL uses the `ar` catalogue entries.',
    },
    device: {
      control: 'inline-radio',
      options: ['auto', '320'],
      description: 'The container width the form is reviewed at.',
    },
    scanCode: {
      control: 'text',
      description:
        'The code the story’s host scanner answers with. Empty for a page that supplies no scanner.',
    },
  },
} satisfies Meta<typeof ControlStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Text: Story = { args: { fieldControl: 'text' } };
export const Textarea: Story = { args: { fieldControl: 'textarea' } };
export const Email: Story = { args: { fieldControl: 'email' } };
export const Phone: Story = { args: { fieldControl: 'phone' } };
export const Url: Story = { args: { fieldControl: 'url' } };
export const Password: Story = { args: { fieldControl: 'password' } };
export const Select: Story = { args: { fieldControl: 'select' } };
export const Radio: Story = { args: { fieldControl: 'radio' } };
export const Checkbox: Story = { args: { fieldControl: 'checkbox' } };
export const Combobox: Story = { args: { fieldControl: 'combobox' } };
export const Switch: Story = { args: { fieldControl: 'switch' } };
export const Integer: Story = { args: { fieldControl: 'integer' } };
export const Slider: Story = { args: { fieldControl: 'slider' } };
export const Decimal: Story = { args: { fieldControl: 'decimal' } };
export const Duration: Story = { args: { fieldControl: 'duration' } };
export const Time: Story = { args: { fieldControl: 'time' } };
export const Address: Story = { args: { fieldControl: 'address' } };
export const Map: Story = { args: { fieldControl: 'map' } };
export const Money: Story = { args: { fieldControl: 'money' } };
export const Quantity: Story = { args: { fieldControl: 'quantity' } };
export const DateControl: Story = {
  name: 'Date',
  args: { fieldControl: 'date' },
};
export const Datetime: Story = { args: { fieldControl: 'datetime' } };
export const Barcode: Story = { args: { fieldControl: 'barcode' } };
export const BarcodeScan: Story = {
  name: 'Barcode with a scanner',
  args: { fieldControl: 'barcode', scanCode: DEMO_SCAN_CODE },
  parameters: {
    docs: {
      description: {
        story:
          'The same `barcode` declaration with a host scanner supplied, so the manual entry is accompanied by the scan trigger. Choosing it writes the code the host read through the same binding the keyboard writes. Clear the `scanCode` arg and the trigger goes away, leaving the manual entry a page with no scanner paints.',
      },
    },
  },
};
export const MediaCapture: Story = {
  args: { fieldControl: 'media_capture' },
  parameters: {
    docs: {
      description: {
        story:
          'No `HostActions.captureMedia` is supplied, so the adapter paints the read-only capability answer. A host that wants capture supplies the seam; the story does not fake one.',
      },
    },
  },
};
export const SignatureCapture: Story = {
  args: { fieldControl: 'signature_capture' },
  parameters: {
    docs: {
      description: {
        story:
          'No `HostActions.captureSignature` is supplied, so the adapter paints the read-only capability answer. The declaration is still painted and its value is still announced.',
      },
    },
  },
};
export const Multiselect: Story = { args: { fieldControl: 'multiselect' } };
export const Rank: Story = { args: { fieldControl: 'rank' } };
export const Tags: Story = { args: { fieldControl: 'tags' } };
export const Rating: Story = { args: { fieldControl: 'rating' } };
export const Likert: Story = { args: { fieldControl: 'likert' } };
export const Percentage: Story = { args: { fieldControl: 'percentage' } };
export const Timeslot: Story = { args: { fieldControl: 'timeslot' } };
