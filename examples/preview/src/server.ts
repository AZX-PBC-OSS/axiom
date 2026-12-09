import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import {
  canonicalizeRestricted,
  evaluate,
  isRecord,
  parseRestrictedJson,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema } from '@azx-pbc/axiom-runtime';
import react from '@vitejs/plugin-react';
import { createServer as createViteServer } from 'vite';
import { compileDocumentFile, editableAccess, formatDiagnostic } from './compile';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { previewPage } from './page';
import type { SubmitAnswer } from './protocol';
import { jsonTerminalText, terminalText } from './terminal';

/**
 * The preview server: compile one draft, serve it through Vite, and decide one submit.
 *
 * It is a development aid and nothing else. There is no persistence, no authentication and no
 * network outside the loopback address it prints; the access answer grants the author every
 * field of their own draft, and a submit is evaluated in this process so the canonical report can
 * be printed where the author is already looking.
 */

/** A draft the compiler refused: the server does not start, and every reason is named. */
export class PreviewCompileError extends Error {
  readonly diagnostics: readonly SchemaDiagnostic[];

  constructor(documentPath: string, diagnostics: readonly SchemaDiagnostic[]) {
    super(
      [
        `${terminalText(documentPath)} does not compile, so there is no form to serve:`,
        ...diagnostics.map((diagnostic) => `  ${formatDiagnostic(diagnostic)}`),
      ].join('\n'),
    );
    this.name = 'PreviewCompileError';
    this.diagnostics = diagnostics;
  }
}

/** A running preview, and the one way to stop it. */
export interface PreviewServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

export interface PreviewServerOptions {
  readonly documentPath: string;
  /** The port to listen on; `0` asks the operating system for a free one. */
  readonly port?: number;
  readonly host?: string;
  /** Where a submit report is written. Defaults to standard output. */
  readonly write?: (text: string) => void;
  /** Where the start line is written. Defaults to standard error. */
  readonly log?: (text: string) => void;
}

/** The largest submit body this server reads, which is far above any form's projection. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * Evaluates one submitted record and states the canonical report.
 *
 * The values arrive from the page, so they cross the runtime's untrusted boundary before the
 * evaluator sees them: a body this artifact cannot read is a refusal the page shows, not an
 * exception out of the server. The tier is the fail-closed client default, so a server-tier rule
 * defers exactly as it would on a device that never claimed server authority.
 */
export function decideSubmit(
  artifact: CompiledSchema,
  body: string,
  access: readonly AccessEntry[],
): SubmitAnswer {
  try {
    const submitted = parseRestrictedJson(body);
    if (!isRecord(submitted)) throw new Error('the submit body is not an object');
    // The page's writes are the host's decision, so the report is evaluated under the same
    // access answer the author saw rather than under the runtime's fail-closed default.
    const input = toEvaluationInput({ values: submitted['values'], access });
    const report = evaluate(artifact, input, { tier: 'client' });
    return {
      kind: 'report',
      report: canonicalizeRestricted(report),
      verdict: report.status,
    };
  } catch (error) {
    return {
      kind: 'refused',
      detail: error instanceof Error ? error.message : 'the submitted record could not be read',
    };
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.byteLength;
    if (size > MAX_BODY_BYTES) throw new Error('the submit body is too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(value));
}

/**
 * Starts the preview, or refuses with the compile diagnostics.
 *
 * Vite runs in middleware mode behind one Node server, so the page, its module graph and the
 * submit endpoint share one origin and one port. That is the whole deployment: a loopback address
 * held for as long as the author keeps the command running.
 */
export async function startPreviewServer(options: PreviewServerOptions): Promise<PreviewServer> {
  const compiled = await compileDocumentFile(options.documentPath);
  if (!compiled.ok) throw new PreviewCompileError(options.documentPath, compiled.diagnostics);
  const write = options.write ?? ((text: string) => process.stdout.write(text));
  const log = options.log ?? ((text: string) => process.stderr.write(text));
  const style = await readFile(resolve(import.meta.dirname, 'style.css'), 'utf8');
  const access = editableAccess(compiled.artifact);
  const payload = {
    documentPath: options.documentPath,
    artifact: compiled.artifact,
    access,
  };
  const html = previewPage({
    title: compiled.artifact.schemaId,
    payload,
    style,
  });

  const vite = await createViteServer({
    configFile: false,
    // The page's own entry is `src/client.tsx` below this root; the shared renderer is resolved
    // through the workspace package, so the preview and the Web example paint one adapter.
    root: resolve(import.meta.dirname, '..'),
    appType: 'custom',
    logLevel: 'error',
    plugins: [react()],
    server: { middlewareMode: true, hmr: false },
  });

  const server = createHttpServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname === '/') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.statusCode = 405;
        response.end('method not allowed');
        return;
      }
      response.statusCode = 200;
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(request.method === 'HEAD' ? undefined : html);
      return;
    }
    if (url.pathname === '/submit') {
      if (request.method !== 'POST') {
        sendJson(response, 405, { kind: 'refused', detail: 'submit is a POST' });
        return;
      }
      void readBody(request)
        .then((body) => decideSubmit(compiled.artifact, body, access))
        .catch(
          (error: unknown): SubmitAnswer => ({
            kind: 'refused',
            detail: error instanceof Error ? error.message : 'the submit body could not be read',
          }),
        )
        .then((answer) => {
          if (answer.kind === 'report') write(`\n${jsonTerminalText(answer.report)}\n`);
          sendJson(response, answer.kind === 'report' ? 200 : 400, answer);
        });
      return;
    }
    vite.middlewares(request, response, () => {
      response.statusCode = 404;
      response.end('not found');
    });
  });

  const host = options.host ?? '127.0.0.1';
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, host, () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('the preview server did not bind a TCP port'));
        return;
      }
      resolve(address.port);
    });
  });
  const url = `http://${host}:${String(port)}/`;
  log(
    `Axiom preview (development aid): ${terminalText(options.documentPath)}\n` +
      `  serving ${url}\n` +
      `  read_write on every declared field; no persistence, no auth, loopback only.\n` +
      `  Ctrl-C stops it. Submit prints the canonical report here.\n`,
  );
  return {
    url,
    port,
    close: async (): Promise<void> => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        });
      });
      await vite.close();
    },
  };
}
