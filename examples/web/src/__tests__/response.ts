/**
 * A response whose JSON body stays open until the request signal aborts it.
 *
 * The abort listener is released if a caller cancels the stream without reading it.
 */
export function stalledBodyResponse(signal: AbortSignal | undefined, status = 200): Response {
  let cleanupAbort: (() => void) | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (signal === undefined) return;
      const fail = (): void => {
        controller.error(
          signal.reason instanceof Error
            ? signal.reason
            : new DOMException('the response was aborted', 'AbortError'),
        );
      };
      if (signal.aborted) {
        fail();
        return;
      }
      signal.addEventListener('abort', fail, { once: true });
      cleanupAbort = () => signal.removeEventListener('abort', fail);
    },
    cancel() {
      cleanupAbort?.();
    },
  });
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
