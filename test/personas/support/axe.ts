import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

/**
 * The persona lane's axe audit, pinned to WCAG 2.2 A and AA.
 *
 * Unlike the Storybook sweep in `examples/storybook/e2e/a11y.spec.ts` (which runs axe's full
 * default rule set scoped to `#storybook-root` without `withTags`), this scan runs over the full
 * served page a persona actually meets and pins the standard tags explicitly. A violation that
 * only appears once a host composes the renderer (a duplicate landmark, a heading order broken by
 * the app bar, or a relation the host's chrome widens) is invisible in isolated stories and is
 * caught here instead.
 *
 * The tag list is WCAG 2.2 A and AA. The default axe rule set includes best-practice rules that
 * are not a conformance claim, and a gate that fails on those teaches a maintainer to disable
 * rules; naming the tags keeps the failure about the standard the product is held to.
 */
const WCAG_22_AA: readonly string[] = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Every violation on the current page, one sentence each: the rule id, the impact, the help text
 * and the target node. A failure that names `form-field-multiple-labels` and
 * `[data-binding="f_email"] input` is repairable; a failure that names the page is not.
 */
export async function axeViolations(page: Page): Promise<readonly string[]> {
  const results = await new AxeBuilder({ page }).withTags([...WCAG_22_AA]).analyze();
  return results.violations.map((violation) => {
    const targets = violation.nodes.flatMap((node) => node.target).join(', ');
    return `${violation.id} [${violation.impact ?? 'unknown'}] ${violation.help} — ${targets}`;
  });
}
