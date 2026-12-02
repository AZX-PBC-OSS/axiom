import { describe, expect, it } from 'vitest';
import { execFileTree, ExecTreeTimeoutError } from '../../tools/exec-tree.js';

/**
 * The timeout belongs to the process tree, not to the process that was spawned.
 *
 * `execFile`'s `timeout` signals one process. The measurement it guards is `pnpm -> size-limit ->
 * esbuild`, so a signal that stops only `pnpm` leaves the bundler running: it keeps a core busy and
 * keeps the run's pipes open, into the rest of a CI lane that has already given up on it. These
 * cases pin the supervisor that replaced it, against a real tree rather than a mocked spawn — the
 * behaviour under test *is* the platform's process handling, so a mock would assert nothing.
 *
 * The descendants are observed by pid, not by exit code: a grandchild that survives reports
 * `process.kill(pid, 0)` successfully, which is exactly the assertion the old arrangement failed.
 */

/** Whether a pid names a live process, in the one spelling that answers for another process. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * A parent that starts a grandchild and then hangs, reporting the grandchild's pid first.
 *
 * Printed before the hang so the pid needs no sleep to be read: the promise settles on the parent's
 * report, and the kill then has a known target to check.
 */
const SPAWNS_AND_HANGS = `
const { spawn } = require('node:child_process');
const grandchild = spawn(process.execPath, ['-e', 'setInterval(function () {}, 1000)'], {
  stdio: 'ignore',
});
process.stdout.write(String(grandchild.pid) + '\\n');
setInterval(function () {}, 1000);
`;

/** Polls for a pid to disappear, bounded by the timeout's own budget rather than a fixed sleep. */
async function settles(pid: number, withinMs: number): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return !isAlive(pid);
}

describe('a command under a tree timeout', () => {
  it('reports the exit status and the whole output of a command that finishes', async () => {
    const ran = await execFileTree(
      process.execPath,
      ['-e', "process.stdout.write('out'); process.stderr.write('err'); process.exit(3)"],
      { timeoutMs: 30_000 },
    );
    expect(ran.code).toBe(3);
    expect(ran.signal).toBeNull();
    expect(ran.stdout).toBe('out');
    expect(ran.stderr).toBe('err');
  });

  it('rejects with a timeout error rather than the tool’s own failure', async () => {
    await expect(
      execFileTree(process.execPath, ['-e', 'setInterval(function () {}, 1000)'], {
        timeoutMs: 300,
      }),
    ).rejects.toBeInstanceOf(ExecTreeTimeoutError);
  });

  it.skipIf(process.platform === 'win32')(
    'stops a grandchild the timed-out command started',
    async () => {
      // Windows ends a tree with `taskkill /T`, which walks the parent/child relation instead of a
      // process group; the pid check this case makes is the POSIX group's answer, so it is asserted
      // where a group exists. `killTree` names the Windows spelling for the same reason.
      const error: unknown = await execFileTree(process.execPath, ['-e', SPAWNS_AND_HANGS], {
        timeoutMs: 700,
      }).then(
        () => undefined,
        (failure: unknown) => failure,
      );
      expect(error).toBeInstanceOf(ExecTreeTimeoutError);
      const pid = Number(error instanceof ExecTreeTimeoutError ? error.stdout.trim() : '');
      expect(Number.isSafeInteger(pid) && pid > 0).toBe(true);
      // A survivor answers `process.kill(pid, 0)`; the tree timeout is what makes it stop answering.
      expect(await settles(pid, 5_000)).toBe(true);
    },
  );
});
