/**
 * A refusal a capture action already understands, thrown as a plain sentence.
 *
 * A host that opens a picker knows why a file was rejected before it has bytes to store — the
 * declared `accept` list and byte bounds are in hand. Returning `undefined` would look like a
 * cancellation, and a bare `Error` would be painted as the store's failure with its status code
 * suppressed. This error is the third answer: the adapter paints its message as the detail of the
 * catalogue's "could not be attached" sentence.
 */
export class CaptureRefusedError extends Error {
  public constructor(detail: string) {
    super(detail);
    this.name = 'AxiomCaptureRefused';
  }
}
