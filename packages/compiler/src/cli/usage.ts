/**
 * The command line's published surface: the usage line each command refuses an invocation
 * with, the help screen, and the exit code every verdict maps onto.
 *
 * A refusal is only useful if it says what would have worked, so each usage line names every
 * option together with the values it accepts.
 */
import { printStaticText } from './terminal.js';

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;

export const USAGE = {
  summary: 'usage: axiom-cli <check|compile|compile-dataset|test|diff|explain-deps> [options]',
  check:
    'usage: axiom-cli check <schema.json|schema.yaml> [--dataset <file>]... [--declaration <file>]... [--max-diagnostics=N|all]',
  compile:
    'usage: axiom-cli compile <schema.json|schema.yaml> [--target server|client] [--producer-version <release>|none] [--dataset <file>]... [--declaration <file>]... [--max-diagnostics=N|all] [--out <file>]',
  compileDataset:
    'usage: axiom-cli compile-dataset <file>... [--declaration <file>]... [--out <file>]',
  test: 'usage: axiom-cli test <schema.json|schema.yaml> [--suite <file>]... [--dataset <file>]... [--declaration <file>]... [--coverage=require|report] [--out <file>] [--max-diagnostics=N|all]',
  diff: 'usage: axiom-cli diff <before.json|.yaml> <after.json|.yaml> [--dataset <file>]... [--declaration <file>]... [--max-diagnostics=N|all]',
  explainDeps:
    'usage: axiom-cli explain-deps <schema.json|schema.yaml> [--field <fieldId>] [--dataset <file>]... [--declaration <file>]... [--max-diagnostics=N|all]',
} as const;

const HELP: string = `${USAGE.summary}
       ${USAGE.check.slice('usage: '.length)}
       ${USAGE.compile.slice('usage: '.length)}
       ${USAGE.compileDataset.slice('usage: '.length)}
       ${USAGE.test.slice('usage: '.length)}
       ${USAGE.diff.slice('usage: '.length)}
       ${USAGE.explainDeps.slice('usage: '.length)}

check           Validate one schema document against the closed metaschema and the
                language, and report every diagnostic.
compile         Compile one authored schema into the artifact a target evaluates.
                --target client replaces every \`evaluateOn: 'server'\` rule with a
                DEFERRED stub, so a device never carries server logic.
                The artifact is stamped with the release this compiler was built
                as (producerVersion); \`--producer-version none\` omits the member
                for bytes that must stay independent of the release that wrote them.
compile-dataset Compile CSV and JSON tables into one installable catalog. A duplicate or
                overlapping version of one table is refused.
test            Run the evidence a schema publishes: the vectors embedded in it and any
                scenario suite named by --suite, against the compiled artifact and the tables
                --dataset supplies. Publish readiness needs a case on each branch a rule
                can take. A literal-boolean validate, visible, required or enabled rule leaves one
                branch; every other rule needs firing and non-firing cases. A rule may be covered
                by a suite instead of a vector.
                A vector may declare the environment it runs under: capabilities (the flags
                has_cap reports), recordDate (the local record date a data-bound set resolves
                in_set against) and tier (default server).
                --coverage=require (the default) exits 1 on any gap; --coverage=report prints the
                gaps and exits 0 unless an executed assertion or table binding failed.
                --out writes the verification as canonical JSON (\`-\` writes it to stdout and
                moves the human lines to stderr).
                A --suite file is a JSON suite document unless the path ends in \`.csv\`: a CSV is a
                flat scenario matrix, one row to a scenario, with the columns and the cell
                spelling documented in docs/authoring/publishing.md. A cell is never coerced: an
                empty value cell is absent, \`null\` is the wire null, a text value is a JSON
                string literal, and numbers, dates and instants are their canonical spelling.
                Use a JSON suite for a nested record, an array, money, an attachment, a
                redaction, a capability or a row key.
diff            Compare two versions of one schema (behaviour and declarations) or of
                one dataset table, and print the deterministic summary.
explain-deps    Print the derived dependency graph: what each rule reads, which rules a
                gate folds, and the order computed fields must be recalculated in.

Every command accepts --help (or -h) in place of running, and every option takes one
value: naming a scalar option twice is a usage error. A document argument of \`-\` reads
standard input, once per run, and \`--out -\` writes the artifact to standard output.
Everything after \`--\` is read as a positional, so a document whose name begins with \`-\`
can still be named.

A schema document named with a \`.yaml\` or \`.yml\` extension is read by the YAML front
door; every other name is read as JSON. The format is the extension and nothing else — there
is no content sniffing, and standard input has no extension, so it keeps the JSON meaning.
The artifact is JSON either way: \`compile --out\` writes the same bytes from either spelling.

Dataset sources named by --dataset (and by position in compile-dataset) are JSON
documents unless the path ends in \`.csv\`; a CSV carries no metadata, so each CSV file
pairs with one --declaration JSON file, in the order both are given. A diff of two dataset
documents takes neither: they supply the tables a schema names.

Every command that reports schema diagnostics accepts --max-diagnostics=N|all (default
200). The cap bounds what is printed, never what is checked: the compile itself stays
exhaustive, and a capped report ends with a line counting the diagnostics withheld.

Exit codes:
  0  the command succeeded (for \`diff\`, the comparison completed, changed or not)
  1  the document is invalid, the compile failed, a case failed, or the schema is not
     ready to publish
  2  usage error, an unreadable file, bytes that are not valid UTF-8, an input read over
     its declared byte limit (CSV_BOUNDS, DATASET_BOUNDS, or INPUT_BOUNDS), or a file that
     cannot be written`;

/** Prints the help screen and reports success, which is what naming --help means. */
export function showHelp(): number {
  printStaticText(`${HELP}\n`);
  return EXIT_OK;
}
