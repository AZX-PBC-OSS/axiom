// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  fieldDomId,
  renderErrorSummary,
  useField,
  useIdPrefix,
} from '@azx-pbc/axiom-react';
import type { RenderTranslate } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * One page, two forms of one artifact.
 *
 * `bindingKey` is a fact about the record, not about the session: every provider over one artifact
 * derives the same key for the same field. So an element id taken from the key alone is the same
 * string in both forms, and the second form's label, `aria-describedby` and announced summary all
 * resolve to the first form's control — silently, because a duplicate id is not an error the
 * browser reports. These cases pin the session prefix that keeps the relations inside their own
 * form, and the within-form agreement the prefix must not disturb.
 */

const TRANSLATE: RenderTranslate = (key) => key;

const SCHEMA: CompiledSchema = {
  schemaId: 'provider_identity_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_note',
      primitive: 'string',
      control: 'text',
      labelKey: 'field.note',
      // A description declares the element `a11y.descriptionId` names; this fixture paints it.
      descriptionKey: 'field.note.description',
    },
  ],
  rules: [
    {
      ruleId: 'r_note_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_note', access: 'read_write' }];

interface FormRecord {
  readonly controlId: string;
  readonly errorId: string;
  readonly descriptionId: string;
  readonly prefix: string;
}

function Control({
  label,
  log,
}: {
  readonly label: string;
  readonly log: Map<string, FormRecord>;
}): ReactElement {
  const field = useField('f_note');
  const prefix = useIdPrefix();
  const descriptionId = field.a11y.descriptionId;
  // The fixture declares a `descriptionKey`, so the binding must state the element for it.
  if (descriptionId === undefined) throw new Error('the description id is missing');
  log.set(label, {
    controlId: field.a11y.controlId,
    errorId: field.a11y.errorId,
    descriptionId,
    prefix,
  });
  return (
    <div data-form={label}>
      <label htmlFor={field.a11y.controlId}>{label}</label>
      <input
        id={field.a11y.controlId}
        aria-describedby={field.a11y.errorId}
        aria-busy={field.a11y.busy}
      />
      <p id={field.a11y.descriptionId}>{`${label} description`}</p>
      {/* The fixture paints the failure element unconditionally: these cases assert the ids and
          the relations they resolve, not the display rule that decides when an error shows. */}
      <p id={field.a11y.errorId} role="alert">
        {`${label} is required`}
      </p>
    </div>
  );
}

function mountTwo(prefixes: { readonly a?: string; readonly b?: string }): Map<string, FormRecord> {
  const log = new Map<string, FormRecord>();
  render(
    <>
      <FormProvider
        compiled={SCHEMA}
        initialValues={{}}
        access={ACCESS}
        showErrors="touched"
        {...(prefixes.a === undefined ? {} : { idPrefix: prefixes.a })}
      >
        <Control label="A" log={log} />
      </FormProvider>
      <FormProvider
        compiled={SCHEMA}
        initialValues={{}}
        access={ACCESS}
        showErrors="touched"
        {...(prefixes.b === undefined ? {} : { idPrefix: prefixes.b })}
      >
        <Control label="B" log={log} />
      </FormProvider>
    </>,
  );
  return log;
}

describe('two providers over one artifact', () => {
  it('mints a distinct element id per session and paints each once', () => {
    const log = mountTwo({});
    const a = log.get('A');
    const b = log.get('B');
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    // Two sessions, two prefixes, so the two bindings are two elements.
    expect(a?.prefix).not.toBe(b?.prefix);
    expect(a?.controlId).not.toBe(b?.controlId);
    expect(a?.errorId).not.toBe(b?.errorId);
    expect(a?.descriptionId).not.toBe(b?.descriptionId);
    for (const record of log.values()) {
      for (const id of [record.controlId, record.errorId, record.descriptionId]) {
        expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
      }
    }
  });

  it('resolves each describedby to the failure its own session rendered', () => {
    mountTwo({});
    for (const label of ['A', 'B']) {
      const form = document.querySelector(`[data-form="${label}"]`);
      const input = form?.querySelector('input');
      const describedBy = input?.getAttribute('aria-describedby');
      expect(describedBy).not.toBeNull();
      // One element carries the id, it sits in this form, and `getElementById` — what assistive
      // technology asks the document — returns that same element.
      expect(document.querySelectorAll(`[id="${String(describedBy)}"]`)).toHaveLength(1);
      const resolved = document.getElementById(String(describedBy));
      expect(resolved?.textContent).toBe(`${label} is required`);
      expect(resolved?.closest('[data-form]')?.getAttribute('data-form')).toBe(label);
    }
  });

  it('takes the host’s prefix when it names one, so ids are readable and predictable', () => {
    const log = mountTwo({ a: 'claim', b: 'quote' });
    expect(log.get('A')?.controlId).toBe('claim-f_note');
    expect(log.get('A')?.errorId).toBe('claim-f_note@error');
    expect(log.get('B')?.controlId).toBe('quote-f_note');
  });
});

describe('within one provider', () => {
  it('names one id for a binding read by two components, and the summary agrees', () => {
    // A log the components write into, read after the render: the assertions compare the ids two
    // components derived, and the id the summary derived, for one session.
    const seen: string[] = [];
    const read = new Map<string, string>();
    function Control(): ReactElement {
      const field = useField('f_note');
      seen.push(field.a11y.controlId);
      return <input id={field.a11y.controlId} />;
    }
    function Summary(): ReactElement {
      const prefix = useIdPrefix();
      const field = useField('f_note');
      const summary = renderErrorSummary({
        errors: [{ fieldId: 'f_note', message: 'Note is required' }],
        fields: SCHEMA.fields,
        translate: TRANSLATE,
        idPrefix: prefix,
      });
      read.set('summaryTarget', summary?.items[0]?.targetId ?? '');
      read.set('controlId', field.a11y.controlId);
      seen.push(field.a11y.controlId);
      return <span>{prefix}</span>;
    }
    const { container } = render(
      <FormProvider compiled={SCHEMA} initialValues={{}} access={ACCESS} idPrefix="one-form">
        <Control />
        <Summary />
      </FormProvider>,
    );
    // Both readers of the binding name one element, and the announcement links to it.
    expect(seen).toEqual(['one-form-f_note', 'one-form-f_note']);
    expect(read.get('controlId')).toBe('one-form-f_note');
    expect(read.get('summaryTarget')).toBe(fieldDomId('one-form', 'f_note'));
    expect(container.querySelectorAll('[id="one-form-f_note"]')).toHaveLength(1);
  });
});

describe('mount-only inputs', () => {
  function NoteValue({ log }: { readonly log: Map<string, string> }): ReactElement {
    const field = useField('f_note');
    log.set('value', typeof field.value === 'string' ? field.value : '');
    return <input id={field.a11y.controlId} />;
  }

  it('keeps the record it opened with when initialValues identity changes after mount', () => {
    const log = new Map<string, string>();
    const view = render(
      <FormProvider compiled={SCHEMA} initialValues={{}} access={ACCESS}>
        <NoteValue log={log} />
      </FormProvider>,
    );
    expect(log.get('value')).toBe('');

    view.rerender(
      <FormProvider compiled={SCHEMA} initialValues={{ f_note: 'fresh' }} access={ACCESS}>
        <NoteValue log={log} />
      </FormProvider>,
    );

    // The session owns its values once it opens: a new starting record without a new key is
    // not adopted. Mount a new provider (a new key) to start from the new record, or call
    // `reset(values)` to re-baseline the open session.
    expect(log.get('value')).toBe('');
  });
});
