import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  CompiledSchema,
  LayoutNode,
  LayoutNodeView,
  LayoutStep,
} from '@azx-pbc/axiom-runtime';
import { renderLayout } from '@azx-pbc/axiom-react';
import type { RenderHeadingLevel, RenderNode } from '@azx-pbc/axiom-react';

/**
 * The outline of every corpus fixture, as the render tree states it.
 *
 * A host paints one heading per section, step, group, heading, SOP block and summary card, and
 * the level it paints is the level the tree hands it. An adapter that guesses a level instead —
 * a hard-coded `h4` for a summary card, say — turns "h2 → h3" into "h2 → h4" on every document
 * whose chrome sits at the top depth, and a screen reader's outline then skips a rank. So the
 * tree must carry the depth for every node that paints a title, and the walk below fails a
 * fixture whose tree states a heading more than one rank below its parent.
 *
 * The corpus is the input rather than a generated document on purpose: the failing fixtures in
 * the audit were the served corpus forms, and a shape generated here could keep the property
 * while a real artifact lost it. The walk reads the authored layout with every node visible
 * rather than the evaluated presentation channel: a heading's rank is a property of where the
 * layout placed it, and a rule that hides a callout today must not excuse an outline defect in a
 * section that is painted for another record.
 */

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '../../../..');
const CORPUS = path.join(REPOSITORY_ROOT, 'spec/corpus/business-process');

/** The level of the page's own `h1`, which is the root the embedded form hangs below. */
const PAGE_HEADING: RenderHeadingLevel = 2;

const TRANSLATE = (key: string): string => key;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A committed compiled artifact, which the corpus README says every directory carries. */
function isCompiledSchema(value: unknown): value is CompiledSchema {
  // A rule-only artifact carries no layout, which is a legal document: it contributes no chrome
  // and no heading, and the walk below has nothing to check.
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    Array.isArray(value['fields']) &&
    (value['layout'] === undefined || Array.isArray(value['layout']))
  );
}

/**
 * One authored layout node as a view, with visibility left to the walk.
 *
 * `renderLayout` reads only the view's kind, its resolved keys and its children; a node the
 * presentation channel would hide contributes nothing when the host is painting a different
 * record, but its rank is still authored. A neutral view is therefore the honest input for an
 * outline: every declared node is present and `visible` is `true` throughout.
 */
function viewOf(node: LayoutNode, nodeId: string): LayoutNodeView {
  const base = { nodeId, visible: true };
  switch (node.kind) {
    case 'section':
      return {
        ...base,
        kind: 'section',
        ...(node.sectionId === undefined ? {} : { sectionId: node.sectionId }),
        titleKey: node.titleKey,
        ...(node.descriptionKey === undefined ? {} : { descriptionKey: node.descriptionKey }),
        columns: node.columns,
        collapsible: node.collapsible ?? false,
        ...(node.defaultExpanded === undefined ? {} : { defaultExpanded: node.defaultExpanded }),
        hideWhenEmpty: node.hideWhenEmpty ?? false,
        empty: false,
        children: viewsOf(node.children, nodeId),
      };
    case 'group':
      return {
        ...base,
        kind: 'group',
        ...(node.titleKey === undefined ? {} : { titleKey: node.titleKey }),
        ...(node.descriptionKey === undefined ? {} : { descriptionKey: node.descriptionKey }),
        columns: node.columns,
        collapsible: node.collapsible ?? false,
        ...(node.defaultExpanded === undefined ? {} : { defaultExpanded: node.defaultExpanded }),
        hideWhenEmpty: node.hideWhenEmpty ?? false,
        empty: false,
        children: viewsOf(node.children, nodeId),
      };
    case 'wizard':
      return {
        ...base,
        kind: 'wizard',
        children: node.children.map((step, index) =>
          stepViewOf(step, `${nodeId}.children[${String(index)}]`),
        ),
      };
    case 'step':
      return stepViewOf(node, nodeId);
    case 'field':
      return { ...base, kind: 'field', fieldId: node.fieldId, colSpan: node.colSpan };
    case 'heading':
      return {
        ...base,
        kind: 'heading',
        titleKey: node.titleKey,
        ...(node.textKey === undefined ? {} : { textKey: node.textKey }),
      };
    case 'callout':
      return {
        ...base,
        kind: 'callout',
        tone: node.tone,
        ...(node.titleKey === undefined ? {} : { titleKey: node.titleKey }),
        textKey: node.textKey,
      };
    case 'divider':
      return { ...base, kind: 'divider' };
    case 'sop_block':
      return {
        ...base,
        kind: 'sop_block',
        ...(node.sectionId === undefined ? {} : { sectionId: node.sectionId }),
        titleKey: node.titleKey,
        ...(node.textKey === undefined ? {} : { textKey: node.textKey }),
      };
    case 'summary_card':
      return {
        ...base,
        kind: 'summary_card',
        ...(node.sectionId === undefined ? {} : { sectionId: node.sectionId }),
        titleKey: node.titleKey,
        ...(node.textKey === undefined ? {} : { textKey: node.textKey }),
        readouts: (node.readouts ?? []).map((readout) => ({ labelKey: readout.labelKey })),
        fields: node.fields ?? [],
      };
  }
}

