import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CapturePlatform, CaptureRecorder, CapturedMedia } from '@azx-pbc/axiom-web';
import { MediaCapture, SignatureCapture, forgetCaptureOutcome } from '@azx-pbc/axiom-web';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useEffect } from 'react';

/**
 * The two capture panels, across the states a reader actually reaches.
 *
 * The platform is the panel's own injected boundary, so a review story can show a granted camera
 * and a running recorder without a device, and the file path is driven with the same `File` and
 * `DataTransfer` a browser uses. Nothing here fakes the adapter: the panels are the shipped
 * package, and the store is the host's one function.
 */

type CaptureKind = 'photo' | 'audio' | 'video' | 'signature';
type CaptureState = 'rest' | 'required' | 'capturing' | 'captured' | 'error';
/** What the injected platform reports before the reader asks for a stream. */
type CaptureDevice = 'granted' | 'denied' | 'no-device';

interface CaptureStoryArgs {
  readonly kind: CaptureKind;
  readonly state: CaptureState;
  readonly device: CaptureDevice;
}

const REFERENCE: WireRecord = {
  id: 'm_story_1',
  sha256: 'a'.repeat(64),
  mime: 'image/png',
  byteSize: 2048,
  tags: [],
  status: 'CAPTURED',
};

async function storeMedia(media: CapturedMedia): Promise<WireRecord> {
  return {
    ...REFERENCE,
    mime: media.mime,
    byteSize: media.blob.size === 0 ? 2048 : media.blob.size,
  };
}

async function storeSignature(image: Blob): Promise<WireRecord> {
  return { ...REFERENCE, mime: 'image/png', byteSize: image.size === 0 ? 512 : image.size };
}

/** A platform that answers with the device state `device` names, and a recorder with no track. */
function storyPlatform(device: CaptureDevice): CapturePlatform {
  const stream = new MediaStream();
  const recorder: CaptureRecorder = {
    mimeType: 'audio/webm',
    state: 'inactive',
    ondataavailable: null,
    onstop: null,
    onerror: null,
    start: () => undefined,
    stop: () => undefined,
  };
  return {
    // A page without `getUserMedia` is the shape an old browser or a plain-http page gets, and
    // a refusal is the shape a reader who declined the prompt gets. Both are the platform's
    // answer, so the panel paints them without a real device either way.
    devices: device !== 'no-device',
    getUserMedia:
      device === 'denied'
        ? async () => {
            throw new DOMException('Permission denied', 'NotAllowedError');
          }
        : async () => stream,
    enumerateDevices: async () =>
      [
        { kind: 'videoinput', deviceId: 'back', groupId: 'g', label: 'Back camera' },
        { kind: 'videoinput', deviceId: 'front', groupId: 'g', label: 'Front camera' },
      ] as MediaDeviceInfo[],
    recorderMime: (kind) => (kind === 'audio' ? 'audio/webm' : 'video/webm'),
    createRecorder: () => recorder,
  };
}

function labelFor(kind: CaptureKind): string {
  return kind === 'photo' ? 'Cover photo' : kind === 'audio' ? 'Voice note' : 'Walkthrough video';
}

function acceptFor(kind: CaptureKind): readonly string[] {
  return kind === 'photo' ? ['image/*'] : kind === 'audio' ? ['audio/*'] : ['video/*'];
}

function CaptureStory({ kind, state, device }: CaptureStoryArgs): ReactElement {
  useEffect(() => {
    // Permission memory belongs to the real browser session. Each injected story platform starts
    // its own session, so a denied story cannot turn the following no-device story into a denial.
    switch (device) {
      case 'granted':
      case 'denied':
      case 'no-device':
        if (kind === 'photo' || kind === 'video') forgetCaptureOutcome('camera');
        if (kind === 'audio' || kind === 'video') forgetCaptureOutcome('microphone');
        return;
      default:
        return assertNever(device);
    }
  }, [kind, device]);
  if (kind === 'signature') {
    return (
      <SignatureCapture
        name="Signature"
        description="Sign for the visit record. Draw with your mouse or finger, type your name, or upload an image."
        required={state === 'required'}
        {...(state === 'error' ? { error: 'The signer was unreachable.' } : {})}
        store={storeSignature}
      />
    );
  }
  return (
    <MediaCapture
      name={labelFor(kind)}
      accept={acceptFor(kind)}
      required={state === 'required'}
      platform={storyPlatform(device)}
      store={storeMedia}
    />
  );
}

function buttonWith(canvas: HTMLElement, label: string): HTMLButtonElement {
  const found = [...canvas.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`no ${label} button`);
  return found;
}

