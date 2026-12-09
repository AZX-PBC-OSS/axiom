import { describe, expect, it } from 'vitest';
import { CONTROLS } from '@azx-pbc/axiom-runtime';
import type { Control } from '@azx-pbc/axiom-runtime';
import { getInputHints } from '@azx-pbc/axiom-react';
import type {
  NativeKeyboardType,
  NativeTextContentType,
  WebInputMode,
  WebInputType,
} from '@azx-pbc/axiom-react';

/** What one control's platform hints must be, field by field. */
interface ExpectedHints {
  readonly web: {
    readonly type: WebInputType;
    /** `undefined` where the platform ignores a soft-keyboard hint, as it does for a date. */
    readonly inputMode: WebInputMode | undefined;
    readonly autoComplete: string;
    readonly autoCorrect?: 'on' | 'off';
    readonly autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  };
  readonly native: {
    readonly keyboardType: NativeKeyboardType;
    readonly textContentType: NativeTextContentType;
    readonly secureTextEntry?: boolean;
  };
}

/**
 * The whole control union, stated once.
 *
 * A `Record<Control, …>` makes a control the runtime gains without an entry a typecheck
 * failure, and every entry below is the answer a host applies to an `<input>` or a `TextInput`.
 */
const EXPECTED_HINTS: Record<Control, ExpectedHints> = {
  text: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  textarea: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  email: {
    web: { type: 'email', inputMode: 'email', autoComplete: 'email' },
    native: { keyboardType: 'email-address', textContentType: 'emailAddress' },
  },
  phone: {
    web: { type: 'tel', inputMode: 'tel', autoComplete: 'tel' },
    native: { keyboardType: 'phone-pad', textContentType: 'telephoneNumber' },
  },
  url: {
    web: { type: 'url', inputMode: 'url', autoComplete: 'url' },
    native: { keyboardType: 'url', textContentType: 'URL' },
  },
  select: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  radio: {
    web: { type: 'radio', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  checkbox: {
    web: { type: 'checkbox', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  combobox: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  switch: {
    web: { type: 'checkbox', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  integer: {
    web: { type: 'text', inputMode: 'numeric', autoComplete: 'off' },
    native: { keyboardType: 'number-pad', textContentType: 'none' },
  },
  // A canonical decimal is text on the wire, so the control asks for a decimal keypad over a
  // text input rather than handing the browser a binary float.
  decimal: {
    web: { type: 'text', inputMode: 'decimal', autoComplete: 'off' },
    native: { keyboardType: 'decimal-pad', textContentType: 'none' },
  },
  money: {
    web: { type: 'text', inputMode: 'decimal', autoComplete: 'off' },
    native: { keyboardType: 'decimal-pad', textContentType: 'none' },
  },
  percentage: {
    web: { type: 'text', inputMode: 'decimal', autoComplete: 'off' },
    native: { keyboardType: 'decimal-pad', textContentType: 'none' },
  },
  date: {
    web: { type: 'date', inputMode: undefined, autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  datetime: {
    web: { type: 'datetime-local', inputMode: undefined, autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  media_capture: {
    web: { type: 'file', inputMode: undefined, autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  // A signature is drawn, not autofilled: `name` would offer iOS contact-name suggestions for
  // a value no keyboard can produce.
  signature_capture: {
    web: { type: 'text', inputMode: undefined, autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  multiselect: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  rank: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  tags: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  rating: {
    web: { type: 'range', inputMode: 'numeric', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  likert: {
    web: { type: 'radio', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  quantity: {
    // A quantity is canonical decimal text with a unit; the numeric keypad leaves the unit to
    // the control's own picker rather than asking the platform to guess one.
    web: { type: 'text', inputMode: 'decimal', autoComplete: 'off' },
    native: { keyboardType: 'decimal-pad', textContentType: 'none' },
  },
  slider: {
    web: { type: 'range', inputMode: 'numeric', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  duration: {
    web: { type: 'text', inputMode: 'numeric', autoComplete: 'off' },
    native: { keyboardType: 'number-pad', textContentType: 'none' },
  },
  time: {
    web: { type: 'text', inputMode: 'numeric', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  address: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'street-address' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  map: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  // A barcode entry is manual text a device may also fill: the platform must not autofill,
  // correct or capitalise it, because one changed character is a different code.
  barcode: {
    web: {
      type: 'text',
      inputMode: 'text',
      autoComplete: 'off',
      autoCorrect: 'off',
      autoCapitalize: 'none',
    },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
  password: {
    web: {
      type: 'password',
      inputMode: 'text',
      autoComplete: 'current-password',
      autoCorrect: 'off',
      autoCapitalize: 'none',
    },
    native: { keyboardType: 'default', textContentType: 'none', secureTextEntry: true },
  },
  timeslot: {
    web: { type: 'text', inputMode: 'text', autoComplete: 'off' },
    native: { keyboardType: 'default', textContentType: 'none' },
  },
};

const HINT_CASES = CONTROLS.map((control) => [control, EXPECTED_HINTS[control]] as const);

describe('getInputHints', () => {
  it('covers the closed control union exactly', () => {
    const named = CONTROLS.flatMap((control) => {
      const controlName = getInputHints(control).control;
      return controlName === undefined ? [] : [controlName];
    }).sort();
    expect(named).toEqual([...CONTROLS].sort());
    // The table states every arm, and no arm it could not be asked about.
    expect(Object.keys(EXPECTED_HINTS).sort()).toEqual([...CONTROLS].sort());
  });

  it('is pure and module-cached', () => {
    for (const control of CONTROLS) {
      const first = getInputHints(control);
      expect(getInputHints(control)).toBe(first);
      expect(Object.isFrozen(first)).toBe(true);
      expect(Object.isFrozen(first.web)).toBe(true);
      expect(Object.isFrozen(first.native)).toBe(true);
    }
  });

  it('gives a container binding a defined neutral answer', () => {
    const container = getInputHints(undefined);
    expect(container.control).toBeUndefined();
    expect(container.web.type).toBe('text');
    expect(container.native.keyboardType).toBe('default');
    expect(getInputHints(undefined)).toBe(container);
  });

  it.each(HINT_CASES)('%s declares the platform hints it needs', (control, expected) => {
    const hints = getInputHints(control);
    expect(hints.web).toEqual(expected.web);
    expect(hints.native.keyboardType).toBe(expected.native.keyboardType);
    expect(hints.native.textContentType).toBe(expected.native.textContentType);
    expect(hints.native.secureTextEntry).toBe(expected.native.secureTextEntry);
  });

  it('gives a barcode the manual-entry hints a scanner replaces', () => {
    // The hint is what a renderer applies to a text entry when no host scan capability exists,
    // so it is pinned whole: a symbology is case-sensitive and never autofilled or corrected.
    expect(getInputHints('barcode')).toEqual({
      control: 'barcode',
      web: {
        type: 'text',
        inputMode: 'text',
        autoComplete: 'off',
        autoCorrect: 'off',
        autoCapitalize: 'none',
      },
      native: { keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' },
    });
  });

  it('uses the creating-a-credential autofill purpose only when the host asks', () => {
    const current = getInputHints('password');
    const creating = getInputHints('password', { passwordPurpose: 'new' });
    expect(current.web.autoComplete).toBe('current-password');
    expect(creating.web.autoComplete).toBe('new-password');
    // Both purposes mask the entry and suppress correction; only the autofill purpose differs.
    expect(creating.native.secureTextEntry).toBe(true);
    expect(creating.web.autoCorrect).toBe('off');
    expect(creating.web.autoCapitalize).toBe('none');
    expect(getInputHints('password', { passwordPurpose: 'new' })).toBe(creating);
  });

  it('names every control it is asked about', () => {
    for (const control of CONTROLS) {
      expect(getInputHints(control).control).toBe(control satisfies Control);
    }
  });
});
