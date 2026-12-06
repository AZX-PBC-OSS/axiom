import {
  FormProvider,
  seededIdFactory,
  useFormState,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type { WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay } from '@azx-pbc/axiom-runtime';
import {
  ErrorSummary,
  FormCopyContext,
  HostActionsContext,
  RenderedForm,
  formCopy,
} from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import { useEffect, useMemo, useState } from 'react';
import artifactJson from './fixtures/capture-demo.artifact.json';
import { useCaptureHost } from './capture-host';
import { establishDemoPrincipal } from './demo-session';
import { readArtifact } from '@azx-pbc/example-shared/fixtures';
import { apiPath, servedApiBase } from './served';
import { LocaleShell } from './locale-shell';

/**
 * The capture fixture: one compiled form with a barcode and an audio capture, behind the host ports
 * a real page supplies.
 *
 * It exists so the browser lane can drive both capture workflows through the same code the
 * application uses: `useCaptureHost` answers `scanBarcode` with the code a dialog reads, answers
 * `captureMedia` with the media panel, and resolves a stored reference's bytes from the server's
 * own media route, so a captured recording plays back inline. The page is not a product screen
 * and is not a served fixture: like the layout and catalog fixtures it is reached with
 * `?fixture=capture`.
 */

const artifact = readArtifact(artifactJson, 'capture-demo.artifact.json');

/** Every field is writable; this fixture exercises capture, not authorisation. */
const ACCESS: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

/** The form starts empty: this fixture captures, it does not open a record. */
const VALUES: Readonly<Record<string, WireValue>> = {};

/** The bytes of one stored reference, from the route that serves them to this session. */
function mediaUrlOf(reference: WireRecord): string | undefined {
  const id = reference['id'];
  return typeof id === 'string' && id !== ''
    ? apiPath(`/media/${encodeURIComponent(id)}`)
    : undefined;
}

/** Opening the demo session the media store writes under, then the form it makes usable. */
type FixtureSession =
  | { readonly kind: 'opening' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly detail: string };

export function CaptureFixture({ principal }: { readonly principal?: string }): ReactElement {
  const [session, setSession] = useState<FixtureSession>({ kind: 'opening' });
  useEffect(() => {
    let cancelled = false;
    // The session and the media statements name one API root: `apiPath` falls back to `/api`
    // when the shell declares none, so the session does the same rather than assuming a base.
    establishDemoPrincipal(principal, servedApiBase() ?? '/api').then(
      () => {
        if (!cancelled) setSession({ kind: 'ready' });
      },
      (error: unknown) => {
        if (cancelled) return;
        setSession({
          kind: 'failed',
          detail: error instanceof Error ? error.message : String(error),
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [principal]);
  if (session.kind === 'opening') {
    return <p role="status">Opening the demo session…</p>;
  }
  if (session.kind === 'failed') {
    // The store behind the capture panel is the server's, so an unreachable demo API is a
    // capture that cannot be kept; saying so is better than letting a reader record a note the
    // page then refuses.
    return <p role="alert">The demo capture store is unavailable: {session.detail}</p>;
  }
  return <CaptureForm />;
}

function CaptureForm(): ReactElement {
  const { media, barcode, dialog } = useCaptureHost();
  const actions = useMemo<HostActions>(
    () => ({
      scanBarcode: (fieldId, request) => barcode(fieldId, request),
      captureMedia: (fieldId, request) => media(fieldId, request),
      mediaSrc: (reference) => mediaUrlOf(reference),
    }),
    [barcode, media],
  );
  return (
    <HostActionsContext.Provider value={actions}>
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={artifact}
          initialValues={VALUES}
          idFactory={seededIdFactory(artifact.schemaId)}
          overlay={ACCESS}
          showErrors="touched"
        >
          <LocaleShell locale="en">
            <form
              onSubmit={(event) => {
                event.preventDefault();
              }}
            >
              <CaptureBody />
            </form>
            {dialog}
          </LocaleShell>
        </FormProvider>
      </FormCopyContext.Provider>
    </HostActionsContext.Provider>
  );
}

function CaptureBody(): ReactElement {
  const translate = useFormatMessage('en');
  const summary = useFormState();
  return (
    <>
      <h1>{translate('form.title')}</h1>
      <ErrorSummary fields={artifact.fields} translate={translate} />
      <RenderedForm fields={artifact.fields} translate={translate} />
      <p role="status" data-capture-ready={summary.verdict === 'SUBMIT'}>
        {summary.verdict}
      </p>
    </>
  );
}
