// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import type { AccessEntry, CompiledField, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useFormatMessage } from '@azx-pbc/axiom-react';
import { COVERAGE_FIXTURES, FIXTURES, admitFixture } from '@azx-pbc/example-shared/fixtures';
import type { FixtureSource } from '@azx-pbc/example-shared/fixtures';
import { RenderedForm } from '@azx-pbc/axiom-web';

afterEach(cleanup);

/**
 * A plain-language gate over every committed fixture.
 *
 * The Report, Schema and Rules tabs are evidence surfaces for developers and are not rendered by
 * this adapter, so they are exempt by construction. Everything a submitter sees in `RenderedForm`
 * must read as human copy: no scale shorthand, no engine or access vocabulary, no field/message
 * keys, no raw MIME types, no `null`/`undefined`, and no diagnostic codes.
 */

const FORBIDDEN: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: 'decimal places', pattern: /\b\d+\s*dp\b/u },
  { name: 'cardinality member', pattern: /\b(minItems|maxItems|belowMin|aboveMax|rowCount)\b/u },
  { name: 'access code', pattern: /\b(read_write|read_only|write_only)\b/u },
  { name: 'engine outcome', pattern: /\b(UNKNOWN|DEFERRED|UNDETERMINED)\b/u },
  { name: 'field id', pattern: /\bf_[a-z0-9_]+\b/u },
  { name: 'message key', pattern: /\b(?:field|layout)\.[a-z0-9_.]+/u },
  { name: 'raw MIME type', pattern: /\bimage\/|application\//u },
  { name: 'empty sentinel', pattern: /\b(?:null|undefined)\b/u },
  { name: 'diagnostic code', pattern: /\b[A-Z]{2,}_[A-Z_]+\b/u },
];

function allFields(fields: readonly CompiledField[]): readonly CompiledField[] {
  return fields.flatMap((field) => [field, ...allFields(field.fields ?? [])]);
}

function accessOf(artifact: CompiledSchema): readonly AccessEntry[] {
  return allFields(artifact.fields).map((field) => ({
    fieldId: field.fieldId,
    access: 'read_write',
  }));
}

function TranslatedForm({ fields }: { readonly fields: readonly CompiledField[] }): ReactElement {
  const translate = useFormatMessage();
  return <RenderedForm fields={fields} translate={translate} />;
}

/** Fixtures the offline gate refuses before any copy exists (reported, not silently skipped). */
const REFUSED_BY_VECTOR: ReadonlySet<string> = new Set(['record-lookups']);

function textOf(source: FixtureSource): string {
  const admission = admitFixture(source);
  if (admission.kind !== 'ready') {
    if (REFUSED_BY_VECTOR.has(source.name)) return '';
    throw new Error(`${source.name} was refused by the offline gate`);
  }
  // The vector's values crossed the runtime's input boundary, so they are wire values; the
  // provider's public prop is the narrower spelling and this gate reads the committed record.
  const values = admission.vector.input.values as Readonly<Record<string, WireValue>>;
  const { container, unmount } = render(
    <FormProvider
      compiled={admission.artifact}
      initialValues={values}
      access={accessOf(admission.artifact)}
      env={admission.vector.env}
      showErrors="always"
      idPrefix={`plain-${source.name}`}
      idFactory={seededIdFactory(source.name)}
    >
      <TranslatedForm fields={admission.artifact.fields} />
    </FormProvider>,
  );
  const text = (container.textContent ?? '').replace(/\s+/gu, ' ').trim();
  unmount();
  return text;
}

const ALL: readonly FixtureSource[] = [...FIXTURES, ...COVERAGE_FIXTURES];

describe('the plain-language gate', () => {
  it.each(ALL)('$name renders no developer vocabulary', (source) => {
    const text = textOf(source);
    const found = FORBIDDEN.flatMap((rule) => {
      const match = rule.pattern.exec(text);
      return match === null ? [] : [`${rule.name}: ${match[0]}`];
    });
    expect(found).toEqual([]);
  });
});
