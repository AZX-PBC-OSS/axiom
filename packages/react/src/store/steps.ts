/**
 * The two pure step helpers a branching flow needs, `[MODEL-3.1.3]`.
 *
 * The cursor is the host's: these answer where a move lands, never move anything. A hidden
 * step is skipped in both directions, so a wizard whose middle page a gate hid cannot strand
 * the user between the page they left and the page they meant to reach. A cursor that names a
 * step no longer in the flow starts from the flow's own order rather than failing.
 */

/** The first visible step after `from`, or `undefined` when `from` is the last one. */
export function nextVisibleStepId(
  steps: readonly string[],
  visible: ReadonlySet<string>,
  from: string,
): string | undefined {
  const index = steps.indexOf(from);
  const start = index < 0 ? -1 : index;
  for (let cursor = start + 1; cursor < steps.length; cursor += 1) {
    const stepId = steps[cursor];
    if (stepId !== undefined && visible.has(stepId)) return stepId;
  }
  return undefined;
}

/** The first visible step before `from`, or `undefined` when `from` is the first one. */
export function previousVisibleStepId(
  steps: readonly string[],
  visible: ReadonlySet<string>,
  from: string,
): string | undefined {
  const index = steps.indexOf(from);
  const start = index < 0 ? steps.length : index;
  for (let cursor = start - 1; cursor >= 0; cursor -= 1) {
    const stepId = steps[cursor];
    if (stepId !== undefined && visible.has(stepId)) return stepId;
  }
  return undefined;
}
