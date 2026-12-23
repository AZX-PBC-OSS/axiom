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
`trivy.yaml`'s `notice` list, fails `dependency review` before it can merge, unless the gate names
that package in `allow-dependencies-licenses`: the build-time packages listed there each carry an
expiring waiver in `.github/trivyignore.yaml`. Advisories published after the merge are caught by
the scheduled `dependency audit` workflow — `pnpm audit`, Trivy's HIGH and CRITICAL scan, and the
licence policy — which opens an issue when it fails. A dependency advisory you believe is
unaddressed is a security report like any other; see above.

### Advisories this repository accepts

`pnpm audit --audit-level=moderate` is the audit floor. An advisory this repository carries
knowingly is named in `auditConfig.ignoreGhsas` in `pnpm-workspace.yaml` and tracked below with a
review date. None is accepted today: the `qs` and `cross-spawn` advisories and the `tar` and
`minimatch` ones are resolved by `overrides` in `pnpm-workspace.yaml`. A patched release removes
an entry rather than hiding it: delete the id here and from the ignore list when the parent moves,
and the lane goes green on the fix instead of the waiver.

`pnpm audit --prod` reads the `dependencies` of every workspace member, and the private Expo
example declares Expo as one, so its toolchain is audited there too (today it reports one
`node-forge` advisory, `low`, below the audit floor). No published package declares `tar` or
`minimatch` in `dependencies`: `pnpm why minimatch` shows four parents (`@expo/fingerprint`,
`@npmcli/map-workspaces`, `@stryker-mutator/core`, and `glob`) and `pnpm why tar` shows one
(`@cyclonedx/cdxgen`). Two overrides cost a patch, both carried by `patchedDependencies` in
`pnpm-workspace.yaml`: `@cyclonedx/cdxgen` pins `tar@7.5.22` and calls its `x()` export as a
writable stream, which `tar@8` refuses, so the tar patch moves those three call sites to the
`file` / `input` form; and the override pins `domutils` to exact `4.1.2` to match its
`patchedDependencies` key, because that release is ESM-only and dropped `isTag` from its
surface, which css-select's default adapter and cheerio-select's `find` still call, so the
domutils patch re-exports it from `domhandler`. The installed direct parents of `domutils` are
`cheerio`, `cheerio-select`, `css-select`, and `htmlparser2` (all currently declare `domutils`
3.x ranges), reached dev-only through `@cyclonedx/cdxgen@12.9.3 -> cheerio@1.2.0` (`cheerio`
directly depends on `htmlparser2` and `cheerio-select`, and `cheerio-select` depends on
`css-select`). Each override and its patch are removed together when the parent moves: cdxgen
declaring `tar@8`, and every installed `cheerio`, `cheerio-select`, `css-select`, and
`htmlparser2` consumer line working against `domutils@4` unpatched. All four direct parents
must move before removal; the consumer-proof test resolves each edge, so a missed parent is
reported there.

## Disclosure

Fix, test and release through the repository's tag-gated release lane. The advisory is published
after the fixed version is on the registry, and it names the affected versions and the behaviour
that changed.
