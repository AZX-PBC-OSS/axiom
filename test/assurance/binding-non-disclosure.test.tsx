import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
// The root workspace depends on the runtime and compiler only; the React bindings are imported
// from their built entry by path, which is the same `dist` a consumer's bundler resolves.
import { FormProvider, useField, useWatch } from '@azx-pbc/axiom-react';
import { DOCUMENT_TEXT, INPUT, SENTINELS } from './fixtures.js';

/**
 * Non-disclosure at the binding.
 *
 * The runtime suites prove the report and the derived state never spell a withheld value. A
 * control does not read either of those: it reads a binding, and the naive host paints
 * `field.text`. This file mounts the real provider and every public hook that exposes a value,
 * renders them where a host would, and asserts the withheld values are absent from the markup and
 * from the serialized props a host might log. `masked` is the one state that shows anything, and
 * it shows the host's own `maskedDisplay` text.
 */

const MASKED_DISPLAY = 'withheld by policy';

const INSPECTED_FIELDS = ['f_hidden', 'f_masked', 'f_write_only', 'f_visible'] as const;

function compiled(): CompiledSchema {
  const result = compile(DOCUMENT_TEXT);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

/** One binding, rendered the way a naive control and a naive logger both would. */
function BindingInspector(props: { readonly fieldId: string }): ReactElement {
  const field = useField(props.fieldId);
  const watched = useWatch(props.fieldId);
  return (
    <dl data-field={props.fieldId}>
      <dd data-kind="text">{field.text}</dd>
      <dd data-kind="value">
        {field.value === undefined ? 'absent' : JSON.stringify(field.value)}
      </dd>
      <dd data-kind="initial">{JSON.stringify(field.initialValue) ?? 'absent'}</dd>
      <dd data-kind="access">{field.access}</dd>
      <dd data-kind="visible">{String(field.visible)}</dd>
      <dd data-kind="watch">{JSON.stringify(watched)}</dd>
      {/* The whole binding serialized: a host that logs its props logs this. */}
      <dd data-kind="props">{JSON.stringify(field)}</dd>
    </dl>
  );
}

function render(): string {
  return renderToStaticMarkup(
    <FormProvider
      compiled={compiled()}
      initialValues={INPUT.values}
      overlay={INPUT.overlay}
      redacted={INPUT.redacted}
      maskedDisplay={{ f_masked: MASKED_DISPLAY }}
    >
      {INSPECTED_FIELDS.map((fieldId) => (
        <BindingInspector key={fieldId} fieldId={fieldId} />
      ))}
    </FormProvider>,
  );
}

/** The text React escaped into markup, read back as the string a host would hold. */
function unescaped(text: string): string {
  return text
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/** The rendered `<dd>` for one field and one kind, so an assertion names the surface. */
function cell(markup: string, fieldId: string, kind: string): string {
  const block = markup.match(new RegExp(`<dl data-field="${fieldId}">(.*?)</dl>`))?.[1];
  if (block === undefined) throw new Error(`no rendered binding for ${fieldId}`);
  const match = block.match(new RegExp(`<dd data-kind="${kind}">(.*?)</dd>`));
  if (match === null) throw new Error(`${fieldId} renders no ${kind}`);
  return unescaped(match[1] ?? '');
}

const WITHHELD = ['hidden', 'masked', 'writeOnly'] as const;

describe('a withheld value never reaches a control', () => {
  it('spells no withheld value anywhere in the rendered markup', () => {
    const markup = render();
    for (const state of WITHHELD) {
      expect(markup, `the markup spells the ${state} value`).not.toContain(SENTINELS[state]);
    }
  });

  it('spells none in the text, value, initial value or serialized binding a host paints', () => {
    const markup = render();
    for (const fieldId of ['f_hidden', 'f_masked', 'f_write_only']) {
      // The binding exists and is named — an agent or a control still knows the field is there.
      expect(markup).toContain(`data-field="${fieldId}"`);
      expect(cell(markup, fieldId, 'value')).toBe('absent');
      expect(cell(markup, fieldId, 'initial')).toBe('absent');
      for (const state of WITHHELD) {
        for (const kind of ['text', 'value', 'initial', 'props']) {
          expect(cell(markup, fieldId, kind)).not.toContain(SENTINELS[state]);
        }
      }
    }
  });

  it('shows the host’s mask text for `masked` and nothing for `hidden` or `write_only`', () => {
    const markup = render();
    expect(cell(markup, 'f_masked', 'text')).toBe(MASKED_DISPLAY);
    expect(cell(markup, 'f_hidden', 'text')).toBe('');
    expect(cell(markup, 'f_write_only', 'text')).toBe('');
    // The access answer is stated, so a control can paint the state without the value.
    expect(cell(markup, 'f_hidden', 'access')).toBe('hidden');
    expect(cell(markup, 'f_masked', 'access')).toBe('masked');
    expect(cell(markup, 'f_write_only', 'access')).toBe('write_only');
  });

  it('reports a `withheld` value state with its reason, never the value', () => {
    const markup = render();
    for (const [fieldId, reason] of [
      ['f_hidden', 'hidden'],
      ['f_masked', 'masked'],
      ['f_write_only', 'write_only'],
    ] as const) {
      const watched = cell(markup, fieldId, 'watch');
      expect(watched).toContain('"kind":"withheld"');
      expect(watched).toContain(`"reason":"${reason}"`);
    }
  });

  it('still delivers the value this principal may read', () => {
    const markup = render();
    expect(cell(markup, 'f_visible', 'text')).toBe(SENTINELS.visible);
    expect(cell(markup, 'f_visible', 'value')).toBe(JSON.stringify(SENTINELS.visible));
    expect(cell(markup, 'f_visible', 'watch')).toContain('"kind":"value"');
    expect(cell(markup, 'f_visible', 'visible')).toBe('true');
  });

  it('keeps a `hidden` binding off the screen while its access answer still names it', () => {
    const markup = render();
    expect(cell(markup, 'f_hidden', 'visible')).toBe('false');
    expect(cell(markup, 'f_masked', 'visible')).toBe('true');
  });
});
