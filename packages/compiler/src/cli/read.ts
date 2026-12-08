/**
 * Reading the documents a caller named, and the one stream a name cannot address.
 *
 * `-` is standard input, not a file called `-`: a Unix-shaped command line reads a document
 * from a pipe, and the alternative — resolving the character as a path — makes a script that
 * pipes a schema in fail with a confusing `ENOENT`. Standard input can be drained once, so a
 * command that needs two documents from it is refused by name rather than silently handed an
 * empty second document.
 */
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { JsonIngestError, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { narrowCsvDatasetDeclaration } from '../datasets/index.js';
import type { CsvDatasetDeclaration } from '../datasets/index.js';
import { causeText, printErrorLine } from './terminal.js';
import { EXIT_FAILED, EXIT_USAGE } from './usage.js';

/** The argument that names standard input or standard output rather than a file. */
export const STDIO_PATH = '-';

/** How a document is named in a diagnostic; a stream has no path to repeat. */
export function displayPath(target: string): string {
  return target === STDIO_PATH ? '<stdin>' : target;
}

/**
 * How one read is bounded, when its format declares a bound.
 *
 * Scenario CSV matrices and dataset files (both CSV and JSON) declare input-byte limits; callers
 * reading unbounded documents pass no options rather than inventing a number the contract does not
 * state.
 */
export interface TextReadOptions {
  readonly maxBytes?: number | undefined;
  readonly boundsCode?: 'CSV_BOUNDS' | 'DATASET_BOUNDS' | undefined;
}

export type TextRead =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly exitCode: number };

/** Whether this run has already drained standard input. */
let standardInputRead = false;

/** A byte limit as the report states it: the exact count, and its readable size when whole MiB. */
function byteLimit(limit: number): string {
  const mebibytes = limit / (1024 * 1024);
  return Number.isInteger(mebibytes) && mebibytes >= 1
    ? `${String(limit)}-byte (${String(mebibytes)} MiB)`
    : `${String(limit)}-byte`;
}

/** The refusal for a file whose size the stat already proved over the declared bound. */
function refuseFileTooLarge(
  target: string,
  size: number,
  limit: number,
  boundsCode: 'CSV_BOUNDS' | 'DATASET_BOUNDS' | undefined,
): TextRead {
  const prefix = boundsCode === undefined ? '' : `${boundsCode}: `;
  printErrorLine(
    `${displayPath(target)}: ${prefix}the file is ${String(size)} bytes, over the ${byteLimit(limit)} input limit`,
  );
  return { ok: false, exitCode: EXIT_USAGE };
}

/** The refusal for a stream that crossed the declared bound while it was being read. */
function refuseStreamTooLarge(
  target: string,
  limit: number,
  boundsCode: 'CSV_BOUNDS' | 'DATASET_BOUNDS' | undefined,
): TextRead {
  const prefix = boundsCode === undefined ? '' : `${boundsCode}: `;
  printErrorLine(
    `${displayPath(target)}: ${prefix}the input exceeds the ${byteLimit(limit)} input limit at byte ${String(limit + 1)}`,
  );
  return { ok: false, exitCode: EXIT_USAGE };
}

/**
 * Reads a stream as one UTF-8 document, with the declared byte bound enforced as it arrives.
 *
 * The bound is checked before a chunk is decoded, so an over-size source is refused without
 * materialising its text. A stream has no trustworthy size to stat — standard input and a
 * device both report zero — so the crossing is the only place its bound can be enforced.
 */
async function readStream(
  stream: AsyncIterable<string | Uint8Array>,
  target: string,
  maxBytes: number | undefined,
  boundsCode: 'CSV_BOUNDS' | 'DATASET_BOUNDS' | undefined,
): Promise<TextRead> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  // The encoder only measures a string chunk; a byte chunk is consumed as it arrived. Both are
  // what the decoder below will see, so the bound counts the same bytes the text does.
  const encoder = new TextEncoder();
  let text = '';
  let bytes = 0;
  try {
    for await (const chunk of stream) {
      const size = typeof chunk === 'string' ? encoder.encode(chunk).byteLength : chunk.byteLength;
      if (maxBytes !== undefined && bytes + size > maxBytes) {
        return refuseStreamTooLarge(target, maxBytes, boundsCode);
      }
      bytes += size;
      text += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
  } catch (cause) {
    if (cause instanceof TypeError) {
      printErrorLine(
        `${displayPath(target)}: JSON_INGEST_ERROR: the bytes are not valid UTF-8; save the file as UTF-8 and run again`,
      );
      return { ok: false, exitCode: EXIT_USAGE };
    }
    printErrorLine(`axiom-cli: cannot read ${displayPath(target)}: ${causeText(cause)}`);
    return { ok: false, exitCode: EXIT_USAGE };
  }
  return { ok: true, text: text.startsWith('\uFEFF') ? text.slice(1) : text };
}

