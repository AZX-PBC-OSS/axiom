// @vitest-environment jsdom
import { FormProvider } from '@azx-pbc/axiom-react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { HostActionsContext, RenderedForm } from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';

/**
 * The sign action follows the binding's write answer.
 *
 * A signature is read-only as a value — the host signs the record — but the *action* is a write,
 * so a viewer whose access is `read_only` must not be offered it. The button used to render
 * whenever the host supplied a capture action, telling a viewer they could sign a record the
 * session would refuse.
 */

afterEach(cleanup);

const DOCUMENT: CompiledSchema = {
  schemaId: 'theme_signature_action',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'l.signature',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_signature', colSpan: 1 }],
    },
  ],
  messages: {
    'l.signature': { en: message('Signature') },
    'l.section': { en: message('Sign-off') },
  },
};

const SIGNATURE = {
  id: 'sig_1',
  mediaRefId: 'media_1',
  signerRole: 'APPLICANT',
  signedAt: '2026-09-01T09:00:00.000Z',
  schemaVersion: 1,
  coveredTargets: [{ fieldId: 'f_signature' }],
  dataHash: '0000000000000000000000000000000000000000000000000000000000000000',
  status: 'SIGNED',
};

function surface(access: 'read_write' | 'read_only'): ReactElement {
  return (
    <HostActionsContext.Provider value={{ captureSignature: async () => undefined }}>
      <FormProvider
        compiled={DOCUMENT}
        initialValues={{ f_signature: SIGNATURE }}
        access={[{ fieldId: 'f_signature', access }]}
        idPrefix={`signature-${access}`}
      >
        <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
      </FormProvider>
    </HostActionsContext.Provider>
  );
}

describe('a signature binding', () => {
  it('offers the sign action to a writer', () => {
    render(surface('read_write'));
    expect(document.querySelector('[data-binding="f_signature"] button')).not.toBeNull();
  });

  it('hides the sign action from a read-only viewer', () => {
    render(surface('read_only'));
    expect(document.querySelector('[data-binding="f_signature"] output')).not.toBeNull();
    expect(document.querySelector('[data-binding="f_signature"] button')).toBeNull();
  });

  it('says why a page with no signer cannot sign here', () => {
    // No `HostActions` provider at all: the reference host has no signer, which is the offline
    // build. The control offers no action, so the only thing that can tell the reader the
    // capability is missing is a sentence beside the value.
    render(
      <FormProvider
        compiled={DOCUMENT}
        initialValues={{ f_signature: SIGNATURE }}
        access={[{ fieldId: 'f_signature', access: 'read_write' }]}
        idPrefix="signature-nohost"
      >
        <RenderedForm fields={DOCUMENT.fields} translate={(key) => key} />
      </FormProvider>,
    );
    const hint = document.querySelector('[data-binding="f_signature"] .ax-hint');
    expect(hint?.textContent ?? '').not.toBe('');
    expect(document.querySelector('[data-binding="f_signature"] button')).toBeNull();
  });
});
