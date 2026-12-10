/**
 * The batteries-included composition, level 4 of the adoption ladder.
 *
 * This package owns no behaviour. It re-exports the headless render tree and the runtime value
 * contract so a host can write one import. A host that later strips down to
 * `@azx-pbc/axiom-react` keeps the same artifact and the same `CompiledSchema` values, because
 * both levels read exactly these two modules.
 *
 * Nothing here reaches the compiler: it is a build step, and a browser bundle that reached it
 * would ship the Expr parser, the metaschema and the YAML front door to every device.
 * `pnpm arch:ladder` (`tools/check-ladder-bundles.ts`) proves the absence against an emitted
 * bundle's module graph, and the reference renderer is absent for the same reason.
 */
export * from '@azx-pbc/axiom-react';
export * from '@azx-pbc/axiom-runtime';
