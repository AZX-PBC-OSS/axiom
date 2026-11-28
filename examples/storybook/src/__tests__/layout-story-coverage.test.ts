import { describe, expect, it } from 'vitest';
import type { LayoutNode } from '@azx-pbc/axiom-runtime';
import * as layouts from '../layouts/Layouts.stories.js';

/**
 * The review surface's layout table must describe the closed grammar exactly.
 *
 * `Controls.stories.tsx` is held to `CONTROLS` by `src/fixtures/control-fixtures.test.ts` and the
 * storybook's own description promises "every control, every layout container". A layout kind
 * added to `MODEL-3.1.1` therefore has to appear here too, and the `Record<LayoutNode['kind'], true>`
 * below is what makes a new kind a typecheck failure instead of a silently thinner review surface.
 *
 * The kinds are gathered from the story documents rather than from the file's prose: a story whose
 * fixture happens to mention a kind in a note has not painted it. A kind that appears only as a
 * side effect of a capability fixture is not reviewed as a container, so this gate asks the group
 * that owns containers to carry each one; a fix may instead widen the gate to every story module.
 */

/** The closed ten-kind layout grammar, derived from the runtime union. */
const GRAMMAR: Readonly<Record<LayoutNode['kind'], true>> = {
  section: true,
  group: true,
  wizard: true,
  step: true,
  field: true,
  heading: true,
  callout: true,
  divider: true,
  sop_block: true,
  summary_card: true,
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every `kind` a node tree states, at any depth. */
function kindsIn(value: unknown, found: Set<string>): void {
  if (Array.isArray(value)) {
    for (const entry of value) kindsIn(entry, found);
    return;
  }
  if (!isRecord(value)) return;
  const kind = value['kind'];
  if (typeof kind === 'string') found.add(kind);
  for (const member of Object.values(value)) kindsIn(member, found);
}

/** The layout a story paints, from its `args.schema`. */
function schemaLayoutOf(story: unknown): unknown {
  if (!isRecord(story)) return undefined;
  const args = story['args'];
  if (!isRecord(args)) return undefined;
  const schema = args['schema'];
  if (!isRecord(schema)) return undefined;
  return schema['layout'];
}

describe('the layout stories', () => {
  it('paints every kind of the closed layout grammar', () => {
    const painted = new Set<string>();
    for (const [name, story] of Object.entries(layouts)) {
      if (name === 'default') continue;
      kindsIn(schemaLayoutOf(story), painted);
    }
    const missing = Object.keys(GRAMMAR).filter((kind) => !painted.has(kind));
    expect(missing, 'layout kinds the Layouts group never paints').toEqual([]);
  });
});
