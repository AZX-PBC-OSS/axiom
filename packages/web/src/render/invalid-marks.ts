/**
 * The `aria-invalid` marks a page's issue lists hold on the controls they name.
 *
 * A summary names a control so a reader can be sent to what stands in the way. The binding paints
 * `aria-invalid` from the failures it has revealed, but a list also names requirements nobody has
 * answered yet, and a control a reader is pointed at must state that it is the one in question.
 * The mark is a DOM attribute rather than a rendered prop because the lists and the controls are
 * separate subtrees: a summary and a form are siblings rendered by the host, and a control the
 * host replaced through a component slot is markup this package does not render.
 *
 * One page can hold more than one list over one session: the announcement, and a count chip
 * beside it. Each names the controls it states, so a mark is held by every list that names it and
 * is released only when the last one stops. The element's own `aria-invalid`, painted by its
 * binding, is restored at that point, so the attribute is a state of the announcement and never a
 * permanent accusation.
 */

/** The elements a list may mark: a control, a read-only output, or the group an answer belongs to. */
const MARKABLE_TARGET = [
  'input, textarea, select, output, button, fieldset',
  '[role="button"], [role="checkbox"], [role="combobox"], [role="group"]',
  '[role="listbox"], [role="radio"], [role="radiogroup"], [role="searchbox"]',
  '[role="slider"], [role="spinbutton"], [role="switch"], [role="textbox"]',
].join(', ');

/** One mark this document holds on one element. */
interface HeldMark {
  readonly element: HTMLElement;
  /** The binding's latest answer, `null` when it carries no `aria-invalid` of its own. */
  announced: string | null;
  /** Binding writes arrive while the summary's mark covers them; keep the answer to restore current. */
  readonly observer: MutationObserver;
}

const heldMarks = new Map<HTMLElement, HeldMark>();
const namedTargets = new Map<symbol, ReadonlySet<string>>();

/**
 * The element a mark belongs on: the control or group the list names, or the control inside a
 * wrapper that is not itself one.
 *
 * A list names a form control, a read-only output, or the group its answer belongs to. Marking
 * the group is what tells a reader that the whole answer is in question: a radio group's first
 * option is not that answer, and a listbox has no option to single out. Only a wrapper that is
 * none of these is descended through.
 */
function markableTarget(element: HTMLElement | null): HTMLElement | undefined {
  if (element === null) return undefined;
  if (element.matches(MARKABLE_TARGET)) return element;
  return element.querySelector<HTMLElement>(MARKABLE_TARGET) ?? undefined;
}

/** Reads binding writes without mistaking the summary's own re-application for one. */
function updateAnnounced(mark: HeldMark, records: readonly MutationRecord[]): void {
  for (const record of records) {
    const current = mark.element.getAttribute('aria-invalid');
    // Re-applying the mark changes the binding's answer to `true`. That write is ours when it
    // starts at the answer we last recorded; a binding writing `true` over our mark starts at
    // `true` instead and is the new answer the release must preserve.
    if (current === 'true' && record.oldValue === mark.announced) continue;
    mark.announced = current;
  }
}

/** Gives one element back the latest state its binding painted. */
function releaseMark(mark: HeldMark): void {
  // A release can run in the same commit as a binding write, before the observer's microtask.
  updateAnnounced(mark, mark.observer.takeRecords());
  mark.observer.disconnect();
  if (mark.announced === null) mark.element.removeAttribute('aria-invalid');
  else mark.element.setAttribute('aria-invalid', mark.announced);
  delete mark.element.dataset['summaryInvalid'];
}

/** Starts one mark and watches the binding answer beneath it. */
function holdMark(element: HTMLElement): void {
  const announced = element.getAttribute('aria-invalid');
  const observer = new MutationObserver((records) => {
    const current = heldMarks.get(element);
    if (current?.observer !== observer) return;
    updateAnnounced(current, records);
    // The binding may repaint while a list still names the control. Its answer is recorded above,
    // but the summary's claim remains the visible answer until the last list releases.
    if (element.getAttribute('aria-invalid') !== 'true') {
      element.setAttribute('aria-invalid', 'true');
    }
  });
  heldMarks.set(element, { element, announced, observer });
  element.setAttribute('aria-invalid', 'true');
  element.dataset['summaryInvalid'] = '';
  observer.observe(element, {
    attributes: true,
    attributeFilter: ['aria-invalid'],
    attributeOldValue: true,
  });
}

/**
 * Reconciles the marks with every list's current names.
 *
 * Claims converge on the element rather than the id that reached it: a host may name a wrapper
 * while a session names the control inside it, and both claims belong to the same mark. A target
 * that is not painted yet contributes no mark; the caller's tree observer retries on arrival.
 */
function reconcileMarks(): void {
  const desired = new Set<HTMLElement>();
  for (const ids of namedTargets.values()) {
    for (const id of ids) {
      const element = markableTarget(document.getElementById(id));
      if (element !== undefined) desired.add(element);
    }
  }
  for (const [element, mark] of heldMarks) {
    if (desired.has(element)) continue;
    heldMarks.delete(element);
    releaseMark(mark);
  }
  for (const element of desired) {
    if (!heldMarks.has(element)) holdMark(element);
  }
}

/** Holds the marks one list states, and drops the ones it no longer does. */
export function holdInvalidMarks(list: symbol, targetIds: readonly string[]): void {
  namedTargets.set(list, new Set(targetIds));
  reconcileMarks();
}

/** Releases every mark one list holds, as its last act before it leaves the page. */
export function releaseInvalidMarks(list: symbol): void {
  namedTargets.delete(list);
  reconcileMarks();
}
