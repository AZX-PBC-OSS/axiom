/**
 * The command table: which argv names which command, and what an unknown name gets.
 *
 * Help is an option of every command rather than a scan of the raw arguments, so `--help` is
 * only help where a command would read an option — a file named `--help` after `--` stays a
 * file, and `axiom-cli frobnicate --help` is the unknown-command refusal it is.
 */
import { refuseUsage } from './args.js';
import { runCheck } from './check.js';
import { runCompile } from './compile.js';
import { runCompileDataset } from './dataset.js';
import { runDiff } from './diff.js';
import { runExplainDeps } from './explain.js';
import { runTest } from './test.js';
import { USAGE, showHelp } from './usage.js';

const COMMAND_NAMES = 'check, compile, compile-dataset, test, diff or explain-deps';

export async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) return refuseUsage(USAGE.summary, `name a command: ${COMMAND_NAMES}`);
  if (command === '--help' || command === '-h' || command === 'help') return showHelp();
  switch (command) {
    case 'check':
      return runCheck(rest);
    case 'compile':
      return runCompile(rest);
    case 'compile-dataset':
      return runCompileDataset(rest);
    case 'test':
      return runTest(rest);
    case 'diff':
      return runDiff(rest);
    case 'explain-deps':
      return runExplainDeps(rest);
    default:
      return refuseUsage(
        USAGE.summary,
        `\`${command}\` is not a command; expected one of ${COMMAND_NAMES}`,
      );
  }
}
