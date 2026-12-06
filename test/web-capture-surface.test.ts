import { describe, expect, it } from 'vitest';
import {
  CAPTURE_COPY_LOCALES,
  DEFAULT_CAPTURE_MESSAGES,
  captureKinds,
  captureMessages,
  fileAccept,
  hasLiveSource,
  kindNoun,
} from '@azx-pbc/axiom-web';
import type { CaptureDevice, CaptureMediaKind, CaptureMessages } from '@azx-pbc/axiom-web';

/**
 * The capture panels' published vocabulary: what a declaration admits, and what the panel says.
 *
 * A `media_capture` field states an `accept` list and nothing else, so the list is the whole
 * answer to which sources the panel offers. The mapping from that list to kinds is therefore a
 * contract a host reads before it paints anything, and the four functions are published for that
 * reason. The reference host's sentences are published beside them because a host that replaces
 * one clause still inherits the rest, and a clause that named the wrong device or the wrong
 * article would be inherited verbatim by every host that kept the default.
 */

const KINDS: readonly CaptureMediaKind[] = ['image', 'audio', 'video', 'file'];
const DEVICES: readonly CaptureDevice[] = ['camera', 'microphone'];

describe('the sources a declaration admits', () => {
  it.each([
    [undefined, ['image', 'audio', 'video', 'file']],
    [[], ['image', 'audio', 'video', 'file']],
    [['image/*'], ['image', 'file']],
    [['audio/*'], ['audio', 'file']],
    [['video/*'], ['video', 'file']],
    [
      ['image/*', 'audio/*'],
      ['image', 'audio', 'file'],
    ],
    // A concrete media type names its kind as a wildcard does.
    [['image/png'], ['image', 'file']],
    [['audio/webm'], ['audio', 'file']],
    [['video/mp4'], ['video', 'file']],
    // An extension resolves through the closed table the write boundary uses.
    [['.pdf'], ['file']],
    [['.png'], ['image', 'file']],
    [['application/pdf', 'text/csv'], ['file']],
    // A declaration that admits only documents keeps the file picker and nothing else.
    [['application/pdf'], ['file']],
    // An entry outside both tables admits nothing rather than defaulting to everything.
    [['model/gltf+json'], ['file']],
    // The list's own order is not the panel's: kinds are offered in the panel's order.
    [
      ['video/*', 'image/*'],
      ['image', 'video', 'file'],
    ],
    // A type is matched whatever case the declaration wrote it in.
    [['IMAGE/PNG'], ['image', 'file']],
    [['.mp3'], ['audio', 'file']],
    [['.m4a'], ['audio', 'file']],
    [['.mp4'], ['video', 'file']],
    // An extension the closed table does not carry admits nothing but the file picker.
    [['.zzz'], ['file']],
  ] as const)('%s admits %j', (accept, expected) => {
    expect(captureKinds(accept)).toEqual(expected);
  });

  it('keeps the file picker beside every live source and nothing above it', () => {
    for (const kind of KINDS) {
      expect(hasLiveSource(kind), kind).toBe(kind !== 'file');
    }
  });

  it.each([
    ['file', undefined, undefined],
    ['image', undefined, 'image/*'],
    ['audio', undefined, 'audio/*'],
    ['video', undefined, 'video/*'],
    // A declared list is the whole attribute, for a document as much as for a photo.
    ['file', ['application/pdf', '.csv'], 'application/pdf,.csv'],
    ['image', ['image/png'], 'image/png'],
  ] as const)('%s states the accept attribute %j as %s', (kind, accept, expected) => {
    expect(fileAccept(kind, accept)).toBe(expected);
  });

  it.each([
    ['image', 'photo', 'photos'],
    ['audio', 'audio recording', 'audio recordings'],
    ['video', 'video', 'videos'],
    ['file', 'file', 'files'],
  ] as const)('%s is a %s, and %s in the plural', (kind, one, many) => {
    expect(kindNoun(kind)).toBe(one);
    expect(kindNoun(kind, true)).toBe(many);
  });
});

