import { describe, expect, it } from 'vitest';
import type { RenderNode } from '@azx-pbc/axiom-react';
import { toNativeProps } from '@azx-pbc/axiom-native/projection';

/**
 * The heading level the render tree states reaches the props the platform paints.
 *
 * `RenderNode` gives every titled container and title-only node a `level`, and says why: "The
 * layout walk already knows the depth: a block placed inside a section is one level below it. An
 * adapter that hard-codes a level skips one on every document whose chrome sits at a depth other
 * than the one it guessed (`WCAG 1.3.1`, `2.4.10`), so the tree states it." A platform expresses
 * that depth on the accessibility element itself — React Native Web through `accessibilityLevel`
 * (or `aria-level`) on the heading role, React Native's own accessibility API through the nearest
 * equivalent a device exposes — so the projector is where the fact is either carried or lost.
 *
 * The page this projection produces is the only heading structure the native example has: every
 * container title that announces as a header is painted from these props, so a level dropped
 * here is a document whose headings are all the same rank. The node kinds below are the ones
 * `toNativeProps` answers with the `header` role; a summary card answers `summary` and paints its
 * title as body text, so its rank is a decision for the adapter's shape rather than a fact this
 * projection drops.
 */
function section(level: 2 | 3 | 4 | 5 | 6): RenderNode {
  return {
    kind: 'section',
    nodeId: `section.level-${String(level)}`,
    title: `Section at ${String(level)}`,
    level,
    columns: 1,
    collapsible: false,
    children: [],
  };
}

function step(level: 2 | 3 | 4 | 5 | 6): RenderNode {
  return {
    kind: 'step',
    nodeId: `step.level-${String(level)}`,
    stepId: `step_${String(level)}`,
    title: `Step at ${String(level)}`,
    level,
    columns: 1,
    children: [],
  };
}

function heading(level: 2 | 3 | 4 | 5 | 6): RenderNode {
  return {
    kind: 'heading',
    nodeId: `heading.level-${String(level)}`,
    level,
    title: `Heading at ${String(level)}`,
  };
}

function sopBlock(level: 2 | 3 | 4 | 5 | 6): RenderNode {
  return {
    kind: 'sop_block',
    nodeId: `sop.level-${String(level)}`,
    level,
    title: `Procedure at ${String(level)}`,
    body: 'One step.',
  };
}

const NODES = [
  ['section', section],
  ['step', step],
  ['heading', heading],
  ['sop_block', sopBlock],
] as const;

const LEVELS = [2, 3, 4, 5, 6] as const;

describe('the native projection', () => {
  it.each(NODES.flatMap(([kind, make]) => LEVELS.map((level) => [kind, level, make] as const)))(
    'carries the declared level of a %s at depth %i',
    (kind, level, make) => {
      const props = toNativeProps(make(level));
      expect(props, `${kind} at level ${String(level)}`).toMatchObject({
        accessibilityRole: 'header',
        accessibilityLevel: level,
      });
    },
  );
});
