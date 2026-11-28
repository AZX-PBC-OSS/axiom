/**
 * The reference renderer now lives in `@azx-pbc/axiom-web`.
 *
 * This private example package keeps the committed fixtures the Web demo and its tests read.
 * The renderer is re-exported rather than copied so the two consumers and the published package
 * can never drift; a host imports `@azx-pbc/axiom-web` directly and never this package.
 */
export * from '@azx-pbc/axiom-web';
