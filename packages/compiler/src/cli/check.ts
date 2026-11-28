/** `axiom-cli check`: validate one schema and report every diagnostic. */
import { parseArgs } from 'node:util';
import {
  DATASET_OPTIONS,
  COMMAND_PARSE,
  HELP_OPTION,
  MAX_DIAGNOSTICS_OPTION,
  handleUniversalOptions,
  parsedOrUsage,
  readDiagnosticCap,
  singlePositional,
} from './args.js';
import { loadSchema } from './schema.js';
import { USAGE, EXIT_OK, EXIT_USAGE } from './usage.js';
import { printLine } from './terminal.js';
import { displayPath } from './read.js';

const CHECK_OPTIONS = {
  ...DATASET_OPTIONS,
  ...MAX_DIAGNOSTICS_OPTION,
  ...HELP_OPTION,
} as const;

export async function runCheck(args: readonly string[]): Promise<number> {
  const parsed = parsedOrUsage(
    () => parseArgs({ args, options: CHECK_OPTIONS, ...COMMAND_PARSE }),
    USAGE.check,
    CHECK_OPTIONS,
  );
  if (parsed === undefined) return EXIT_USAGE;
  const handled = handleUniversalOptions(parsed, CHECK_OPTIONS, USAGE.check);
  if (handled !== undefined) return handled;
  const target = singlePositional(parsed.positionals, USAGE.check);
  if (target === undefined) return EXIT_USAGE;
  const cap = readDiagnosticCap(parsed.values['max-diagnostics'], USAGE.check);
  if (cap === undefined) return EXIT_USAGE;
  const loaded = await loadSchema(
    target,
    parsed.values.dataset ?? [],
    parsed.values.declaration ?? [],
    USAGE.check,
    cap,
  );
  if (!loaded.ok) return loaded.exitCode;
  const { schema } = loaded.compiled;
  printLine(
    `${displayPath(target)}: valid (schemaId ${schema.schemaId}, schemaVersion ${String(schema.schemaVersion)})`,
  );
  return EXIT_OK;
}