function stepViewOf(node: LayoutStep, nodeId: string): Extract<LayoutNodeView, { kind: 'step' }> {
  return {
    nodeId,
    visible: true,
    kind: 'step',
    ...(node.sectionId === undefined ? {} : { sectionId: node.sectionId }),
    stepId: node.stepId,
    titleKey: node.titleKey,
    ...(node.descriptionKey === undefined ? {} : { descriptionKey: node.descriptionKey }),
    ...(node.gateId === undefined ? {} : { gateId: node.gateId }),
    columns: node.columns,
    hideWhenEmpty: node.hideWhenEmpty ?? false,
    empty: false,
    children: viewsOf(node.children, nodeId),
  };
}

function viewsOf(nodes: readonly LayoutNode[], parentId: string): readonly LayoutNodeView[] {
  return nodes.map((node, index) => viewOf(node, `${parentId}.children[${String(index)}]`));
}

/** The nodes that paint a heading, and so must state the depth they paint it at. */
function headingLevelOf(node: RenderNode): RenderHeadingLevel | undefined {
  switch (node.kind) {
    case 'section':
    case 'group':
    case 'step':
    case 'heading':
    case 'sop_block':
    case 'summary_card':
      return node.level;
    default:
      return undefined;
  }
}

/** The node kinds that paint a heading, and so must state the depth they paint it at. */
function paintsHeading(kind: RenderNode['kind']): boolean {
  switch (kind) {
    case 'section':
    case 'group':
    case 'step':
    case 'heading':
    case 'sop_block':
    case 'summary_card':
      return true;
    default:
      return false;
  }
}

/** One outline defect: a heading that states no depth, or one more than a rank below its parent. */
interface OutlineDefect {
  readonly fixture: string;
  readonly nodeId: string;
  readonly kind: string;
  readonly problem: 'missing-level' | 'too-deep';
  readonly level?: RenderHeadingLevel;
  readonly parentLevel: number;
}

/**
 * Every heading that states no depth, or sits more than one rank below the heading containing it.
 *
 * `parentLevel` starts at 1, the page's `h1`: a top-level section is an `h2` and is allowed. The
 * walk only descends into containers; a control paints no heading and a record list is namespaced
 * by its own label rather than by a heading in this tree.
 */
function outlineDefects(fixture: string, nodes: readonly RenderNode[]): readonly OutlineDefect[] {
  const defects: OutlineDefect[] = [];
  const visit = (node: RenderNode, parentLevel: number): void => {
    const level = headingLevelOf(node);
    if (paintsHeading(node.kind) && level === undefined) {
      // The old node shapes reached here: `sop_block` and `summary_card` painted a heading and
      // stated no depth, so an adapter had to guess one. A type says every heading kind has a
      // level; this arm is the runtime check that a shape added later cannot quietly skip it.
      defects.push({
        fixture,
        nodeId: node.nodeId,
        kind: node.kind,
        problem: 'missing-level',
        parentLevel,
      });
    } else if (level !== undefined && level > parentLevel + 1) {
      defects.push({
        fixture,
        nodeId: node.nodeId,
        kind: node.kind,
        problem: 'too-deep',
        level,
        parentLevel,
      });
    }
    const childrenLevel = level ?? parentLevel;
    switch (node.kind) {
      case 'section':
      case 'group':
      case 'step':
      case 'wizard':
        for (const child of node.children) visit(child, childrenLevel);
        return;
      case 'records':
      case 'record':
        // A record's members are controls rather than chrome; the container's own label is a
        // group name, not a heading, so the walk does not lower the rank here.
        return;
      default:
        return;
    }
  };
  for (const node of nodes) visit(node, 1);
  return defects;
}

