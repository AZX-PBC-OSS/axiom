import { spawn } from 'node:child_process';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';

/**
 * A restarting wrapper for one example's `server.ts`.
 *
 * The two examples' static servers can exit when the browser closes a connection mid-response
 * (a test that fails and is torn down while a bundle is still streaming). That is a property of
 * the demo host, not of the application under test: a persona journey must not lose the rest of
 * its run because an earlier page was closed under a large asset. The wrapper restarts the same
 * `dist` on the same port and says so on stderr, so the restart is visible in the lane's output
 * rather than silent.
 *
 * Usage: `tsx test/personas/support/serve.ts <example-dir> <port>` from the repository root.
 */
const [dirArg, portArg] = process.argv.slice(2);
if (dirArg === undefined || portArg === undefined) {
  throw new Error('usage: serve.ts <example-dir> <port>');
}

const root = process.cwd();
const cwd = path.resolve(root, dirArg);
const env = { ...process.env, PORT: portArg };

let child: ChildProcess | undefined;
let stopping = false;

function start(): void {
  child = spawn(path.join(root, 'node_modules/.bin/tsx'), ['server.ts'], {
    cwd,
    env,
    stdio: 'inherit',
  });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    // A signal is the harness stopping this server (a port cleanup, a killed lane). Restarting
    // it would fight the operator; only a code exit — the disconnect crash this wrapper exists
    // for — is restarted.
    if (signal !== null) {
      console.error(`[personas] ${dirArg} server stopped by ${signal}; not restarting`);
      return;
    }
    console.error(`[personas] ${dirArg} server exited (${String(code)}); restarting`);
    setTimeout(start, 250);
  });
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    stopping = true;
    child?.kill(signal);
    process.exit(0);
  });
}

process.on('exit', () => {
  child?.kill('SIGTERM');
});

start();
