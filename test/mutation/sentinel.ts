/**
 * A trivial unit the mutation lane mutates to prove its own reporting.
 *
 * `tools/mutation-selfcheck.ts` runs Stryker over this file alone. Its one arithmetic mutant must
 * be reported **Killed**; a runner that reports it Survived is not executing the mutant, and every
 * score it prints for the real modules is meaningless. This file is not part of the shipped
 * runtime and is not in the lane's `mutate` glob.
 */
export function mutationSentinel(value: number): number {
  return value + 1;
}
