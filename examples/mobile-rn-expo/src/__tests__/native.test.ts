import { describe, expect, it } from 'vitest';
import { renderErrorSummary, renderLayout } from '@azx-pbc/axiom-react';
import type { RenderNode } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted, evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { SERVED_FIXTURES } from '../artifacts';
import { admitFixture, evaluateAdmitted } from '../readiness';
import { availabilityItems } from '../options';
import type { AdmittedFixture } from '../readiness';
import { columnStyle, toNativeProps } from '@azx-pbc/axiom-native/projection';
import type { NativeFieldState, NativeNodeProps } from '@azx-pbc/axiom-native/projection';

/**
 * The React Native renderer, executed over every committed fixture.
 *
 * `expo export` proves packaging; this proves rendering. Each fixture's artifact is admitted by
 * the production gate, its presentation channel runs, and every node of the resulting tree is
 * projected to the accessibility props a device element receives. The projector is pure, so the
 * device's accessibility contract runs on this host exactly as it does on Hermes.
 */

const TRANSLATE = (key: string): string => key;

function admitted(name: string): AdmittedFixture {
  const source = SERVED_FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const admission = admitFixture(source);
  if (admission.kind === 'refused') {
    throw new Error(`${name} was refused: ${admission.refusal.reason}`);
  }
  if (admission.kind === 'malformed') {
    throw new Error(`${name} is not readable: ${admission.detail}`);
  }
  return admission;
}

function treeOf(fixture: AdmittedFixture): readonly RenderNode[] {
  const views = evaluatePresentation(fixture.artifact, fixture.vector.input, {
    ...fixture.vector.env,
    lookup: fixture.store,
  });
  return renderLayout({ layout: views, fields: fixture.artifact.fields, translate: TRANSLATE });
}

/** Every node of the tree, depth-first, with the controls a record container holds. */
function nodesOf(nodes: readonly RenderNode[]): readonly RenderNode[] {
  const found: RenderNode[] = [];
  const visit = (node: RenderNode): void => {
    found.push(node);
    switch (node.kind) {
      case 'section':
      case 'group':
      case 'step':
      case 'wizard':
        node.children.forEach(visit);
        return;
      case 'records':
        node.members.forEach(visit);
        return;
      case 'record':
        node.members.forEach(visit);
        return;
      default:
        return;
    }
  };
  nodes.forEach(visit);
  return found;
}

/** A binding's facts as the projector reads them; the second value reports a failure. */
const CLEAN: NativeFieldState = {
  showError: false,
  disabled: false,
  a11y: { required: false },
};
const FAILED: NativeFieldState = {
  showError: true,
  disabled: false,
  a11y: { required: true },
};

const NAMES = SERVED_FIXTURES.map((fixture) => fixture.name);

