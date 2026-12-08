/**
 * The dataset side of the command line: compiling the tables a schema names, and the
 * `compile-dataset` command that installs a catalog on its own.
 */
import { parseArgs } from 'node:util';
import { compileDataset, compileDatasetInstallation } from '../datasets/index.js';
import type { CompiledDataset, DatasetSource } from '../datasets/index.js';
import { MAX_DATASET_INPUT_BYTES } from '../datasets/limits.js';
import {
  COMMAND_PARSE,
  HELP_OPTION,
  handleUniversalOptions,
  parsedOrUsage,
  refuseUsage,
} from './args.js';
import { agrees, counted } from './count.js';
import { displayPath, readDeclaration, readText } from './read.js';
import { emitJson, reportDatasetDiagnostics } from './render.js';
import { USAGE, EXIT_FAILED, EXIT_USAGE } from './usage.js';

/** A CSV holds rows and no metadata, so the file that declares its table travels with it. */
const CSV_EXTENSION = '.csv';

/** Whether the source is a CSV, whose declaration is supplied beside it. */
function isCsvPath(file: string): boolean {
  return file.toLowerCase().endsWith(CSV_EXTENSION);
}

export type DatasetLoad =
  | { readonly ok: true; readonly datasets: readonly CompiledDataset[] }
  | { readonly ok: false; readonly exitCode: number };

/**
 * Reads and compiles every dataset the caller named, as one installation.
 *
 * Each source is compiled on its own first, so a refusal names the file an author must
 * open; the catalog is then checked as a whole, because a table's versions can only be
 * ambiguous together — two published windows that overlap, a repeated version number, or one
 * table id declared as two kinds. That second check is the same one the runtime store
 * applies when it is constructed, so an operator learns it here rather than on a device.
 */
export async function loadDatasets(
  files: readonly string[],
  declarationFiles: readonly string[],
  usage: string,
): Promise<DatasetLoad> {
  const csvCount = files.filter(isCsvPath).length;
  if (declarationFiles.length !== csvCount) {
    return {
      ok: false,
      exitCode: refuseUsage(
        usage,
        `${String(csvCount)} of ${counted(files.length, 'source')} ${agrees(files.length, 'is', 'are')} CSV, so ${counted(csvCount, '--declaration value')} ${agrees(csvCount, 'is', 'are')} required, but ${String(declarationFiles.length)} ${agrees(declarationFiles.length, 'was', 'were')} given`,
      ),
    };
  }
  const pendingDeclarations = [...declarationFiles];
  const labelled: { readonly file: string; readonly source: DatasetSource }[] = [];
  for (const file of files) {
    const csv = isCsvPath(file);
    // Both CSV and JSON dataset sources share the unified dataset input-byte bound, so oversized
    // files are refused at stat or stream crossing before buffering.
    const read = await readText(file, {
      maxBytes: MAX_DATASET_INPUT_BYTES,
      boundsCode: csv ? 'CSV_BOUNDS' : 'DATASET_BOUNDS',
    });
    if (!read.ok) return { ok: false, exitCode: read.exitCode };
    if (!csv) {
      labelled.push({ file, source: { format: 'json', text: read.text } });
      continue;
    }
    const declarationFile = pendingDeclarations.shift();
    if (declarationFile === undefined) {
      // Unreachable while the count check above holds; failing loudly beats guessing a pairing.
      return {
        ok: false,
        exitCode: refuseUsage(usage, `no --declaration for ${displayPath(file)}`),
      };
    }
    const declaration = await readDeclaration(declarationFile);
    if (!declaration.ok) return { ok: false, exitCode: declaration.exitCode };
    labelled.push({
      file,
      source: { format: 'csv', text: read.text, declaration: declaration.value },
    });
  }

  const datasets: CompiledDataset[] = [];
  let refused = false;
  for (const entry of labelled) {
    const compiled = compileDataset(entry.source);
    if (compiled.ok) datasets.push(compiled.dataset);
    else {
      refused = true;
      reportDatasetDiagnostics(displayPath(entry.file), compiled.diagnostics);
    }
  }
  if (refused) return { ok: false, exitCode: EXIT_FAILED };

  const installation = compileDatasetInstallation(labelled.map((entry) => entry.source));
  if (!installation.ok) {
    reportDatasetDiagnostics('axiom-cli: dataset catalog', installation.diagnostics);
    return { ok: false, exitCode: EXIT_FAILED };
  }
  return { ok: true, datasets: installation.datasets };
}

const COMPILE_DATASET_OPTIONS = {
  declaration: { type: 'string', multiple: true },
  out: { type: 'string' },
  ...HELP_OPTION,
} as const;

/**
 * Emits the catalog `compile-dataset` builds as `{ "tables": [ … ] }`.
 *
 * Each member of `tables` is one compiled table document exactly as the runtime's
 * `MemoryLookupStore` installs it — the same document `@azx-pbc/axiom-runtime/lookup` reads,
 * in the order the sources were given. The wrapper exists so a catalog is one JSON document
 * an operator can pipe, store or diff as a file; the runtime store takes the array itself.
 */
export async function runCompileDataset(args: readonly string[]): Promise<number> {
  const parsed = parsedOrUsage(
    () => parseArgs({ args, options: COMPILE_DATASET_OPTIONS, ...COMMAND_PARSE }),
    USAGE.compileDataset,
    COMPILE_DATASET_OPTIONS,
  );
  if (parsed === undefined) return EXIT_USAGE;
  const handled = handleUniversalOptions(parsed, COMPILE_DATASET_OPTIONS, USAGE.compileDataset);
  if (handled !== undefined) return handled;
  if (parsed.positionals.length === 0) {
    return refuseUsage(USAGE.compileDataset, 'at least one dataset file is required');
  }
  const loaded = await loadDatasets(
    parsed.positionals,
    parsed.values.declaration ?? [],
    USAGE.compileDataset,
  );
  if (!loaded.ok) return loaded.exitCode;
  return emitJson(
    parsed.values.out,
    {
      tables: loaded.datasets.map((dataset) => dataset.document),
    },
    [...parsed.positionals, ...(parsed.values.declaration ?? [])],
  );
}
