#!/usr/bin/env node
/**
 * The `axiom-cli` command line — the bin entry.
 *
 * This file is the process boundary and nothing else: it decides whether the module is the
 * program rather than an import, keeps a closed pipe from becoming a stack trace, and maps a
 * throw no command anticipated onto the exit code a failed compile already has. The six
 * commands, their argument grammar, the document readers and the terminal boundary live in
 * `./cli/`.
 *
 * Nothing that reaches a terminal is trusted; the escaping itself lives beside the writes in
 * `./cli/terminal.ts`.
 */
import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { main } from './cli/main.js';
import { causeText, ignoreClosedPipe, printErrorLine } from './cli/terminal.js';
import { EXIT_FAILED } from './cli/usage.js';

const modulePath = realpathSync(fileURLToPath(import.meta.url));

/** Whether this module is the program, compared by real path so a bin symlink still runs. */
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === modulePath;
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  ignoreClosedPipe(process.stdout);
  ignoreClosedPipe(process.stderr);
  // The process boundary is total: a command that cannot complete reports one line naming the
  // cause rather than the Node stack trace of whichever callee gave out. `main` returns an exit
  // code for every refusal it knows about, but a document can still drive a callee past its own
  // limits — a vector wide enough makes the metaschema validator accumulate more errors than its
  // recursion carries, and it raises instead of returning diagnostics. The compile did fail, so
  // the exit code is the one the contract already names for that; the cause is reported, not
  // swallowed.
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (cause) {
    printErrorLine(`axiom-cli: the command could not complete: ${causeText(cause)}`);
    process.exitCode = EXIT_FAILED;
  }
}