describe('toNativeProps', () => {
  it.each(NAMES)('%s: a section heading is a header and every control is named', (name) => {
    const tree = nodesOf(treeOf(admitted(name)));
    let headings = 0;
    for (const node of tree) {
      const props = toNativeProps(node, node.kind === 'field' ? CLEAN : undefined);
      if (node.kind === 'section' || node.kind === 'group' || node.kind === 'step') {
        expect(props.accessibilityRole).toBe('header');
        expect(props.accessibilityLabel).toBe(node.title);
        headings += 1;
      }
      if (node.kind === 'field') expect(props.accessibilityLabel).not.toBe('');
    }
    // A tree that lost its containers would pass the loop above without checking a header.
    expect(headings).toBeGreaterThan(0);
  });

  it.each(NAMES)('%s: a control is invalid exactly when its binding reports a failure', (name) => {
    const tree = nodesOf(treeOf(admitted(name)));
    const fields = tree.filter((node) => node.kind === 'field');
    expect(fields.length).toBeGreaterThan(0);
    for (const node of fields) {
      expect(toNativeProps(node, CLEAN).invalid).toBe(false);
      expect(toNativeProps(node, FAILED).invalid).toBe(true);
    }
  });

  it('names the record container and its invalid state from the same facts', () => {
    const records = nodesOf(treeOf(admitted('home-inspection'))).filter(
      (node) => node.kind === 'records',
    );
    expect(records).toHaveLength(1);
    const node = records[0];
    if (node === undefined) throw new Error('no records node');
    const props: NativeNodeProps = toNativeProps(node);
    expect(props.accessibilityRole).toBe('summary');
    expect(props.accessibilityLabel).toBe(node.label);
    expect(props.invalid).toBe(false);
  });

  it('announces the error summary as an alert that names each field', () => {
    const fixture = admitted('signup');
    const summary = renderErrorSummary({
      errors: [{ fieldId: fixture.artifact.fields[0]?.fieldId ?? '', message: 'is required' }],
      fields: fixture.artifact.fields,
      translate: (key) => key,
      idPrefix: 'native',
    });
    if (summary === undefined) throw new Error('no error summary');
    const props = toNativeProps(summary);
    expect(props.accessibilityRole).toBe('alert');
    expect(props.invalid).toBe(true);
    expect(props.accessibilityLabel).toContain('is required');
    // Android and the Web target announce the region; iOS is announced explicitly instead.
    expect(props.accessibilityLiveRegion).toBe('assertive');
  });

  it('projects a wizard as the named group that holds its checkpoint buttons', () => {
    const wizard = nodesOf(treeOf(admitted('home-inspection'))).find(
      (node) => node.kind === 'wizard',
    );
    if (wizard === undefined) throw new Error('no wizard node');
    expect(toNativeProps(wizard).accessibilityRole).toBe('group');
  });

  it('gives a cell the share of its parent columns its declaration states', () => {
    // A two-column section: a half-span cell is 50 %, a full-span one is the whole row, and a
    // span beyond the parent clamps rather than overflows.
    expect(columnStyle(2, 1)).toEqual({ width: '50%' });
    expect(columnStyle(2, 2)).toEqual({ width: '100%' });
    expect(columnStyle(3, 3)).toEqual({ width: '100%' });
    expect(columnStyle(1, 1)).toEqual({ width: '100%' });
    expect(columnStyle(0, 1)).toEqual({ width: '100%' });
  });

  it('reports a callout tone as an alert only when it is a danger', () => {
    const nodes = nodesOf(treeOf(admitted('home-inspection')));
    const callout = nodes.find((node) => node.kind === 'callout');
    if (callout?.kind !== 'callout') throw new Error('no callout');
    expect(toNativeProps(callout).accessibilityRole).toBe(
      callout.tone === 'danger' ? 'alert' : 'text',
    );
  });

  it('does not announce a container the artifact leaves untitled as a header', () => {
    // A group's `titleKey` is optional in the metaschema, so a compiler-emitted artifact may
    // place a titleless grouping. Announcing it as a header gives the reader a heading with no
    // name at all, which is worse than no heading.
    const untitled: RenderNode = {
      kind: 'group',
      nodeId: 'layout[0].children[0]',
      title: '',
      level: 3,
      columns: 2,
      collapsible: false,
      children: [],
    };
    const props = toNativeProps(untitled);
    expect(props.accessibilityRole).not.toBe('header');
    expect(toNativeProps(untitled)).not.toEqual(
      expect.objectContaining({ accessibilityRole: 'header', accessibilityLabel: '' }),
    );
  });
});

describe('the device availability source', () => {
  it('bounds a long booking window to its first fortnight', () => {
    const offered = availabilityItems('2026-01-01', '2027-01-01');

    // Three service windows per civil day, with no year-long radio list allocated first.
    expect(offered).toHaveLength(14 * 3);
    expect(offered[0]?.value).toMatchObject({ localDate: '2026-01-01' });
    expect(offered.at(-1)?.value).toMatchObject({ localDate: '2026-01-14' });
  });
});

