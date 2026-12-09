import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NATIVE_BREAKPOINTS, NativeViewportProvider, hostCopy } from '@azx-pbc/axiom-native';
import App from '../App';
import { SERVED_FIXTURES } from '../src/artifacts';
import { DEMO_SCAN_CODE } from '../src/demo-host';
import { cellWidthPercent } from './rendered-cells';

/**
 * The application at each form factor, and the workflows its default fixture list reaches.
 *
 * `react-native` resolves to `react-native-web` for this lane, so the real `App` tree, the real
 * renderer and the real controls execute against the platform's components in jsdom. The lane
 * measures no window, so every case states the screen it means with `NativeViewportProvider`,
 * which is the same seam a host embedding the application in a pane uses.
 */

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(cleanup);

/** The rail and the dock reserve these, so an expanded detail pane needs 500dp more than 840. */
const RAIL_AND_DOCK = 500;

/** A window the split view paints at, leaving the detail pane an expanded width of its own. */
const WIDE_SCREEN = NATIVE_BREAKPOINTS.expanded + RAIL_AND_DOCK;

/** The compact width every phone-height case states. */
const PHONE_SCREEN = NATIVE_BREAKPOINTS.medium - 1;

function renderAt(width: number): void {
  render(
    <NativeViewportProvider width={width}>
      <App />
    </NativeViewportProvider>,
  );
}

/** Which physical edges the split view paints its single-pixel dividers on. */
function dividerSides(): { readonly rail: string; readonly dock: string } {
  return {
    rail: paintedSide(screen.getByTestId('fixture-rail')),
    dock: paintedSide(screen.getByTestId('validation-panel')),
  };
}

function paintedSide(element: HTMLElement): string {
  const painted = ['left', 'right'].filter(
    (side) => getComputedStyle(element).getPropertyValue(`border-${side}-width`) === '1px',
  );
  if (painted.length !== 1)
    throw new Error(`expected one painted divider, found ${painted.length}`);
  return painted[0] ?? '';
}

function openFixture(name: string): void {
  fireEvent.click(screen.getByLabelText(name));
}

function inputOf(fieldId: string): HTMLInputElement {
  const input = screen.getByTestId(`control:${fieldId}:`).querySelector('input');
  if (!(input instanceof HTMLInputElement)) throw new Error(`control ${fieldId} has no input`);
  return input;
}

/** One member of the shipped Expo manifest, read from the JSON the device is built with. */
function manifestMember(...path: readonly string[]): unknown {
  let value: unknown = JSON.parse(
    readFileSync(resolve(import.meta.dirname, '..', 'app.json'), 'utf8'),
  );
  for (const key of path) {
    if (typeof value !== 'object' || value === null || !(key in value)) {
      throw new Error(`app.json states no ${path.join('.')}`);
    }
    value = (value as Readonly<Record<string, unknown>>)[key];
  }
  return value;
}

describe('the shipped manifest', () => {
  it('lets the device rotate and run on a tablet', () => {
    expect(manifestMember('expo', 'orientation')).toBe('default');
    expect(manifestMember('expo', 'ios', 'supportsTablet')).toBe(true);
  });
});

describe('the application at a compact width', () => {
  it('stacks the switcher above a single-column scrolling page', () => {
    renderAt(PHONE_SCREEN);
    const body = screen.getByTestId('screen-body');
    expect(getComputedStyle(body).flexDirection).toBe('column');
    const chrome = screen.getByTestId('screen-chrome');
    expect(within(chrome).getByLabelText('signup')).toBeDefined();
    expect(within(chrome).getByLabelText('audio-note')).toBeDefined();
    expect(screen.queryByTestId('fixture-rail')).toBeNull();
    expect(screen.getByTestId('detail-scroll')).toBeDefined();
  });

  it('keeps every destination reachable when the compact switcher exceeds the screen width', () => {
    renderAt(PHONE_SCREEN);
    const switcher = screen.getByTestId('fixture-switcher');
    expect(getComputedStyle(switcher).overflowX).toBe('auto');
    expect(within(switcher).getByLabelText('cache')).toBeDefined();
  });

  it('keeps the validation summary and panel inline in the page scroll', async () => {
    renderAt(PHONE_SCREEN);
    openFixture('signup');
    fireEvent.change(inputOf('f_full_name'), { target: { value: '' } });
    const scroll = screen.getByTestId('detail-scroll');
    const summary = await within(scroll).findByRole('alert');
    expect(summary.textContent).toContain('Full name is required');
    expect(summary.textContent).not.toContain('Full name: Full name');
    const panel = within(scroll).getByTestId('validation-panel');
    expect(within(panel).getByLabelText('Submit')).toBeDefined();
  });
});