async function until(predicate: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => {
      setTimeout(resolve, 40);
    });
  }
  throw new Error(`the ${what} state did not settle`);
}

/** Ask for the camera and wait for the platform's refusal to be painted. */
async function refusedCamera(canvas: HTMLElement): Promise<void> {
  buttonWith(canvas, 'Use camera').click();
  await until(() => canvas.querySelector('[role="alert"]') !== null, 'permission refusal');
}

function chooseFile(canvas: HTMLElement, file: File): void {
  const input = canvas.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('no file input');
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function typeInto(input: HTMLInputElement, value: string): void {
  // Writing through the prototype's setter bypasses React's value tracker, so the `input` event
  // below is still a change from the tracker's point of view and the panel re-reads the field.
  if (!Reflect.set(HTMLInputElement.prototype, 'value', value, input)) {
    throw new Error('the native input value setter refused the write');
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function drawStroke(canvas: HTMLCanvasElement): void {
  const rect = canvas.getBoundingClientRect();
  const x = rect.left + 24;
  const y = rect.top + rect.height / 2;
  const base = {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
  };
  canvas.dispatchEvent(
    new PointerEvent('pointerdown', { ...base, clientX: x, clientY: y, buttons: 1 }),
  );
  for (let step = 1; step <= 8; step += 1) {
    canvas.dispatchEvent(
      new PointerEvent('pointermove', {
        ...base,
        clientX: x + step * 14,
        clientY: y + (step % 2 === 0 ? 8 : -8),
        buttons: 1,
      }),
    );
  }
  canvas.dispatchEvent(
    new PointerEvent('pointerup', {
      ...base,
      clientX: x + 112,
      clientY: y,
      buttons: 0,
    }),
  );
}

interface PlayArgs {
  readonly canvasElement: HTMLElement;
  readonly args: Partial<CaptureStoryArgs>;
}

/** Drive the one interaction a state names; the rest are static readings. */
const play = async ({ canvasElement, args }: PlayArgs): Promise<void> => {
  const kind = args.kind;
  const state = args.state;
  if (kind === undefined || state === undefined) return;
  if (state === 'rest' || state === 'required') return;

  if (kind === 'signature') {
    const canvas = canvasElement.querySelector<HTMLCanvasElement>('[data-signature-canvas]');
    if (canvas === null) throw new Error('no signature canvas');
    if (state === 'capturing') {
      drawStroke(canvas);
      await until(
        () => canvasElement.querySelector('[role="status"]')?.textContent === 'Signature drawn.',
        'drawn signature',
      );
      return;
    }
    if (state === 'error') {
      buttonWith(canvasElement, 'Use this signature').click();
      await until(() => canvasElement.querySelector('[role="alert"]') !== null, 'signature error');
      return;
    }
    buttonWith(canvasElement, 'Type your name').click();
    const typed = canvasElement.querySelector<HTMLInputElement>('input[type="text"]');
    if (typed === null) throw new Error('no typed-name input');
    typeInto(typed, 'Alex Morgan');
    await until(
      () => canvasElement.querySelector('[role="status"]')?.textContent === 'Signature drawn.',
      'typed signature',
    );
    buttonWith(canvasElement, 'Use this signature').click();
    await until(
      () => canvasElement.querySelector('[role="status"]')?.textContent === 'Signature saved.',
      'stored signature',
    );
    return;
  }

  if (state === 'capturing') {
    const liveLabel =
      kind === 'photo'
        ? 'Use camera'
        : kind === 'audio'
          ? 'Use microphone'
          : 'Use camera and microphone';
    buttonWith(canvasElement, liveLabel).click();
    await until(() => canvasElement.querySelector('[data-capture="live"]') !== null, 'live device');
    if (kind !== 'photo') {
      buttonWith(canvasElement, 'Start recording').click();
      await until(
        () => canvasElement.querySelector('[data-capture="recording"]') !== null,
        'recording',
      );
    }
    return;
  }

  if (state === 'error') {
    chooseFile(
      canvasElement,
      new File([new ArrayBuffer(2048)], 'notes.txt', { type: 'text/plain' }),
    );
    await until(() => canvasElement.querySelector('[role="alert"]') !== null, 'file refusal');
    return;
  }

  const mime = kind === 'photo' ? 'image/png' : kind === 'audio' ? 'audio/webm' : 'video/webm';
  chooseFile(
    canvasElement,
    new File([new ArrayBuffer(2048)], kind === 'photo' ? 'evidence.png' : 'recording.webm', {
      type: mime,
    }),
  );
  const useLabel =
    kind === 'photo'
      ? 'Use this photo'
      : kind === 'audio'
        ? 'Use this recording'
        : 'Use this video';
  await until(
    () =>
      [...canvasElement.querySelectorAll('button')].some((b) => b.textContent?.trim() === useLabel),
    'review',
  );
  buttonWith(canvasElement, useLabel).click();
  await until(
    () => canvasElement.querySelector('[data-capture="captured"]') !== null,
    'stored media',
  );
};

const meta = {
  title: 'Capture',
  component: CaptureStory,
  parameters: {
    docs: {
      description: {
        component:
          'The media and signature panels at the package door. `rest`, `required`, `capturing`, `captured` and `error` are the visible states, and the injected platform stories a granted device, a denied permission and a page with no device at all; the store is injected too, so a reviewer sees a running timer without a camera and no bytes leave the page.',
      },
    },
  },
  args: { kind: 'photo', state: 'rest', device: 'granted' },
  argTypes: {
    kind: {
      control: 'inline-radio',
      options: ['photo', 'audio', 'video', 'signature'],
    },
    state: {
      control: 'inline-radio',
      options: ['rest', 'required', 'capturing', 'captured', 'error'],
    },
    device: {
      control: 'inline-radio',
      options: ['granted', 'denied', 'no-device'],
    },
  },
  play,
} satisfies Meta<typeof CaptureStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const PhotoRest: Story = { name: 'Photo — rest', args: { kind: 'photo', state: 'rest' } };
export const PhotoRequired: Story = {
  name: 'Photo — required',
  args: { kind: 'photo', state: 'required' },
};
export const PhotoCapturing: Story = {
  name: 'Photo — capturing',
  args: { kind: 'photo', state: 'capturing' },
};
export const PhotoCaptured: Story = {
  name: 'Photo — captured',
  args: { kind: 'photo', state: 'captured' },
};
export const PhotoError: Story = {
  name: 'Photo — error',
  args: { kind: 'photo', state: 'error' },
};
export const AudioRest: Story = { name: 'Audio — rest', args: { kind: 'audio', state: 'rest' } };
export const AudioRequired: Story = {
  name: 'Audio — required',
  args: { kind: 'audio', state: 'required' },
};
export const AudioCapturing: Story = {
  name: 'Audio — capturing',
  args: { kind: 'audio', state: 'capturing' },
};
export const AudioCaptured: Story = {
  name: 'Audio — captured',
  args: { kind: 'audio', state: 'captured' },
};
export const AudioError: Story = {
  name: 'Audio — error',
  args: { kind: 'audio', state: 'error' },
};
export const VideoRest: Story = { name: 'Video — rest', args: { kind: 'video', state: 'rest' } };
export const VideoRequired: Story = {
  name: 'Video — required',
  args: { kind: 'video', state: 'required' },
};
export const VideoCapturing: Story = {
  name: 'Video — capturing',
  args: { kind: 'video', state: 'capturing' },
};
export const VideoCaptured: Story = {
  name: 'Video — captured',
  args: { kind: 'video', state: 'captured' },
};
export const VideoError: Story = {
  name: 'Video — error',
  args: { kind: 'video', state: 'error' },
};
export const SignatureRest: Story = {
  name: 'Signature — rest',
  args: { kind: 'signature', state: 'rest' },
};
export const SignatureRequired: Story = {
  name: 'Signature — required',
  args: { kind: 'signature', state: 'required' },
};
export const SignatureCapturing: Story = {
  name: 'Signature — capturing',
  args: { kind: 'signature', state: 'capturing' },
};
export const SignatureCaptured: Story = {
  name: 'Signature — captured',
  args: { kind: 'signature', state: 'captured' },
};
export const SignatureError: Story = {
  name: 'Signature — error',
  args: { kind: 'signature', state: 'error' },
};

/** The reader declined the camera prompt; the panel states the refusal and offers to ask again. */
export const PhotoPermissionDenied: Story = {
  name: 'Photo — permission denied',
  args: { kind: 'photo', state: 'rest', device: 'denied' },
  play: async ({ canvasElement }) => {
    await refusedCamera(canvasElement);
  },
};

/** A page with no capture API at all; the panel paints its insecure-context guidance. */
export const PhotoNoDevice: Story = {
  name: 'Photo — no device',
  args: { kind: 'photo', state: 'rest', device: 'no-device' },
  play: async ({ canvasElement }) => {
    await refusedCamera(canvasElement);
  },
};
