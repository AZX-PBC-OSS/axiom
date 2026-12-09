import process from 'node:process';
import { startPreviewServer, PreviewCompileError } from './server';
import { terminalText } from './terminal';

/**
 * `pnpm preview <document.json|document.yaml>` — the command behind the shortest path from a draft
 * to a form. The format is the file extension; the artifact the preview serves is JSON either way.
 *
 * A document the compiler refuses is reported, with every diagnostic, before anything is served:
 * showing a broken form would teach an author the wrong lesson about what they wrote.
 */

async function main(argv: readonly string[]): Promise<number> {
  const target = argv[0];
  if (target === undefined) {
    process.stderr.write('usage: pnpm preview <document.json|document.yaml>\n');
    return 2;
  }
  try {
    const preview = await startPreviewServer({ documentPath: target });
    const stop = (): void => {
      void preview.close().then(() => process.exit(0));
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return 0;
  } catch (error) {
    if (error instanceof PreviewCompileError) {
      process.stderr.write(`preview: ${error.message}\n`);
      return 1;
    }
    const message = error instanceof Error ? error.message : 'the preview could not start';
    process.stderr.write(`preview: ${terminalText(message)}\n`);
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
