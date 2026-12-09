import { assertNever } from '@azx-pbc/axiom-runtime';
import type { Control } from '@azx-pbc/axiom-runtime';

/**
 * The keyboard and autofill hints a control asks a host to apply.
 *
 * A binding is target-neutral: it cannot know whether it is rendering an `<input>` or a React
 * Native `TextInput`, and it must not import either platform's types to find out. So both
 * answers are returned together and the host applies the half its platform understands.
 */
export interface InputHints {
  /** The declared control these hints were resolved for; `undefined` for a container. */
  readonly control: Control | undefined;
  readonly web: WebInputHints;
  readonly native: NativeInputHints;
}

/** What a Web host puts on an `<input>`; the element itself stays the host's choice. */
export interface WebInputHints {
  readonly type: WebInputType;
  readonly inputMode?: WebInputMode;
  readonly autoComplete: string;
  /**
   * Whether the platform should offer spelling corrections. A password must not: a suggestion
   * bubble over a secret would expose the entry to the surrounding sentence.
   */
  readonly autoCorrect?: 'on' | 'off';
  /** Whether the platform should capitalise the first letter or each word. */
  readonly autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
}

export type WebInputType =
  | 'text'
  | 'email'
  | 'tel'
  | 'url'
  | 'number'
  | 'date'
  | 'datetime-local'
  | 'checkbox'
  | 'radio'
  | 'file'
  | 'range'
  | 'password';

export type WebInputMode = 'text' | 'decimal' | 'numeric' | 'tel' | 'email' | 'url';

/** What a React Native host puts on a `TextInput`. */
export interface NativeInputHints {
  readonly keyboardType: NativeKeyboardType;
  readonly textContentType: NativeTextContentType;
  readonly autoCapitalize: NativeAutoCapitalize;
  /** Whether the platform masks the entry, as a React Native `TextInput`'s secure entry does. */
  readonly secureTextEntry?: boolean;
}

export type NativeKeyboardType =
  | 'default'
  | 'numeric'
  | 'number-pad'
  | 'decimal-pad'
  | 'email-address'
  | 'phone-pad'
  | 'url';

export type NativeTextContentType =
  | 'none'
  | 'name'
  | 'emailAddress'
  | 'telephoneNumber'
  | 'URL'
  | 'oneTimeCode';

export type NativeAutoCapitalize = 'none' | 'sentences' | 'words' | 'characters';

/**
 * One entry per declared control, checked against the closed union.
 *
 * This is the only control-to-hint authority: a control the compiler adds without an entry
 * fails typecheck here, so no input can fall back to a hint nobody decided.
 */
