import { spawn, spawnSync } from 'node:child_process';

/**
 * A child process, and every process it started, under a timeout that can stop them all.
 *
 * `execFile`'s own `timeout` signals the one process it spawned. A tool wrapper (`pnpm` →
 * `size-limit` → `esbuild`) is not that process: killing `pnpm` leaves the bundler running, holding
 * the CPU and the pipes of the run that has already given up on it. The child here is therefore a
 * process-group leader on POSIX (`detached`) and is signalled as a group, so a descendant that
 * inherited the group dies with it. Windows has no process group to signal, so its tree is ended
 * with `taskkill /T /F`, the platform's own tree supervisor; both spellings are explicit below
 * because the difference is the platform's, not a fallback.
 *
 * The promise settles on the process's own `close`, after the standard streams are drained, so a
 * caller reads the whole report rather than whatever had arrived when the tree was stopped.
 */
export interface ExecTreeOptions {
  /** Directory the command runs in; the current one when omitted. */
  readonly cwd?: string;
  /** How long the whole tree may run. On expiry the tree is stopped and the promise rejects. */
  readonly timeoutMs: number;
}

/** What a finished command left behind, whatever its exit status. */
export interface ExecTreeOutcome {
  readonly stdout: string;
  readonly stderr: string;
  /** The exit status, or `null` when a signal ended it. */
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

/**
 * The error a timed-out tree rejects with, so a caller can tell a hang from a failure.
 *
 * It carries what the command printed before it stopped: a tool that hangs half way through its
 * report has usually said what it was doing, and a timeout with no output is impossible to diagnose
 * after the tree it came from is gone.
 */
export class ExecTreeTimeoutError extends Error {
  readonly file: string;
  readonly timeoutMs: number;
  readonly stdout: string;
  readonly stderr: string;

  constructor(file: string, timeoutMs: number, output: { stdout: string; stderr: string }) {
    super(`${file} did not finish within ${String(timeoutMs)} ms; its process tree was stopped`);
    this.name = 'ExecTreeTimeoutError';
    this.file = file;
    this.timeoutMs = timeoutMs;
    this.stdout = output.stdout;
    this.stderr = output.stderr;
  }
}

/**
 * Ends a child and every process it started.
 *
 * A POSIX child spawned `detached` leads its own group, so the negative pid names that group:
 * `process.kill(-pid, …)` is the one call that reaches the grandchildren. Windows has no equivalent
 * signal, and `taskkill /T` walks the parent/child tree instead. A process that already exited is
 * not an error — there is nothing left to stop, which is the outcome the caller wanted.
 */
function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

/**
 * Runs a command with the timeout belonging to the whole process tree, not just the first process.
 *
 * The exit status is reported rather than thrown: the tools this runs write their report and then
 * exit non-zero to state a budget breach, and that report is what a caller needs to read.
 */
export function execFileTree(
  file: string,
  args: readonly string[],
  options: ExecTreeOptions,
): Promise<ExecTreeOutcome> {
  return new Promise<ExecTreeOutcome>((resolve, reject) => {
    const child = spawn(file, [...args], {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      // A POSIX group leader is what makes the negative-pid kill above reach the descendants. On
      // Windows `detached` would open a console of its own, and `taskkill /T` needs the tree anyway.
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      // The pipes are closed here rather than left to the doomed tree: a caller that reads a
      // timeout as a failure must not wait on a stream the tree no longer writes to.
      killTree(child.pid);
      child.stdout.destroy();
      child.stderr.destroy();
      reject(new ExecTreeTimeoutError(file, options.timeoutMs, { stdout, stderr }));
    }, options.timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code, signal });
    });
  });
}