describe('the reference host sentences for a capture panel', () => {
  /** The live sources a panel offers: a document has no sensor to record from. */
  const LIVE: readonly CaptureMediaKind[] = ['image', 'audio', 'video'];

  /**
   * Every clause the panel calls, with the kinds the panel passes it.
   *
   * The kinds are the ones production passes rather than all four: a live source is a camera or
   * a recorder, and a chosen file is the only thing whose kind can be `file`. Each arm is still
   * read, because the default table is what a host that keeps one clause inherits for the rest.
   */
  const references: readonly (readonly [
    string,
    readonly CaptureMediaKind[],
    (kind: CaptureMediaKind, device: CaptureDevice) => string,
  ])[] = [
    ['mediaTitle', KINDS, (kind) => DEFAULT_CAPTURE_MESSAGES.mediaTitle(kind, 'Photo')],
    ['mediaIntro', KINDS, (kind) => DEFAULT_CAPTURE_MESSAGES.mediaIntro(kind, 'Photo')],
    ['startLive', LIVE, (kind) => DEFAULT_CAPTURE_MESSAGES.startLive(kind)],
    ['stopLive', LIVE, (kind) => DEFAULT_CAPTURE_MESSAGES.stopLive(kind)],
    ['chooseFile', KINDS, (kind) => DEFAULT_CAPTURE_MESSAGES.chooseFile(kind)],
    [
      'permissionExplanation',
      LIVE,
      (kind, device) => DEFAULT_CAPTURE_MESSAGES.permissionExplanation(device, kind, 'Photo'),
    ],
    [
      'permissionDenied',
      LIVE,
      (kind, device) => DEFAULT_CAPTURE_MESSAGES.permissionDenied(device, kind),
    ],
    [
      'permissionDismissed',
      LIVE,
      (kind, device) => DEFAULT_CAPTURE_MESSAGES.permissionDismissed(device, kind),
    ],
    ['deviceMissing', LIVE, (kind, device) => DEFAULT_CAPTURE_MESSAGES.deviceMissing(device, kind)],
    ['deviceBusy', LIVE, (kind, device) => DEFAULT_CAPTURE_MESSAGES.deviceBusy(device, kind)],
    ['unsupportedRecorder', LIVE, (kind) => DEFAULT_CAPTURE_MESSAGES.unsupportedRecorder(kind)],
    ['applyCapture', KINDS, (kind) => DEFAULT_CAPTURE_MESSAGES.applyCapture(kind)],
    ['retake', KINDS, (kind) => DEFAULT_CAPTURE_MESSAGES.retake(kind)],
    ['openPreview', KINDS, (kind) => DEFAULT_CAPTURE_MESSAGES.openPreview(kind)],
    ['mediaPlayerLabel', LIVE, (kind) => DEFAULT_CAPTURE_MESSAGES.mediaPlayerLabel(kind)],
    ['livePreview', LIVE, (kind) => DEFAULT_CAPTURE_MESSAGES.livePreview(kind)],
  ];

  it.each(references)(
    '%s states a sentence for every kind and device it reads',
    (name, kinds, sentence) => {
      for (const kind of kinds) {
        for (const device of DEVICES) {
          const text = sentence(kind, device);
          expect(text, `${name}:${kind}:${device}`).not.toBe('');
          expect(text, `${name}:${kind}:${device}`).not.toMatch(/undefined|\bnull\b/u);
        }
      }
    },
  );

  it('names the article and the noun the kind calls for', () => {
    expect(DEFAULT_CAPTURE_MESSAGES.mediaIntro('image', 'Photo')).toBe(
      'Capture a photo for Photo.',
    );
    expect(DEFAULT_CAPTURE_MESSAGES.mediaIntro('audio', 'Photo')).toBe(
      'Capture an audio recording for Photo.',
    );
    expect(DEFAULT_CAPTURE_MESSAGES.chooseFile('file')).toBe('Choose a file you already have');
  });

  it('offers the live source the kind has, and stops the one it started', () => {
    expect(DEFAULT_CAPTURE_MESSAGES.startLive('image')).toBe('Use camera');
    expect(DEFAULT_CAPTURE_MESSAGES.startLive('audio')).toBe('Use microphone');
    expect(DEFAULT_CAPTURE_MESSAGES.startLive('video')).toBe('Use camera and microphone');
    expect(DEFAULT_CAPTURE_MESSAGES.stopLive('image')).toBe('Stop camera');
    expect(DEFAULT_CAPTURE_MESSAGES.stopLive('audio')).toBe('Stop recording');
  });

  it('names both devices when the refusal belongs to a video request', () => {
    // A video stream asks for the camera and the microphone together, so a refusal names both
    // rather than one of the two the reader would then have to guess at.
    expect(DEFAULT_CAPTURE_MESSAGES.permissionDenied('camera', 'video')).toContain(
      'Camera and microphone access',
    );
    expect(DEFAULT_CAPTURE_MESSAGES.permissionDenied('camera', 'image')).toContain('Camera access');
    expect(DEFAULT_CAPTURE_MESSAGES.deviceMissing('microphone', 'audio')).toContain(
      'No microphone was found',
    );
    expect(DEFAULT_CAPTURE_MESSAGES.deviceBusy('camera', undefined)).toContain(
      'The camera is in use',
    );
  });

  it('states a different next step for each permission failure', () => {
    // The five failures used to share one closing sentence. Each now ends with the step its own
    // cause calls for, so a reader who was denied a prompt is not told to connect a device.
    const denied = DEFAULT_CAPTURE_MESSAGES.permissionDenied('camera', 'image');
    const dismissed = DEFAULT_CAPTURE_MESSAGES.permissionDismissed('camera', 'image');
    const missing = DEFAULT_CAPTURE_MESSAGES.deviceMissing('camera', 'image');
    const busy = DEFAULT_CAPTURE_MESSAGES.deviceBusy('camera', 'image');
    const insecure = DEFAULT_CAPTURE_MESSAGES.insecure;
    const sentences = new Set([denied, dismissed, missing, busy, insecure]);
    expect(sentences.size).toBe(5);
    expect(denied).toContain('browser settings');
    expect(dismissed).toContain('closed before it was answered');
    expect(missing).toContain('Connect one');
    expect(busy).toContain('Close the other app');
    expect(insecure).toContain('secure page');
    for (const sentence of sentences) {
      expect(sentence).not.toContain('pick a file');
    }
  });

  it('supplies a whole sentence for the recorder a browser does not have', () => {
    expect(DEFAULT_CAPTURE_MESSAGES.unsupportedRecorder('image')).toBe(
      'This browser cannot record here. Choose a photo you already have.',
    );
    expect(DEFAULT_CAPTURE_MESSAGES.unsupportedRecorder('audio')).toBe(
      'This browser cannot record here. Choose an audio recording you already have.',
    );
    expect(DEFAULT_CAPTURE_MESSAGES.unsupportedRecorder('video')).toBe(
      'This browser cannot record here. Choose a video you already have.',
    );
    expect(DEFAULT_CAPTURE_MESSAGES.unsupportedRecorder('file')).toBe(
      'This browser cannot record here. Choose a file you already have.',
    );
  });

  it('states a different action for each thing the reader can keep', () => {
    expect(DEFAULT_CAPTURE_MESSAGES.applyCapture('image')).toBe('Use this photo');
    expect(DEFAULT_CAPTURE_MESSAGES.applyCapture('audio')).toBe('Use this recording');
    expect(DEFAULT_CAPTURE_MESSAGES.applyCapture('video')).toBe('Use this video');
    expect(DEFAULT_CAPTURE_MESSAGES.applyCapture('file')).toBe('Use this file');
    expect(DEFAULT_CAPTURE_MESSAGES.retake('image')).toBe('Take another photo');
    expect(DEFAULT_CAPTURE_MESSAGES.retake('audio')).toBe('Record again');
    expect(DEFAULT_CAPTURE_MESSAGES.retake('video')).toBe('Record another video');
    expect(DEFAULT_CAPTURE_MESSAGES.retake('file')).toBe('Choose another file');
  });

  it('gives each capture failure its own sentence', () => {
    const failures = [
      DEFAULT_CAPTURE_MESSAGES.recorderStopped,
      DEFAULT_CAPTURE_MESSAGES.recorderFailedToStart,
      DEFAULT_CAPTURE_MESSAGES.cameraNotReady,
      DEFAULT_CAPTURE_MESSAGES.imageNotDrawn,
      DEFAULT_CAPTURE_MESSAGES.emptyCapture,
      DEFAULT_CAPTURE_MESSAGES.deviceFailed,
    ];
    expect(new Set(failures).size).toBe(failures.length);
    for (const sentence of failures) {
      expect(sentence).not.toMatch(/image\/|application\//u);
      expect(sentence).toMatch(/\.$/u);
    }
  });

  it('names a refused file type in words, not in MIME spellings', () => {
    const sentence = DEFAULT_CAPTURE_MESSAGES.fileTypeRefused('a.zip', 'application/zip', [
      'image/jpeg',
      'image/png',
    ]);
    expect(sentence).toBe('a.zip is a ZIP file. This field takes JPEG images or PNG images.');
    expect(sentence).not.toMatch(/image\/|application\//u);
  });

  it('takes a host replacement over the reference clause without losing the others', () => {
    const replaced = captureMessages(undefined, { cancel: 'Stop' });
    expect(replaced.cancel).toBe('Stop');
    expect(replaced.required).toBe(DEFAULT_CAPTURE_MESSAGES.required);
    expect(replaced.mediaIntro('image', 'Photo')).toBe(
      DEFAULT_CAPTURE_MESSAGES.mediaIntro('image', 'Photo'),
    );
    expect(captureMessages(undefined), 'no replacement table is the reference table').toBe(
      DEFAULT_CAPTURE_MESSAGES,
    );
  });
});

describe('the capture catalogue in every shipped locale', () => {
  /** The number of declared parameters a sentence or a label takes; a label takes none. */
  const arityOf = (value: unknown): number => (typeof value === 'function' ? value.length : 0);

  /** One sentence per key, read with the arguments production passes. */
  const copyCases: Readonly<Record<string, (messages: CaptureMessages) => string>> = {
    mediaTitle: (m) => m.mediaTitle('image', 'Photo'),
    mediaIntro: (m) => m.mediaIntro('image', 'Photo'),
    requiredMarker: (m) => m.requiredMarker,
    startLive: (m) => m.startLive('video'),
    stopLive: (m) => m.stopLive('audio'),
    chooseFile: (m) => m.chooseFile('image'),
    permissionExplanation: (m) => m.permissionExplanation('camera', 'image', 'Photo'),
    permissionDenied: (m) => m.permissionDenied('camera', 'image'),
    permissionDismissed: (m) => m.permissionDismissed('camera', 'video'),
    deviceMissing: (m) => m.deviceMissing('microphone', 'audio'),
    deviceBusy: (m) => m.deviceBusy('camera', 'video'),
    unsupportedRecorder: (m) => m.unsupportedRecorder('audio'),
    recordingStopped: (m) => m.recordingStopped('0:12'),
    applyCapture: (m) => m.applyCapture('image'),
    retake: (m) => m.retake('file'),
    openPreview: (m) => m.openPreview('video'),
    mediaPlayerLabel: (m) => m.mediaPlayerLabel('video'),
    livePreview: (m) => m.livePreview('video'),
    fileTypeRefused: (m) => m.fileTypeRefused('a.zip', 'application/zip', ['image/png']),
    fileTooLarge: (m) => m.fileTooLarge('a.png', '12 MB', '5 MB'),
    fileTooSmall: (m) => m.fileTooSmall('a.png', '2 KB', '5 KB'),
    fileUnreadable: (m) => m.fileUnreadable('a.zzz'),
    storeFailed: (m) => m.storeFailed(),
    signatureTitle: (m) => m.signatureTitle,
    signatureIntro: (m) => m.signatureIntro('Photo'),
    signatureNotAnImage: (m) => m.signatureNotAnImage('a.txt'),
    signatureStoreFailed: (m) => m.signatureStoreFailed(),
    signatureUploadRefused: (m) => m.signatureUploadRefused(),
    recorderStopped: (m) => m.recorderStopped,
    recorderFailedToStart: (m) => m.recorderFailedToStart,
    cameraNotReady: (m) => m.cameraNotReady,
    imageNotDrawn: (m) => m.imageNotDrawn,
    emptyCapture: (m) => m.emptyCapture,
    deviceFailed: (m) => m.deviceFailed,
    stored: (m) => m.stored(),
    signatureStored: (m) => m.signatureStored,
  };

  it('carries all nine locales rather than falling back to English', () => {
    expect([...CAPTURE_COPY_LOCALES]).toEqual([
      'en',
      'es',
      'pt',
      'fr',
      'ar',
      'de',
      'it',
      'ru',
      'zh',
    ]);
    const reference = captureMessages('en');
    const referenceKeys = Object.keys(reference);
    for (const locale of CAPTURE_COPY_LOCALES) {
      const messages = captureMessages(locale);
      expect(Object.keys(messages).sort(), `${locale} keys`).toEqual([...referenceKeys].sort());
      for (const key of referenceKeys) {
        expect(arityOf(Reflect.get(messages, key)), `${locale}:${key} arity`).toBe(
          arityOf(Reflect.get(reference, key)),
        );
      }
      if (locale === 'en') continue;
      expect(messages, `${locale} is the English fallback`).not.toBe(reference);
    }
    expect(captureMessages('ja'), 'an unshipped locale reads English').toBe(reference);
    expect(captureMessages('es-MX'), 'a regional tag reads its base locale').toBe(
      captureMessages('es'),
    );
  });

  it.each(CAPTURE_COPY_LOCALES)('%s states every sentence in its own words', (locale) => {
    const english = captureMessages('en');
    const messages = captureMessages(locale);
    for (const [key, renderMessage] of Object.entries(copyCases)) {
      const sentence = renderMessage(messages);
      expect(sentence, `${locale}:${key} states nothing`).not.toBe('');
      expect(sentence, `${locale}:${key} prints a missing argument`).not.toMatch(
        /undefined|\[object/u,
      );
      if (locale !== 'en') {
        expect(sentence, `${locale}:${key} is the English sentence`).not.toBe(
          renderMessage(english),
        );
      }
    }
    expect(
      messages.mediaPlayerLabel('audio'),
      `${locale}: audio player distinct from link`,
    ).not.toBe(messages.openPreview('audio'));
    expect(
      messages.mediaPlayerLabel('video'),
      `${locale}: video player distinct from link`,
    ).not.toBe(messages.openPreview('video'));
  });
});
