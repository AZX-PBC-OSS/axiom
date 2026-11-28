import { describe, expect, it } from 'vitest';
import { runBenchScreen, screenArtifact, screenValues } from '../bench/screen';

/**
 * The scale screen's contract, asserted on counts.
 *
 * No duration appears here: a wall-clock assertion fails on a loaded runner and proves nothing
 * about the code. What is asserted is the shape — how many controls 500 fields, 20 rows and a
 * 30,000-item list cost the layout walk, and that it walked once. The mounted page's counts are
 * observed in the UI lane (`native/bench-mount.test.tsx`); this one measures the walk.
 */
describe('the mobile scale screen', () => {
  it('renders 500 fields, 20 rows and one 30,000-item list in a single pass', () => {
    const metrics = runBenchScreen();
    expect(metrics.fields).toBe(502);
    expect(metrics.recordRows).toBe(20);
    expect(metrics.recordMembers).toBe(3);
    expect(metrics.listItems).toBe(30000);
    expect(metrics.layoutNodes).toBe(6);
    // 500 scalar controls, one list control, one control per record member: the list's 30,000
    // items are one binding, never 30,000 nodes.
    expect(metrics.controls).toBe(504);
    expect(metrics.renderedNodes).toBe(508);
    expect(metrics.treeWalks).toBe(1);
  });

  it('declares the record members and the list item domain the counts describe', () => {
    const artifact = screenArtifact();
    const record = artifact.fields.find((field) => field.fieldId === 'f_measures');
    const list = artifact.fields.find((field) => field.fieldId === 'f_codes');
    expect(record?.fields?.length).toBe(3);
    expect(list?.items?.primitive).toBe('string');
    expect(Object.keys(screenValues())).toHaveLength(502);
  });
});