describe('the application at a medium width', () => {
  it('splits into a fixture rail beside the scrolling detail', () => {
    renderAt(NATIVE_BREAKPOINTS.medium);
    const rail = screen.getByTestId('fixture-rail');
    expect(getComputedStyle(screen.getByTestId('screen-body')).flexDirection).toBe('row');
    expect(screen.queryByTestId('screen-chrome')).toBeNull();
    for (const fixture of SERVED_FIXTURES) {
      expect(within(rail).getByLabelText(fixture.name)).toBeDefined();
    }
    expect(within(rail).getByLabelText('scale')).toBeDefined();
    expect(within(rail).getByLabelText('cache')).toBeDefined();
  });

  it('keeps the validation panel inline in the detail scroll', () => {
    renderAt(NATIVE_BREAKPOINTS.medium);
    openFixture('signup');
    const detail = screen.getByTestId('detail-scroll');
    const panel = within(detail).getByTestId('validation-panel');
    expect(within(panel).getByLabelText('Submit')).toBeDefined();
  });

  it('opens a fixture from the rail', () => {
    renderAt(NATIVE_BREAKPOINTS.medium);
    openFixture('request-info');
    expect(screen.getByTestId('control:f_signature:')).toBeDefined();
  });
});

describe('the application at an expanded width', () => {
  it('keeps the safe area and the keyboard avoider around the split view', () => {
    renderAt(WIDE_SCREEN);
    const safeArea = screen.getByTestId('screen-safe-area');
    const keyboard = screen.getByTestId('screen-keyboard');
    const body = screen.getByTestId('screen-body');
    expect(safeArea.contains(keyboard)).toBe(true);
    expect(keyboard.contains(body)).toBe(true);
    expect(body.contains(screen.getByTestId('fixture-rail'))).toBe(true);
  });

  it('applies the safe-area insets the provider measures', async () => {
    // jsdom has no CSS safe-area environment, so answer the provider's hidden measurement element
    // with device-like values. The real provider, context and SafeAreaView still own the path.
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = computed(element, pseudo);
      if (element instanceof HTMLElement && element.style.transitionProperty === 'padding') {
        Object.defineProperties(style, {
          paddingTop: { value: '24px' },
          paddingRight: { value: '7px' },
          paddingBottom: { value: '16px' },
          paddingLeft: { value: '5px' },
        });
      }
      return style;
    });
    renderAt(WIDE_SCREEN);

    const safeArea = screen.getByTestId('screen-safe-area');
    await waitFor(() => {
      expect(getComputedStyle(safeArea).paddingTop).toBe('24px');
    });
    const painted = getComputedStyle(safeArea);
    expect(painted.paddingRight).toBe('7px');
    expect(painted.paddingBottom).toBe('16px');
    expect(painted.paddingLeft).toBe('5px');
  });

  it('docks the validation summary and panel beside the scrolling form', async () => {
    renderAt(WIDE_SCREEN);
    openFixture('signup');
    fireEvent.change(inputOf('f_full_name'), { target: { value: '' } });
    const panel = screen.getByTestId('validation-panel');
    const form = screen.getByTestId('form-detail');
    expect(form.contains(panel)).toBe(true);
    // The panel does not scroll away with the form: it is a sibling of the detail scroller, not
    // one of its children.
    expect(
      within(screen.getByTestId('detail-scroll')).queryByTestId('validation-panel'),
    ).toBeNull();
    const summary = await within(panel).findByRole('alert');
    expect(summary.textContent).toContain('Full name is required');
    expect(summary.textContent).not.toContain('Full name: Full name');
    expect(within(panel).getByLabelText('Submit')).toBeDefined();
  });

  it('paints authored columns at the detail pane width', () => {
    renderAt(WIDE_SCREEN);
    openFixture('audio-note');
    expect(cellWidthPercent('f_voice_note')).toBe(50);
    expect(cellWidthPercent('f_written_note')).toBe(50);
  });

  it('stacks authored columns when the rail and the dock leave the pane a compact width', () => {
    // The window is expanded, so an authored two-column section would keep its columns if the
    // form were painted at the screen; the pane it is actually painted in is 340dp.
    renderAt(NATIVE_BREAKPOINTS.expanded);
    openFixture('audio-note');
    expect(cellWidthPercent('f_voice_note')).toBe(100);
    expect(cellWidthPercent('f_written_note')).toBe(100);
  });

  it('uses the pane band when the host explicitly states the screen band', () => {
    render(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.expanded} sizeClass="expanded">
        <App />
      </NativeViewportProvider>,
    );
    openFixture('audio-note');

    expect(cellWidthPercent('f_voice_note')).toBe(100);
    expect(cellWidthPercent('f_written_note')).toBe(100);
  });

  it('keeps the rail and the submit control at the touch-target floor', () => {
    renderAt(WIDE_SCREEN);
    openFixture('signup');
    const rail = screen.getByTestId('fixture-rail');
    for (const name of ['signup', 'audio-note', 'scale', 'cache']) {
      const target = getComputedStyle(within(rail).getByLabelText(name));
      expect(Number.parseFloat(target.minHeight)).toBe(44);
      expect(Number.parseFloat(target.minWidth)).toBe(44);
    }
    const submit = getComputedStyle(
      within(screen.getByTestId('validation-panel')).getByLabelText('Submit'),
    );
    expect(Number.parseFloat(submit.minHeight)).toBe(44);
    expect(Number.parseFloat(submit.minWidth)).toBe(44);
  });

  it('states the reading language and mirrors the split-view dividers with it', () => {
    renderAt(WIDE_SCREEN);
    openFixture('signup');
    const body = screen.getByTestId('screen-body');
    expect(body.getAttribute('lang')).toBe('en');
    expect(body.getAttribute('dir')).toBe('ltr');
    expect(dividerSides()).toEqual({ rail: 'right', dock: 'left' });

    fireEvent.click(screen.getByLabelText('ar'));

    // The language and direction of the form are facts about the whole screen: a screen reader
    // voices the Arabic form as Arabic, and the row runs from the right.
    expect(body.getAttribute('lang')).toBe('ar');
    expect(body.getAttribute('dir')).toBe('rtl');
    // The rail's divider faces the detail pane and the dock's faces the form, whichever way the
    // row runs: logical edges keep both on the pane seam instead of off the window edge.
    expect(dividerSides()).toEqual({ rail: 'left', dock: 'right' });
  });
});