/** One fixture's compiled artifact revisions. */
interface Fixture {
  readonly name: string;
  readonly artifacts: readonly { readonly file: string; readonly source: string }[];
}

/** Every committed fixture under the corpus, with each artifact revision it carries. */
async function fixtures(): Promise<readonly Fixture[]> {
  const entries = await readdir(CORPUS, { withFileTypes: true });
  const found: Fixture[] = [];
  for (const entry of entries.filter((candidate) => candidate.isDirectory())) {
    const directory = path.join(CORPUS, entry.name);
    const files = (await readdir(directory))
      .filter((file) => /^artifact[^/]*\.json$/u.test(file))
      .sort();
    const artifacts = await Promise.all(
      files.map(async (file) => ({
        file,
        source: await readFile(path.join(directory, file), 'utf8'),
      })),
    );
    found.push({ name: entry.name, artifacts });
  }
  return found.sort((left, right) => left.name.localeCompare(right.name));
}

/** Parses one committed artifact, failing the case by name when it is not a compiled schema. */
function artifactOrThrow(fixture: string, file: string, source: string): CompiledSchema {
  const parsed: unknown = JSON.parse(source);
  if (!isCompiledSchema(parsed)) {
    throw new Error(`${fixture}/${file} is not a compiled schema`);
  }
  return parsed;
}

describe('the render tree states the heading depth it paints', () => {
  it('never places a heading more than one rank below its parent, in any corpus fixture', async () => {
    const corpus = await fixtures();
    expect(corpus.length, 'the corpus names no fixture').toBeGreaterThan(0);
    const defects: OutlineDefect[] = [];
    const fixturesWithChrome: string[] = [];
    for (const fixture of corpus) {
      for (const artifact of fixture.artifacts) {
        const compiled = artifactOrThrow(fixture.name, artifact.file, artifact.source);
        const tree = renderLayout({
          layout: compiled.layout === undefined ? [] : viewsOf(compiled.layout, 'layout'),
          fields: compiled.fields,
          translate: TRANSLATE,
        });
        if (tree.some((node) => node.kind === 'sop_block' || node.kind === 'summary_card')) {
          fixturesWithChrome.push(`${fixture.name}/${artifact.file}`);
        }
        defects.push(...outlineDefects(`${fixture.name}/${artifact.file}`, tree));
      }
    }
    // The property must be exercised by the chrome the old adapter guesses a level for: a
    // corpus that declared none of it would pass the walk while painting every card as `h4`.
    expect(fixturesWithChrome.length).toBeGreaterThan(0);
    expect(defects).toEqual([]);
  });

  it('names a SOP block and a summary card at the depth their container gives them', () => {
    // A tree built by hand, so the assertion is about the walk and not about which corpus
    // artifact happens to place chrome at the top level.
    const compiled: CompiledSchema = {
      schemaId: 'outline_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
      layout: [
        {
          kind: 'section',
          titleKey: 'section.outer',
          columns: 1,
          children: [
            { kind: 'sop_block', titleKey: 'sop.how', textKey: 'sop.how.body' },
            {
              kind: 'group',
              titleKey: 'group.inner',
              columns: 1,
              children: [
                { kind: 'summary_card', titleKey: 'summary.inner' },
                { kind: 'heading', titleKey: 'heading.inner' },
              ],
            },
          ],
        },
      ],
      messages: {},
    };
    const tree = renderLayout({
      layout: viewsOf(compiled.layout ?? [], 'layout'),
      fields: compiled.fields,
      translate: TRANSLATE,
    });
    const section = tree[0];
    if (section?.kind !== 'section') throw new Error('no section');
    expect(section.level).toBe(PAGE_HEADING);
    const sop = section.children[0];
    if (sop?.kind !== 'sop_block') throw new Error('no SOP block');
    expect(sop.level).toBe(3);
    const group = section.children[1];
    if (group?.kind !== 'group') throw new Error('no group');
    const summary = group.children[0];
    if (summary?.kind !== 'summary_card') throw new Error('no summary card');
    const heading = group.children[1];
    if (heading?.kind !== 'heading') throw new Error('no heading');
    expect([summary.level, heading.level]).toEqual([4, 4]);
  });
});
