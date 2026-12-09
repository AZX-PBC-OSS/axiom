import { describe, expect, it } from 'vitest';
import type {
  BarcodeScanRequest,
  CapturedMedia,
  ControlComponents,
  DatePickerProps,
  HostActions,
  HostPositionResult,
  LayoutComponents,
  MediaCaptureProps,
  MediaCaptureRequest,
  PositionCaptureRequest,
  SchedulePickerProps,
  SignatureCaptureProps,
  SignatureCaptureRequest,
  TimeSegmentsProps,
} from '@azx-pbc/axiom-web';
import { DEFAULT_CAPTURE_MESSAGES, captureMessages } from '@azx-pbc/axiom-web';
import type { CoordinateEditorProps } from '../coordinate.js';
import { mergeDefined } from '../merge-defined.js';

describe('mergeDefined and captureMessages explicit-undefined preservation', () => {
  it('preserves defaults when overrides supply explicit undefined and applies defined overrides', () => {
    const defaults: { readonly a: number; readonly b: string; readonly c: boolean } = {
      a: 1,
      b: 'two',
      c: true,
    };
    const merged = mergeDefined(defaults, { a: undefined, b: 'updated' });
    expect(merged).toEqual({ a: 1, b: 'updated', c: true });
    expect(mergeDefined(defaults, undefined)).toBe(defaults);
  });

  it('ignores prototype keys and __proto__', () => {
    const proto = { a: 99 };
    const overrides = Object.create(proto) as { a?: number | undefined; b?: string | undefined };
    overrides.b = 'own';
    const merged = mergeDefined({ a: 1, b: 'base' }, overrides);
    expect(merged).toEqual({ a: 1, b: 'own' });

    const malicious = JSON.parse('{"__proto__":{"polluted":true},"a":2}') as Record<
      string,
      number | undefined
    >;
    const safe = mergeDefined({ a: 1, b: 2 }, malicious);
    expect(safe).toEqual({ a: 2, b: 2 });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('keeps default captureMessages entries when overrides pass explicit undefined', () => {
    const resolved = captureMessages('en', {
      cancel: undefined,
      saving: 'Uploading…',
    });
    expect(resolved.cancel).toBe(DEFAULT_CAPTURE_MESSAGES.cancel);
    expect(resolved.saving).toBe('Uploading…');

    const spanish = captureMessages('es', { cancel: undefined });
    expect(spanish.cancel).toBe(captureMessages('es').cancel);
  });
});

describe('exactOptionalPropertyTypes explicit-undefined acceptance across Web public shapes', () => {
  it('accepts explicit undefined on every widened optional property', () => {
    const mediaReq: MediaCaptureRequest = {
      label: undefined,
      accept: undefined,
      minBytes: undefined,
      maxBytes: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const sigReq: SignatureCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const barcodeReq: BarcodeScanRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const posReq: PositionCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const hostActions: HostActions = {
      captureSignature: undefined,
      captureMedia: undefined,
      mediaSrc: undefined,
      scanBarcode: undefined,
      capturePosition: undefined,
      nativeMultiSelect: undefined,
      nativeTimeslot: undefined,
    };
    const grantedPosition: HostPositionResult = {
      outcome: 'granted',
      latitude: 40.7128,
      longitude: -74.006,
      accuracy: undefined,
      capturedAt: '2026-09-01T10:00:00.000Z',
    };
    const capturedMedia: CapturedMedia = {
      blob: new Blob(['a']),
      name: 'photo.jpg',
      mime: 'image/jpeg',
      source: 'files',
      durationMs: undefined,
    };
    const mediaProps: MediaCaptureProps = {
      name: 'Photo',
      description: undefined,
      accept: undefined,
      minBytes: undefined,
      maxBytes: undefined,
      required: undefined,
      error: undefined,
      disabled: undefined,
      platform: undefined,
      messages: { cancel: undefined, saving: undefined },
      store: async () => undefined,
      onCaptured: undefined,
      onCancel: undefined,
    };
    const sigProps: SignatureCaptureProps = {
      name: 'Signature',
      description: undefined,
      width: undefined,
      height: undefined,
      minimumStrokePixels: undefined,
      required: undefined,
      error: undefined,
      disabled: undefined,
      messages: { cancel: undefined },
      store: async () => undefined,
      onCaptured: undefined,
      onCancel: undefined,
    };
    const dateProps: DatePickerProps = {
      controlId: 'd',
      descriptionId: undefined,
      errorId: 'd@error',
      label: 'Date',
      value: undefined,
      setValue: () => {},
      onClear: undefined,
      required: false,
      invalid: false,
      disabled: false,
      readOnly: false,
      locale: undefined,
      minimum: undefined,
      maximum: undefined,
      onBlur: () => {},
    };
    const timeProps: TimeSegmentsProps = {
      controlId: undefined,
      value: undefined,
      onChange: () => {},
      onClear: undefined,
      seconds: false,
      locale: undefined,
      disabled: false,
      readOnly: false,
      label: 'Time',
      describedBy: undefined,
      invalid: false,
      required: false,
      onBlur: () => {},
    };
    const scheduleProps: SchedulePickerProps = {
      fieldId: 'f_slot',
      label: 'Slot',
      value: undefined,
      hasHostSource: true,
      controlId: 's',
      describedBy: undefined,
      required: false,
      invalid: false,
      busy: false,
      disabled: false,
      readOnly: false,
      translate: undefined,
      rowKey: undefined,
      pageSize: undefined,
      projectTimeslot: undefined,
      onBlur: () => {},
      onChange: () => {},
      sessionWriter: undefined,
    };
    const coordProps: CoordinateEditorProps = {
      controlId: 'c',
      fieldId: 'f_coord',
      rowKey: undefined,
      legend: 'Location',
      label: 'Location',
      value: undefined,
      setValue: () => true,
      sessionWriter: () => {},
      describedBy: undefined,
      required: false,
      invalid: false,
      disabled: false,
      onBlur: () => {},
    };
    const controlComponents: ControlComponents = {
      text: undefined,
      signature: undefined,
      media: undefined,
    };
    const layoutComponents: LayoutComponents = {
      section: undefined,
      step: undefined,
    };

    expect(mediaReq.label).toBeUndefined();
    expect(sigReq.label).toBeUndefined();
    expect(barcodeReq.label).toBeUndefined();
    expect(posReq.label).toBeUndefined();
    expect(hostActions.nativeTimeslot).toBeUndefined();
    expect(grantedPosition.outcome).toBe('granted');
    expect(capturedMedia.durationMs).toBeUndefined();
    expect(mediaProps.messages?.cancel).toBeUndefined();
    expect(sigProps.messages?.cancel).toBeUndefined();
    expect(dateProps.onClear).toBeUndefined();
    expect(timeProps.controlId).toBeUndefined();
    expect(scheduleProps.pageSize).toBeUndefined();
    expect(coordProps.rowKey).toBeUndefined();
    expect(controlComponents.text).toBeUndefined();
    expect(layoutComponents.step).toBeUndefined();
  });
});
