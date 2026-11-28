// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetCaptureOutcome } from '@azx-pbc/axiom-web';
import captureMeta from './Capture.stories';

/** The capture stories' injected platform must not inherit another story's permission answer. */
beforeEach(() => {
  vi.stubGlobal('MediaStream', class {});
  forgetCaptureOutcome('camera');
});

afterEach(() => {
  cleanup();
  forgetCaptureOutcome('camera');
});

describe('the capture platform stories', () => {
  it('shows the no-device guidance after the permission-denied story', async () => {
    const Surface = captureMeta.component;
    if (Surface === undefined) throw new Error('the capture story has no surface');

    const denied = render(<Surface kind="photo" state="rest" device="denied" />);
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    expect(await screen.findByText(/Camera access is blocked for this site/u)).toBeDefined();
    denied.unmount();

    render(<Surface kind="photo" state="rest" device="no-device" />);
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));

    expect(await screen.findByText(/access need a secure page/u)).toBeDefined();
    expect(screen.queryByText(/Camera access is blocked for this site/u)).toBeNull();
  });
});
