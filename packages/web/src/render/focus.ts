import { focusable, isFocusable, isTabbable } from 'tabbable';

/**
 * Focus resolution for a revealed target.
 *
 * A reveal names one element id: a control, a records container, or a wrapper a host painted
 * through a `ControlComponents` slot. The element takes focus itself when it can, and otherwise
 * the reader is moved to the first thing inside it that can, which is what makes a host's
 * non-focusable wrapper behave like the control it stands in for.
 *
 * `tabbable` owns the focusability rules the browser also owns: native controls, `tabindex`,
 * `inert`, a disabled `<fieldset>`'s first `<legend>`, a closed `<details>`' first `<summary>`,
 * `visibility`, and radio-group tabbability. Only `display` is left to this module, because
 * `displayCheck: 'none'` is what keeps the walk off `getClientRects()`: a reveal runs in an
 * effect, and a synchronous layout read there forces a reflow for every ancestor of every
 * candidate. Reading computed style instead costs no layout.
 */
const FOCUS_OPTIONS = { displayCheck: 'none' } as const;

/** What `tabbable`'s collectors hand back, without restating its private element alias. */
type FocusableCandidate = ReturnType<typeof focusable>[number];

/**
 * Whether `element` is connected and no ancestor of it hides the subtree.
 *
 * `[hidden]` is read as an attribute rather than through the cascade: a section whose host styled
 * it `display: grid` beside the attribute would otherwise still be revealed into.
 */
function isExposedForReveal(element: Element): boolean {
  if (!element.isConnected) return false;
  const view = element.ownerDocument.defaultView;
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false;
    if (view !== null && view.getComputedStyle(node).display === 'none') return false;
  }
  return true;
}

/**
 * Focuses `container`, or the first focusable element inside it, and reports whether focus landed
 * on the element this function chose.
 *
 * The return value is read back from `ownerDocument.activeElement` rather than assumed: a browser
 * refuses `focus()` on an element it does not consider focusable, and a caller that trusted the
 * call would leave the reader where they were while believing the reveal succeeded.
 */
export function focusResolvedTarget(container: HTMLElement): boolean {
  if (!isExposedForReveal(container)) return false;
  if (isFocusable(container, FOCUS_OPTIONS)) {
    container.focus();
    if (container.ownerDocument.activeElement === container) return true;
  }
  // A tabbable candidate is the one a reader would have reached with Tab, so it comes before the
  // programmatic-only ones: a roving-`tabindex` list and a radio group both paint their real tab
  // stop after siblings that carry `-1`. Neither group is reordered, so a positive `tabindex` never
  // moves the reveal away from the first candidate in document order.
  const tabbableCandidates: FocusableCandidate[] = [];
  const programmaticCandidates: FocusableCandidate[] = [];
  for (const candidate of focusable(container, FOCUS_OPTIONS)) {
    if (!isExposedForReveal(candidate)) continue;
    if (isTabbable(candidate, FOCUS_OPTIONS)) tabbableCandidates.push(candidate);
    else programmaticCandidates.push(candidate);
  }
  for (const candidate of [...tabbableCandidates, ...programmaticCandidates]) {
    candidate.focus();
    if (candidate.ownerDocument.activeElement === candidate) return true;
  }
  return false;
}