describe('a device that changes form factor', () => {
  it('keeps the answer a reader already typed when it rotates in and out of the split view', () => {
    const view = render(
      <NativeViewportProvider width={PHONE_SCREEN}>
        <App />
      </NativeViewportProvider>,
    );
    openFixture('signup');
    fireEvent.change(inputOf('f_full_name'), { target: { value: 'Grace Hopper' } });

    view.rerender(
      <NativeViewportProvider width={WIDE_SCREEN}>
        <App />
      </NativeViewportProvider>,
    );
    expect(screen.getByTestId('fixture-rail')).toBeDefined();
    expect(inputOf('f_full_name').value).toBe('Grace Hopper');

    view.rerender(
      <NativeViewportProvider width={PHONE_SCREEN}>
        <App />
      </NativeViewportProvider>,
    );
    expect(screen.getByTestId('screen-chrome')).toBeDefined();
    expect(inputOf('f_full_name').value).toBe('Grace Hopper');
  });

  it('keeps a section the reader opened when it rotates into the split view', () => {
    const view = render(
      <NativeViewportProvider width={PHONE_SCREEN}>
        <App />
      </NativeViewportProvider>,
    );
    openFixture('signup');
    expect(screen.queryByTestId('control:f_staff_notes:')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show Staff use' }));
    expect(screen.getByTestId('control:f_staff_notes:')).toBeDefined();

    view.rerender(
      <NativeViewportProvider width={WIDE_SCREEN}>
        <App />
      </NativeViewportProvider>,
    );

    // The section is the controls' own state, not the session's: it survives only while the
    // rendered form keeps its place in the tree across the band change.
    expect(screen.getByTestId('control:f_staff_notes:')).toBeDefined();
  });

  it('keeps the answer when the dock appears beside the form', () => {
    const view = render(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.medium}>
        <App />
      </NativeViewportProvider>,
    );
    openFixture('signup');
    fireEvent.change(inputOf('f_full_name'), { target: { value: 'Grace Hopper' } });

    view.rerender(
      <NativeViewportProvider width={WIDE_SCREEN}>
        <App />
      </NativeViewportProvider>,
    );

    // The panel is no longer inside the detail scroller, so the dock is the state that arrived.
    expect(
      within(screen.getByTestId('detail-scroll')).queryByTestId('validation-panel'),
    ).toBeNull();
    expect(inputOf('f_full_name').value).toBe('Grace Hopper');
  });

  it('keeps the submission report when the dock appears beside the form', async () => {
    const view = render(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.medium}>
        <App />
      </NativeViewportProvider>,
    );
    openFixture('signup');
    fireEvent.click(screen.getByLabelText('Submit'));
    const report = await screen.findByTestId('report');
    const submitted = report.textContent;

    view.rerender(
      <NativeViewportProvider width={WIDE_SCREEN}>
        <App />
      </NativeViewportProvider>,
    );

    expect(screen.getByTestId('report').textContent).toBe(submitted);
  });

  it('commits a scan that settles after the device changes band', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const view = render(
      <NativeViewportProvider width={NATIVE_BREAKPOINTS.medium}>
        <App actions={{ scanBarcode: () => pending.promise }} />
      </NativeViewportProvider>,
    );
    openFixture('barcode-entry');
    fireEvent.click(screen.getByLabelText('Scan barcode for Asset barcode'));
    expect(screen.getByTestId('barcode-scanning:f_asset_code:').textContent).toBe(
      'Scanning barcode…',
    );

    view.rerender(
      <NativeViewportProvider width={WIDE_SCREEN}>
        <App actions={{ scanBarcode: () => pending.promise }} />
      </NativeViewportProvider>,
    );
    expect(screen.getByTestId('barcode-scanning:f_asset_code:').textContent).toBe(
      'Scanning barcode…',
    );
    pending.resolve('ROTATED-1');

    await waitFor(() => {
      expect(inputOf('f_asset_code').value).toBe('ROTATED-1');
    });
    expect(screen.getByTestId('barcode-scanning:f_asset_code:').textContent).toBe('');
  });
});

