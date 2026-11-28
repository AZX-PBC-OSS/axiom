/// <reference types="vite/client" />

/**
 * The bundler's asset modules, which a browser application imports but TypeScript does not know.
 *
 * `types: []` in this project turns off automatic `@types` inclusion, so the reference above is
 * the only thing that teaches the program what `import './studio.css'` means. It is the bundler's
 * own declaration, not a hand-written shim: what Vite resolves is what this file describes.
 */