const CONTROL_HINTS: Record<Control, InputHints> = {
  text: hints(
    'text',
    web({ type: 'text', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'sentences' }),
  ),
  textarea: hints(
    'textarea',
    web({ type: 'text', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'sentences' }),
  ),
  email: hints(
    'email',
    web({ type: 'email', inputMode: 'email', autoComplete: 'email' }),
    native({
      keyboardType: 'email-address',
      textContentType: 'emailAddress',
      autoCapitalize: 'none',
    }),
  ),
  phone: hints(
    'phone',
    web({ type: 'tel', inputMode: 'tel', autoComplete: 'tel' }),
    native({
      keyboardType: 'phone-pad',
      textContentType: 'telephoneNumber',
      autoCapitalize: 'none',
    }),
  ),
  url: hints(
    'url',
    web({ type: 'url', inputMode: 'url', autoComplete: 'url' }),
    native({ keyboardType: 'url', textContentType: 'URL', autoCapitalize: 'none' }),
  ),
  select: hints(
    'select',
    web({ type: 'text', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  radio: hints(
    'radio',
    web({ type: 'radio', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  checkbox: hints(
    'checkbox',
    web({ type: 'checkbox', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  combobox: hints(
    'combobox',
    web({ type: 'text', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  switch: hints(
    'switch',
    web({ type: 'checkbox', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  integer: hints(
    'integer',
    // Text, not `number`: a `number` element sanitises the entry before React sees it, so a
    // buffered control never receives `12.` or a rejected keystroke and writes `null` instead.
    // `inputMode` keeps the numeric keypad; the value pipeline owns the parse.
    web({ type: 'text', inputMode: 'numeric', autoComplete: 'off' }),
    native({ keyboardType: 'number-pad', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  decimal: hints(
    'decimal',
    // A canonical decimal is text, not a JSON float: `type="number"` would hand the control a
    // binary approximation of the string the wire contract carries.
    web({ type: 'text', inputMode: 'decimal', autoComplete: 'off' }),
    native({ keyboardType: 'decimal-pad', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  money: hints(
    'money',
    web({ type: 'text', inputMode: 'decimal', autoComplete: 'off' }),
    native({ keyboardType: 'decimal-pad', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  percentage: hints(
    'percentage',
    web({ type: 'text', inputMode: 'decimal', autoComplete: 'off' }),
    native({ keyboardType: 'decimal-pad', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  date: hints(
    'date',
    web({ type: 'date', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  datetime: hints(
    'datetime',
    web({ type: 'datetime-local', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  media_capture: hints(
    'media_capture',
    web({ type: 'file', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  signature_capture: hints(
    'signature_capture',
    web({ type: 'text', autoComplete: 'off' }),
    // A signature is drawn, not autofilled: `name` would offer iOS contact-name suggestions
    // for a value no keyboard can produce.
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  multiselect: hints(
    'multiselect',
    web({ type: 'text', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  rank: hints(
    'rank',
    web({ type: 'text', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  tags: hints(
    'tags',
    web({ type: 'text', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'sentences' }),
  ),
  rating: hints(
    'rating',
    web({ type: 'range', inputMode: 'numeric', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  likert: hints(
    'likert',
    web({ type: 'radio', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  quantity: hints(
    'quantity',
    // A measured amount is canonical text with a unit, so the keyboard is decimal and the
    // element stays text: a `number` element would sanitise the entry before React sees it.
    web({ type: 'text', inputMode: 'decimal', autoComplete: 'off' }),
    native({ keyboardType: 'decimal-pad', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  slider: hints(
    'slider',
    // A range input carries a numeric value; `range` is the native affordance a slider names.
    web({ type: 'range', inputMode: 'numeric', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  duration: hints(
    'duration',
    web({ type: 'text', inputMode: 'numeric', autoComplete: 'off' }),
    native({ keyboardType: 'number-pad', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  time: hints(
    'time',
    web({ type: 'text', inputMode: 'numeric', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  address: hints(
    'address',
    web({ type: 'text', inputMode: 'text', autoComplete: 'street-address' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'words' }),
  ),
  map: hints(
    'map',
    web({ type: 'text', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  barcode: hints(
    'barcode',
    // A barcode is text the reader entered or a device decoded: the platform must not autofill,
    // correct or capitalise it, because a single changed character is a different code. It is
    // also not `tel` or `numeric`, since a symbology may carry letters.
    web({
      type: 'text',
      inputMode: 'text',
      autoComplete: 'off',
      autoCorrect: 'off',
      autoCapitalize: 'none',
    }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
  password: passwordHints('current-password'),
  timeslot: hints(
    'timeslot',
    web({ type: 'text', inputMode: 'text', autoComplete: 'off' }),
    native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
  ),
};

/** The purpose a password entry serves: an existing credential, or one being created. */
export type PasswordPurpose = 'current' | 'new';

/**
 * What the host knows about a control beyond the control hint itself.
 *
 * A hint is semantic and cannot state whether a password field signs in or creates an account;
 * only the page knows that. The default is `current-password`, the answer that never offers to
 * save a secret the user did not create here.
 */
export interface InputHintOptions {
  readonly passwordPurpose?: PasswordPurpose | undefined;
}

/** The creating-a-credential spelling of the password hints, cached beside the default. */
const PASSWORD_NEW_HINTS: InputHints = passwordHints('new-password');

/**
 * The hints of a container binding, which holds rows or members and no input of its own.
 *
 * A host that binds a container still reads `hints` — `useField` returns the same shape for
 * every binding — so the undefined control has a defined, neutral answer rather than throwing
 * inside a render.
 */
const CONTAINER_HINTS: InputHints = hints(
  undefined,
  web({ type: 'text', autoComplete: 'off' }),
  native({ keyboardType: 'default', textContentType: 'none', autoCapitalize: 'none' }),
);

/**
 * The hints one control declares, or the neutral container answer for none.
 *
 * Pure and module-cached: the same control returns the same frozen object, so a control may
 * use the result as a memo key without allocating one per render.
 */
export function getInputHints(
  control: Control | undefined,
  options?: InputHintOptions,
): InputHints {
  if (control === undefined) return CONTAINER_HINTS;
  if (control === 'password' && options?.passwordPurpose === 'new') return PASSWORD_NEW_HINTS;
  // Every declared control has an entry above. The switch is the total lookup: a control the
  // union gains without a table entry is a typecheck failure in both places rather than a
  // control that silently renders with no hints.
  switch (control) {
    case 'text':
    case 'textarea':
    case 'email':
    case 'phone':
    case 'url':
    case 'select':
    case 'radio':
    case 'checkbox':
    case 'combobox':
    case 'switch':
    case 'integer':
    case 'decimal':
    case 'money':
    case 'percentage':
    case 'date':
    case 'datetime':
    case 'media_capture':
    case 'signature_capture':
    case 'multiselect':
    case 'rank':
    case 'tags':
    case 'rating':
    case 'likert':
    case 'timeslot':
    case 'quantity':
    case 'slider':
    case 'duration':
    case 'time':
    case 'address':
    case 'map':
    case 'barcode':
    case 'password':
      return CONTROL_HINTS[control];
    default:
      return assertNever(control);
  }
}

/**
 * The password hints, differing only in the autofill purpose the host names.
 *
 * A secret is never autocorrected or autocapitalised by the platform, and React Native masks it
 * through secure entry rather than a platform-specific component.
 */
function passwordHints(autoComplete: string): InputHints {
  return hints(
    'password',
    web({
      type: 'password',
      inputMode: 'text',
      autoComplete,
      autoCorrect: 'off',
      autoCapitalize: 'none',
    }),
    native({
      keyboardType: 'default',
      textContentType: 'none',
      autoCapitalize: 'none',
      secureTextEntry: true,
    }),
  );
}

function web(hints: WebInputHints): WebInputHints {
  return Object.freeze(hints);
}

function native(hints: NativeInputHints): NativeInputHints {
  return Object.freeze(hints);
}

function hints(
  control: Control | undefined,
  webHints: WebInputHints,
  nativeHints: NativeInputHints,
): InputHints {
  return Object.freeze({
    control,
    web: webHints,
    native: nativeHints,
  });
}