describe('the default fixture list', () => {
  const copy = hostCopy('en');

  it('reaches the barcode workflow without a host scanner', async () => {
    renderAt(PHONE_SCREEN);
    openFixture('barcode-entry');
    const scan = screen.getByLabelText(copy.scanBarcode('Asset barcode'));

    fireEvent.click(scan);

    await waitFor(() => {
      expect(inputOf('f_asset_code').value).toBe(DEMO_SCAN_CODE);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reaches the audio capture workflow without a host recorder', async () => {
    renderAt(PHONE_SCREEN);
    openFixture('audio-note');

    fireEvent.click(screen.getByLabelText(`Voice note: ${copy.attachMedia()}`));

    // The declaration accepts `audio/*` only, so a reference of any other media type would be
    // refused with the control's constraint sentence instead of stored. The remove control the
    // capture reveals is the form holding the reference.
    await waitFor(() => {
      expect(screen.getByLabelText(copy.removeMedia('Voice note'))).toBeDefined();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('leaves a caller-supplied capability in place', async () => {
    render(
      <NativeViewportProvider width={PHONE_SCREEN}>
        <App actions={{ scanBarcode: () => Promise.resolve('HOST-9999') }} />
      </NativeViewportProvider>,
    );
    openFixture('barcode-entry');

    fireEvent.click(screen.getByLabelText(copy.scanBarcode('Asset barcode')));

    await waitFor(() => {
      expect(inputOf('f_asset_code').value).toBe('HOST-9999');
    });
  });

  it('lets a caller recorder override the demo without removing the demo scanner', async () => {
    const requests: unknown[] = [];
    render(
      <NativeViewportProvider width={PHONE_SCREEN}>
        <App
          actions={{
            captureMedia: (_fieldId, request) => {
              requests.push(request);
              return Promise.resolve({
                id: 'host_audio',
                sha256: 'a'.repeat(64),
                mime: 'audio/wav',
                byteSize: 12,
                tags: [],
                status: 'CAPTURED',
              });
            },
          }}
        />
      </NativeViewportProvider>,
    );
    openFixture('audio-note');

    fireEvent.click(screen.getByLabelText(`Voice note: ${copy.attachMedia()}`));

    await waitFor(() => {
      expect(screen.getByLabelText(copy.removeMedia('Voice note'))).toBeDefined();
    });
    expect(requests).toEqual([
      { label: 'Voice note', accept: ['audio/*'], signal: expect.any(AbortSignal) },
    ]);
    openFixture('barcode-entry');
    expect(screen.getByLabelText(copy.scanBarcode('Asset barcode'))).toBeDefined();
  });
});
