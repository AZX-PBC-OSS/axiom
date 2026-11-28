/**
 * Whether a module is the file Node ran.
 *
 * Each command in this package — the harness, the fixture regenerator and the vector
 * regenerator — is a library its test imports and a script an operator runs, so it decides for
 * itself which of the two it is. The decision lives here because getting it wrong is silent:
 * a comparison that does not match runs no `main()`, prints nothing and still exits zero, so a
 * gate stops gating and the run looks green. It is shared rather than written three times so
 * the three cannot drift apart again.
 *
 * It imports no package symbol, so the regenerator keeps its rule of reaching the compiler only
 * through the command line it spawns.
 */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** True when this module is the file Node ran, compared by real path so a symlink still runs. */
export function isEntryPoint(moduleUrl: string): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}