describe('offline readiness on the device', () => {
  it('admits every fixture the device serves', () => {
    for (const fixture of SERVED_FIXTURES) expect(admitFixture(fixture).kind).toBe('ready');
  });

  it('answers the report the demonstration fixture commits', () => {
    // `pnpm corpus:answers` regenerates a corpus vector beside its artifact; the example's own
    // fixture is outside that tool, so the pair it commits is held to the same answer here.
    const source = SERVED_FIXTURES.find((fixture) => fixture.name === 'audio-note');
    if (source === undefined) throw new Error('no audio-note fixture');
    const admission = admitFixture(source);
    if (admission.kind !== 'ready') throw new Error('the audio-note fixture was refused');
    expect(evaluateAdmitted(admission, admission.vector.input.values)).toBe(
      canonicalizeRestricted(admission.vector.expectedReport),
    );
  });

  it('refuses a stale table instead of evaluating it', () => {
    const source = SERVED_FIXTURES.find((fixture) => fixture.name === 'home-inspection');
    if (source === undefined) throw new Error('no home-inspection fixture');
    // The pinned tables are admitted only when their bytes match the artifact's digests, so a
    // stale window is a *record date* outside the version the artifact pins, not an edited copy
    // of that version: editing the document is the tamper `table_digest_mismatch` refuses.
    const vector = source.vector as { env: Record<string, unknown>; [member: string]: unknown };
    const admission = admitFixture({
      ...source,
      vector: { ...vector, env: { ...vector.env, recordDate: '2028-01-01' } },
    });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused') return;
    expect(admission.refusal.reason).toBe('table_stale');
  });

  it('refuses a missing table', () => {
    const source = SERVED_FIXTURES.find((fixture) => fixture.name === 'scheduling');
    if (source === undefined) throw new Error('no scheduling fixture');
    const admission = admitFixture({ ...source, tables: { tables: [] } });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused') return;
    expect(admission.refusal.reason).toBe('table_missing');
  });

  it('keeps the sole catalogue locale on a refused artifact with no default', () => {
    const source = SERVED_FIXTURES.find((fixture) => fixture.name === 'signup');
    if (source === undefined) throw new Error('no signup fixture');
    const readable = admitFixture(source);
    if (readable.kind !== 'ready') throw new Error('the original fixture was not readable');
    const {
      locales: _locales,
      defaultLocale: _defaultLocale,
      ...withoutLocaleDeclarations
    } = readable.artifact;
    const artifact: CompiledSchema = {
      ...withoutLocaleDeclarations,
      messages: Object.fromEntries(
        Object.keys(readable.artifact.messages ?? {}).map((key) => [key, { ar: key }]),
      ),
    };

    const admission = admitFixture({ ...source, artifact });

    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused') return;
    expect(admission.locale).toBe('ar');
  });

  it('refuses an artifact whose digest moved', () => {
    const source = SERVED_FIXTURES.find((fixture) => fixture.name === 'request-info');
    if (source === undefined) throw new Error('no request-info fixture');
    const admission = admitFixture({ ...source, pin: { artifactCanonicalSha256: 'f'.repeat(64) } });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused') return;
    expect(admission.refusal.reason).toBe('artifact_hash');
  });

  it('answers a malformed document as a refusal that names where it was unreadable', () => {
    const source = SERVED_FIXTURES.find((fixture) => fixture.name === 'signup');
    if (source === undefined) throw new Error('no signup fixture');
    // A fixture compiled by some other tool, or an installation whose files were replaced, is a
    // shape the readers refuse by throwing. The fixture browser is above them, so the admission
    // gate answers instead of letting the throw reach the composition root.
    const admission = admitFixture({ ...source, artifact: { schemaId: 's_not_compiled' } });
    expect(admission.kind).toBe('malformed');
    if (admission.kind !== 'malformed') return;
    expect(admission.detail).toContain('signup/artifact.json');
  });

  it('refuses a starting value that does not satisfy its field declaration', () => {
    const source = SERVED_FIXTURES.find((fixture) => fixture.name === 'signup');
    if (source === undefined) throw new Error('no signup fixture');
    const vector = source.vector as {
      readonly input: { readonly values: Readonly<Record<string, unknown>> };
    };
    const admission = admitFixture({
      ...source,
      vector: {
        ...vector,
        input: {
          ...vector.input,
          values: { ...vector.input.values, f_full_name: 42 },
        },
      },
    });

    expect(admission.kind).toBe('malformed');
    if (admission.kind !== 'malformed') return;
    expect(admission.detail).toContain('$.values.f_full_name');
  });

  it('refuses a dataset whose values have no restricted JSON form', () => {
    const source = SERVED_FIXTURES.find((fixture) => fixture.name === 'scheduling');
    if (source === undefined) throw new Error('no scheduling fixture');
    const dataset = source.tables as { readonly tables: readonly Record<string, unknown>[] };
    const [first, ...rest] = dataset.tables;
    if (first === undefined) throw new Error('no scheduling table');
    const admission = admitFixture({
      ...source,
      tables: { tables: [{ ...first, values: [1.5] }, ...rest] },
    });

    expect(admission.kind).toBe('malformed');
    if (admission.kind !== 'malformed') return;
    expect(admission.detail).not.toBe('');
  });
});
