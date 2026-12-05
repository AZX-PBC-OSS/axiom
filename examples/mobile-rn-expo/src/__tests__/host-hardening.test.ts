import { describe, expect, it } from 'vitest';
import { getInputHints } from '@azx-pbc/axiom-react';
import type { RenderControlNode } from '@azx-pbc/axiom-react';
import { isRecord } from '@azx-pbc/axiom-runtime';
import appConfig from '../../app.json';
import { HOST_COPY_LOCALES, hostCopy } from '@azx-pbc/axiom-native/copy';
import { controlA11yProps, toNativeProps } from '@azx-pbc/axiom-native/projection';
import { hostChrome } from '../host-chrome';

/**
 * Pure platform-configuration, projection, and localization guards for the native device host.
 *
 * Runs inside the app's own Hermes/RN-typed project (`tsconfig.json`, no Node/DOM globals) to pin
 * the Android soft-input resize setting in `app.json`, `controlA11yProps` composing
 * `accessibilityHint` alongside `aria-describedby` and `aria-invalid`, and the nine-locale copy
 * the renderer and the shell read.
 */

describe('Android keyboard avoidance configuration (W-053)', () => {
  it('pins expo.android.softwareKeyboardLayoutMode to resize in app.json', () => {
    const parsed: unknown = appConfig;
    expect(isRecord(parsed)).toBe(true);
    if (!isRecord(parsed)) return;
    const expo = parsed['expo'];
    expect(isRecord(expo)).toBe(true);
    if (!isRecord(expo)) return;
    const android = expo['android'];
    expect(isRecord(android)).toBe(true);
    if (!isRecord(android)) return;
    expect(android['softwareKeyboardLayoutMode']).toBe('resize');
  });
});

describe('controlA11yProps error hint and invalid projection (W-049)', () => {
  const fieldNode: RenderControlNode = {
    kind: 'field',
    nodeId: 'layout[0].children[0]',
    fieldId: 'f_email',
    label: 'Email',
    control: 'email',
    colSpan: 1,
    declaration: {
      fieldId: 'f_email',
      primitive: 'string',
      control: 'email',
      labelKey: 'l.email',
    },
    hints: getInputHints('email'),
  };

  it('wires accessibilityHint, aria-describedby, and aria-invalid when NativeNodeProps.invalid is true', () => {
    const projected = toNativeProps(fieldNode, {
      showError: true,
      disabled: false,
      a11y: { required: true },
    });
    expect(projected.invalid).toBe(true);
    const a11y = controlA11yProps(projected, {
      errorHint: 'Email is required',
      describedBy: 'f_email-error',
    });
    expect(a11y).toEqual({
      accessibilityLabel: 'Email (required)',
      accessibilityHint: 'Email is required',
      'aria-describedby': 'f_email-error',
      'aria-invalid': true,
    });
  });

  it('links a non-blocking warning in hint and aria-describedby without marking aria-invalid', () => {
    const projected = toNativeProps(fieldNode, {
      showError: false,
      disabled: false,
      a11y: { required: false },
    });
    expect(projected.invalid).toBe(false);
    const a11y = controlA11yProps(projected, {
      errorHint: 'This does not look like an email.',
      describedBy: 'f_email-error',
    });
    expect(a11y).toEqual({
      accessibilityLabel: 'Email',
      accessibilityHint: 'This does not look like an email.',
      'aria-describedby': 'f_email-error',
    });
    expect('aria-invalid' in a11y).toBe(false);
  });
});

describe('prerequisite dependency copy across all nine locales (W-052)', () => {
  it.each(HOST_COPY_LOCALES)(
    'states missing prerequisite labels and handles an empty list in %s',
    (locale) => {
      const copy = hostCopy(locale);
      const named = copy.optionsNeedDependencies(['Start date', 'End date']);
      expect(named).toContain('Start date');
      expect(named).toContain('End date');
      expect(named).not.toBe(copy.emptyOptions());
      const generic = copy.optionsNeedDependencies([]);
      expect(generic).not.toBe('');
      if (locale !== 'en') {
        expect(named).not.toBe(hostCopy('en').optionsNeedDependencies(['Start date', 'End date']));
        expect(generic).not.toBe(hostCopy('en').optionsNeedDependencies([]));
      }
    },
  );
});

describe('the shell copy across all nine locales', () => {
  it.each(HOST_COPY_LOCALES)('states every shell sentence in %s', (locale) => {
    const chrome = hostChrome(locale);
    for (const sentence of Object.values(chrome)) {
      expect(sentence.trim(), `${locale}: ${sentence}`).not.toBe('');
    }
    if (locale !== 'en') {
      const english = new Map(Object.entries(hostChrome('en')));
      for (const [key, sentence] of Object.entries(chrome)) {
        expect(sentence, `${locale}:${key}`).not.toBe(english.get(key));
      }
    }
  });

  it('reads the language of a regional, underscored, or padded tag', () => {
    expect(hostChrome('es-MX').title).toBe(hostChrome('es').title);
    expect(hostChrome('PT_br').title).toBe(hostChrome('pt').title);
    expect(hostChrome('  fr  ').title).toBe(hostChrome('fr').title);
  });

  it('reads English for no locale and for one the table does not carry', () => {
    expect(hostChrome(undefined)).toBe(hostChrome('en'));
    expect(hostChrome('ja')).toBe(hostChrome('en'));
  });
});
