/** `axiom-cli compile`: emit the artifact a target evaluates. */
import { parseArgs } from 'node:util';
import {
  COMMAND_PARSE,
  DATASET_OPTIONS,
  HELP_OPTION,
  MAX_DIAGNOSTICS_OPTION,
  handleUniversalOptions,
  parsedOrUsage,
  readDiagnosticCap,
  readTarget,
  singlePositional,
} from './args.js';
import { emitJson } from './render.js';
import { loadSchema } from './schema.js';
import { USAGE, EXIT_USAGE } from './usage.js';

const COMPILE_OPTIONS = {
  ...DATASET_OPTIONS,
  ...MAX_DIAGNOSTICS_OPTION,
  target: { type: 'string' },
  'producer-version': { type: 'string' },
  out: { type: 'string' },
  ...HELP_OPTION,
} as const;

export async function runCompile(args: readonly string[]): Promise<number> {
  const parsed = parsedOrUsage(
    () => parseArgs({ args, options: COMPILE_OPTIONS, ...COMMAND_PARSE }),
    USAGE.compile,
    COMPILE_OPTIONS,
  );
  if (parsed === undefined) return EXIT_USAGE;
  const handled = handleUniversalOptions(parsed, COMPILE_OPTIONS, USAGE.compile);
  if (handled !== undefined) return handled;
  const target = singlePositional(parsed.positionals, USAGE.compile);
  if (target === undefined) return EXIT_USAGE;
  const compileTarget = readTarget(parsed.values.target, USAGE.compile);
  if (compileTarget === undefined) return EXIT_USAGE;
  const cap = readDiagnosticCap(parsed.values['max-diagnostics'], USAGE.compile);
  if (cap === undefined) return EXIT_USAGE;
  // `none` is the explicit opt-out the fixture builder uses so committed artifact bytes do not
  // name the release that regenerated them; any other value is a release the compile validates.
  const producerVersion =
    parsed.values['producer-version'] === 'none' ? null : parsed.values['producer-version'];
  const loaded = await loadSchema(
    target,
    parsed.values.dataset ?? [],
    parsed.values.declaration ?? [],
    USAGE.compile,
    cap,
    compileTarget,
    producerVersion,
  );
  if (!loaded.ok) return loaded.exitCode;
  return emitJson(parsed.values.out, loaded.compiled.schema, [
    target,
    ...(parsed.values.dataset ?? []),
    ...(parsed.values.declaration ?? []),
  ]);
}
