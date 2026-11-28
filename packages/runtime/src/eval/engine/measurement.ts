/**
 * Measurement hooks for the commit diff.
 *
 * A commit compares the state it derived with what a subscriber last observed, once to decide
 * which bindings changed and once to state the patches. A binding whose derived entry is the
 * committed object itself cannot have moved, so it is skipped rather than compared; the count
 * states that as a number, so a pass that re-examines every entry of a wide form fails a budget
 * instead of being noticed on a stopwatch. A hook is never an input: no decision reads it.
 */
let examinations = 0;

/** Records one binding's derived entry examined by the commit diff. */
export function noteBindingDiffExamination(): void {
  examinations += 1;
}

/**
 * The binding entries the commit diff examined since the process started.
 *
 * One entry per binding on each of the two comparisons (notifications, then patches), so a commit
 * that moved one binding costs two and a commit that moved none costs nothing. An entry the pass
 * carried over as the committed object is not examined: its facts are the ones already observed.
 */
export function bindingDiffExaminations(): number {
  return examinations;
}

let deliveryWalks = 0;

/** Records one full-form delivery-index walk performed to evict revoked subscriptions. */
export function noteDeliveryIndexWalk(): void {
  deliveryWalks += 1;
}

/**
 * The full-form delivery-index walks `evictRevoked` performed since the process started.
 *
 * Indexing every delivered binding on a form is proportional to the fields plus rows. A commit
 * that cannot revoke any binding (a value write with unchanged access and no structural or
 * row-identity change) skips the walk, so the count moves only for commits that can actually
 * revoke a subscription: overlay changes, structural removals, row re-keying, container
 * replacements and hydration.
 */
export function deliveryIndexWalks(): number {
  return deliveryWalks;
}
