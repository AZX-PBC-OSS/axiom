# Security policy

## Reporting a vulnerability

Report privately through GitHub's [security advisory
form](https://github.com/AZX-PBC-OSS/axiom/security/advisories/new) for this repository. Do not
open a public issue for a suspected vulnerability.

A useful report states the package and version, the smallest input that reaches the behaviour,
what the report claims happens, what actually happens, and whether the value came from a client
or from the host. If the issue is a withheld-value leak, say which access state
(`masked`, `hidden`, `write_only`, `read_only`) and which surface (report, diagnostics,
presentation, binding, submission projection) showed the value.

## What is in scope

The eight published packages (`@azx-pbc/axiom-runtime`, `-compiler`, `-react`, `-web`,
`-native`, `-builder`, `-form-builder`, and the batteries-included `@azx-pbc/axiom`) and
the behaviour the specification claims for them, in particular:

- a value an access answer withholds reaching any surface;
- a client-authored body widening access, context or a gate verdict;
- a canonicalisation or hash that two different values can share;
- a stored artifact, environment or evidence record accepted as something it is not;
- a refusal that echoes a value the refusal exists to protect.

## What is out of scope

Axiom is a library, not a service. The following are the host's responsibility and are documented
as such in `docs/integration/adoption-limits.md`:

- the authorization decision and the data sent to a device (`[ACCESS-7.1.2]`: the host cannot
  un-send a value it delivered);
- payload-size limits at the HTTP layer;
- signature _authenticity_ — `verifySignature` proves integrity of the covered values against the
  digest the blob carries; issuer, role, revocation and trust are the host's, with its own keys;
- retention, archiving and the published artifact and table versions a host keeps;
- dependency advisories in dev-only or example-only toolchains, which are recorded in the
  repository's dependency audit.

## How advisories reach us

Dependabot does not create alerts or security-update pull requests for this repository's
`pnpm-lock.yaml`: pnpm writes it as two YAML documents when the root pins `packageManager`, and that
shape is outside GitHub's advisory pipeline. Version-update pull requests still arrive. A pull
request that introduces a dependency with a moderate-or-worse advisory, or with a licence outside
`trivy.yaml`'s `notice` list, fails `dependency review` before it can merge. Advisories published
after the merge are caught by the scheduled `dependency audit` workflow — `pnpm audit`, Trivy's HIGH
and CRITICAL scan, and the licence policy — which opens an issue when it fails. A dependency
advisory you believe is unaddressed is a security report like any other; see above.

### Advisories this repository accepts

`pnpm audit --audit-level=moderate` is the lane, so the floor is a decision rather than a filter.
An advisory that is accepted is named in `auditConfig.ignoreGhsas` in `pnpm-workspace.yaml`, which
is what makes the lane pass, and listed here with the reason. At 0.0.1 the list holds five, all in
a toolchain that a host never installs:

| Advisory              | Package     | Reaches                                                                                             | Why it is not shipped                                                                                                   | Reviewed   | Review by  |
| --------------------- | ----------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------- | ---------- |
| `GHSA-q8mj-m7cp-5q26` | `qs`        | `@stryker-mutator/core` -> `typed-rest-client`                                                      | Mutation testing is a dev dependency; no published manifest names Stryker or `qs`                                       | 2026-11-27 | 2027-02-28 |
| `GHSA-x5fp-wj9c-mxmx` | `qs`        | the same chain                                                                                      | the same                                                                                                                | 2026-11-27 | 2027-02-28 |
| `GHSA-4mjr-xmp4-gh2g` | `qs`        | the same chain                                                                                      | the same                                                                                                                | 2026-11-27 | 2027-02-28 |
| `GHSA-6pq8-jhm2-2vcw` | `qs`        | `@cyclonedx/cdxgen` -> `body-parser` (SBOM generation)                                              | dev dependency, run in CI only                                                                                          | 2026-11-27 | 2027-02-28 |
| `GHSA-g3hv-75wg-m249` | `minimatch` | `expo` (`@expo/fingerprint`), `@cyclonedx/cdxgen`, `@stryker-mutator/core`, `@storybook/react-vite` | dev-only or example-only toolchains (`expo` is an optional peer of `@azx-pbc/axiom-native`, never a shipped dependency) | 2026-11-27 | 2027-02-28 |

`pnpm audit --prod` still reports the `minimatch` entry, because it reads `dependencies` of every
workspace member and the private Expo example declares Expo as one. `pnpm why minimatch` shows
four top-level parents in the workspace graph: `expo` (declared in `examples/mobile-rn-expo` and
satisfied as an optional `peerDependencies` entry on `@azx-pbc/axiom-native`),
`@cyclonedx/cdxgen` and `@stryker-mutator/core` (root `devDependencies`), and
`@storybook/react-vite` (`examples/storybook` `devDependencies`). No published package declares
`expo` or `minimatch` in `dependencies`. Every waiver carries a review date aligned with
`.github/trivyignore.yaml`. A patched release removes an entry rather than hiding it: delete the
id here and from the ignore list when the parent moves, and the lane goes green on the fix instead
of the waiver.

## Disclosure

Fix, test and release through the repository's tag-gated release lane. The advisory is published
after the fixed version is on the registry, and it names the affected versions and the behaviour
that changed.
