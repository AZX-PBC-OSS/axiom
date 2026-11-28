import { forgetCaptureOutcome } from '@azx-pbc/axiom-web';
import type { CaptureDevice } from '@azx-pbc/axiom-web';

/** Every device whose session outcome the capture permission module remembers. */
const ALL_DEVICES: Readonly<Record<CaptureDevice, CaptureDevice>> = {
  camera: 'camera',
  microphone: 'microphone',
};

/** Clears the built package's capture permission memory between test cases. */
export function resetCaptureMemory(): void {
  for (const device of Object.values(ALL_DEVICES)) {
    forgetCaptureOutcome(device);
  }
}
