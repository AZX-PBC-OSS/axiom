/**
 * The one HTML page a preview serves: a development-aid banner, a data block holding the compiled
 * draft, and the client module that paints it.
 *
 * The data block is JSON rather than an inline assignment, so the page parses one value at its
 * own boundary and no generated text becomes executable script. `<` is escaped because a document
 * may legally contain the sequence that would close the element early.
 */
export function previewPage(options: {
  readonly title: string;
  readonly payload: unknown;
  readonly style: string;
}): string {
  const data = JSON.stringify(options.payload)
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(options.title)} · Axiom preview</title>
    <style>${options.style}</style>
  </head>
  <body>
    <div id="root"></div>
    <script type="application/json" id="preview-data">${data}</script>
    <script type="module" src="/src/client.tsx"></script>
  </body>
</html>
`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