/**
 * Reads standard input as one UTF-8 document, or reports why it cannot.
 *
 * `TextDecoder` runs with `fatal: true` for the same reason a file read does: a malformed
 * sequence is a refusal, not a replacement character that lets a corrupted document pass as
 * valid. A second `-` is a usage error rather than an empty read, because the first document
 * consumed the stream.
 */
async function readStandardInput(
  maxBytes: number | undefined,
  boundsCode: 'CSV_BOUNDS' | 'DATASET_BOUNDS' | undefined,
): Promise<TextRead> {
  if (standardInputRead) {
    printErrorLine(
      'axiom-cli: `-` is standard input, and this run already read it; name a file for the second document',
    );
    return { ok: false, exitCode: EXIT_USAGE };
  }
  standardInputRead = true;
  return readStream(process.stdin, STDIO_PATH, maxBytes, boundsCode);
}

/**
 * Reads one file as UTF-8 text, or reports why it cannot. `-` reads standard input.
 *
 * The bytes on disk are decoded, not a repaired reading of them: `readFile` with an encoding
 * replaces every malformed sequence with U+FFFD, which lets a corrupted file pass as a valid
 * document. A fatal decoder refuses instead, so a verdict always binds the bytes that were
 * actually there. RFC 8259 section 8.1 permits ignoring one leading byte-order mark, so exactly
 * one is stripped, and only at the start.
 *
 * A caller whose format declares a byte bound passes `maxBytes`. A regular file is stat'd first,
 * so one already over the bound is refused without opening it; the read is still streamed, so a
 * file that grows after the stat is refused at the crossing rather than decoded whole. A path
 * with no trustworthy size (a FIFO, a device, `/dev/stdin` under a directory name) is capped
 * as it is read. Unbounded formats pass no options.
 */
export async function readText(target: string, options: TextReadOptions = {}): Promise<TextRead> {
  const { maxBytes, boundsCode } = options;
  if (target === STDIO_PATH) return readStandardInput(maxBytes, boundsCode);
  if (maxBytes !== undefined) {
    try {
      const info = await stat(target);
      if (info.isFile() && info.size > maxBytes) {
        return refuseFileTooLarge(target, info.size, maxBytes, boundsCode);
      }
    } catch (cause) {
      printErrorLine(`axiom-cli: cannot read ${target}: ${causeText(cause)}`);
      return { ok: false, exitCode: EXIT_USAGE };
    }
    return readStream(createReadStream(target), target, maxBytes, boundsCode);
  }
  let bytes: Uint8Array;
  try {
    bytes = await readFile(target);
  } catch (cause) {
    printErrorLine(`axiom-cli: cannot read ${target}: ${causeText(cause)}`);
    return { ok: false, exitCode: EXIT_USAGE };
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    printErrorLine(
      `${target}: JSON_INGEST_ERROR: the bytes are not valid UTF-8; save the file as UTF-8 and run again`,
    );
    return { ok: false, exitCode: EXIT_USAGE };
  }
  return { ok: true, text: text.startsWith('\uFEFF') ? text.slice(1) : text };
}

export type DeclarationRead =
  | { readonly ok: true; readonly value: CsvDatasetDeclaration }
  | { readonly ok: false; readonly exitCode: number };

/** The text of an ingest refusal, naming the member at fault. */
function ingestDetail(error: JsonIngestError): string {
  return `${error.path === '' ? '$' : error.path}: JSON_INGEST_ERROR: ${error.message}`;
}

/**
 * Reads one CSV declaration.
 *
 * The text is parsed as restricted JSON, then narrowed to the members the CSV front-end
 * dereferences. A declaration is a JSON document, which declares no byte bound, so it is read
 * whole. That narrowing is the whole boundary this reader owns: the CSV front-end validates
 * the assembled table against the closed dataset metaschema with no rows before it reads a
 * single cell, so a semantic defect is refused there with its own path rather than guessed at
 * here.
 */
export async function readDeclaration(target: string): Promise<DeclarationRead> {
  const read = await readText(target);
  if (!read.ok) return { ok: false, exitCode: read.exitCode };
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(read.text);
  } catch (cause) {
    if (!(cause instanceof JsonIngestError)) throw cause;
    printErrorLine(`${displayPath(target)}: ${ingestDetail(cause)}`);
    return { ok: false, exitCode: EXIT_FAILED };
  }
  const narrowed = narrowCsvDatasetDeclaration(parsed);
  if (!narrowed.ok) {
    printErrorLine(`${displayPath(target)}: ${narrowed.path}: DATASET_INVALID: ${narrowed.detail}`);
    return { ok: false, exitCode: EXIT_FAILED };
  }
  return { ok: true, value: narrowed.declaration };
}
