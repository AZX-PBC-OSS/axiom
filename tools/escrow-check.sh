#!/usr/bin/env bash
#
# The clean-runner escrow proof: the committed tree builds and reproduces from the commit
# alone, with no working-tree state and no local artifacts.
#
# What it proves, in order:
#
#   1. Listing integrity — the archive's members are exactly the tracked files, and the
#      archive carries no build artifact (`node_modules/`, `dist/`, build-info files,
#      `coverage`): a commit that ships a generated file fails here.
#   2. Reproducibility — the archive is extracted twice, both extractions install, build
#      and pack, and the normalised content digests (`tools/content-digest.ts`) of the
#      built `dist` trees and the packed tarballs are equal. This is a claim about
#      normalised content, not byte-identical archives: tar and install metadata are
#      deliberately outside the digest.
#   3. Gates — every gate of quality-bar §10 items 1 and 2 runs in the first extraction. The list
#      is `spec/release/gates.json`'s `escrow: true` gates, read here rather than restated, and
#      the script prints what it read so the lane and the spec cannot drift.
#
# Usage: bash tools/escrow-check.sh [--list] [<commit-ish>]   (default: HEAD)
#        --list prints the gates the spec requires of this proof and exits without running them.
set -euo pipefail

REF="${1:-HEAD}"
# Resolve the tree root from this script's own path rather than `git rev-parse` so `--list` works
# inside a gitless `git archive` extraction too; the archive check below still runs `git` against
# the repository root when invoked without `--list`.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cd "$ROOT"

# `spec/release/gates.json` is the one authority for what a release gate is, and `escrow: true`
# marks the gates this proof runs in its extraction. The list is read rather than restated: a gate
# added to the spec is a gate this script runs, with no second copy to drift. `python3` reads it,
# not `tsx`, because the outer checkout this script starts in is deliberately not installed.
GATES=()
while IFS= read -r gate; do GATES+=("$gate"); done < <(
  python3 -c 'import json; [print(g["command"]) for g in json.load(open("spec/release/gates.json", encoding="utf-8"))["gates"] if g["escrow"]]'
)
if [[ ${#GATES[@]} -eq 0 ]]; then
  echo "escrow: FAIL — spec/release/gates.json named no escrow gate (the file is unreadable, python3 is not on PATH, or every gate is marked escrow: false — the three look the same here)" >&2
  exit 1
fi

# `--list` answers what the proof would run without running it, one command per line, so a lane or
# a test can compare the spec with what this script actually executes rather than with its text.
if [[ "$REF" == "--list" ]]; then
  printf '%s\n' "${GATES[@]}"
  exit 0
fi

echo "escrow: gates this run will execute (${#GATES[@]} from spec/release/gates.json):"
for gate in "${GATES[@]}"; do echo "  $gate"; done

# 1. Listing integrity: the archive is the commit, and the commit carries no build output.
git ls-tree -r --name-only "$REF" | LC_ALL=C sort > "$WORK/tracked.txt"
git archive "$REF" | tar -tf - | grep -v '/$' | LC_ALL=C sort > "$WORK/archive.txt"
if ! diff -u "$WORK/tracked.txt" "$WORK/archive.txt"; then
  echo "escrow: FAIL — the archive listing differs from the tracked file list" >&2
  exit 1
fi
if grep -Eq '(^|/)(node_modules|dist|coverage)/|\.tsbuildinfo$' "$WORK/archive.txt"; then
  echo "escrow: FAIL — the commit carries a build artifact (see the listing above)" >&2
  exit 1
fi
echo "escrow: listing integrity ok ($(wc -l < "$WORK/tracked.txt" | tr -d ' ') tracked files)"

# 2. Reproducibility: one archive, two extractions, equal normalised content digests.
EXTRACT_A="$WORK/a"
EXTRACT_B="$WORK/b"
mkdir -p "$EXTRACT_A" "$EXTRACT_B"
git archive "$REF" | tar -x -C "$EXTRACT_A"
git archive "$REF" | tar -x -C "$EXTRACT_B"

# Installs and builds one extraction, then digests its built `dist` trees and the content
# of its packed tarballs. Everything the comparison reads is under `$out`.
build_and_digest() {
  local extract="$1" out="$2"
  (cd "$extract" && pnpm install --frozen-lockfile)
  (cd "$extract" && pnpm packages:styles)
  (cd "$extract" && pnpm typecheck)

  mkdir -p "$out"
  local package tarball content
  for package in runtime compiler react builder web native form-builder axiom; do
    (cd "$extract/packages/$package" && pnpm pack --pack-destination "$out" > /dev/null)
    if [ "$package" = "axiom" ]; then
      tarball="$(ls "$out"/azx-pbc-axiom-[0-9]*.tgz 2>/dev/null || true)"
    else
      tarball="$(ls "$out"/azx-pbc-axiom-"$package"-[0-9]*.tgz 2>/dev/null || true)"
    fi
    if [ -z "$tarball" ]; then
      fail "pnpm pack wrote no tarball for packages/$package"
    fi
    content="$out/$package-content"
    mkdir -p "$content"
    tar -xzf "$tarball" -C "$content"
    digest_into "$extract" "$content" "$out/$package-content.digest"
    digest_into "$extract" "$extract/packages/$package/dist" \
      "$out/$package-dist.digest"
  done
}

# One digest, captured and validated. Two empty captures compare equal, so a tool that
# printed nothing — or a path that does not exist — must fail here, not pass the comparison.
digest_into() {
  local extract="$1" target="$2" destination="$3" value
  value="$(pnpm --dir "$extract" exec tsx tools/content-digest.ts "$target")" ||
    fail "tools/content-digest.ts exited non-zero for $target"
  [[ "$value" =~ ^[0-9a-f]{64}$ ]] ||
    fail "tools/content-digest.ts printed no digest for $target"
  printf '%s\n' "$value" > "$destination"
}

fail() {
  echo "escrow: FAIL — $1" >&2
  exit 1
}

A_OUT="$WORK/tarballs-a"
B_OUT="$WORK/tarballs-b"
build_and_digest "$EXTRACT_A" "$A_OUT"
build_and_digest "$EXTRACT_B" "$B_OUT"

for package in runtime compiler react builder web native form-builder axiom; do
  cmp -s "$A_OUT/$package-dist.digest" "$B_OUT/$package-dist.digest" ||
    fail "the built dist of packages/$package differs between the two extractions"
  cmp -s "$A_OUT/$package-content.digest" "$B_OUT/$package-content.digest" ||
    fail "the packed tarball content of packages/$package differs between the two extractions"
done
echo "escrow: reproducibility ok — dist and packed tarballs digest equal across two extractions"

# 2b. Surface integrity: each tarball carries every member its own packed manifest names, and
# nothing a build left behind. Two extractions digesting equal proves they agree, never that
# either is complete: a package that dropped a declaration or lost its bin is perfectly
# reproducible and broken. The members are read from the manifest *inside* the archive, so the
# check cannot drift from the `exports` map the way a list restated here would.
promised_members() {
  tar -xzOf "$1" package/package.json | node -e '
    let text = "";
    process.stdin.on("data", (chunk) => { text += chunk; });
    process.stdin.on("end", () => {
      const manifest = JSON.parse(text);
      // npm always adds these three to an archive; a tarball without them is not installable.
      const members = new Set(["package.json", "LICENSE", "README.md"]);
      const add = (target) => {
        if (typeof target === "string") members.add(target.replace(/^\.\//, ""));
      };
      for (const value of Object.values(manifest.exports ?? {})) {
        if (value !== null && typeof value === "object") {
          for (const target of Object.values(value)) add(target);
        } else add(value);
      }
      for (const target of Object.values(manifest.bin ?? {})) add(target);
      for (const member of [...members].sort()) console.log(`package/${member}`);
    });
  '
}

assert_tarball_surface() {
  local out="$1" name tarball members member residual
  for name in runtime compiler react builder web native form-builder axiom; do
    if [ "$name" = "axiom" ]; then
      tarball="$(ls "$out"/azx-pbc-axiom-[0-9]*.tgz)"
    else
      tarball="$(ls "$out"/azx-pbc-axiom-"$name"-[0-9]*.tgz)"
    fi
    members="$(tar -tzf "$tarball")"
    residual="$(grep -E '^package/(src|coverage|node_modules)/|\.tsbuildinfo$|\.test\.js$' <<<"$members" | head -n 1 || true)"
    if [[ -n "$residual" ]]; then
      fail "the packages/$name tarball carries build residue: $residual"
    fi
    while IFS= read -r member; do
      [[ -z "$member" ]] && continue
      grep -qxF "$member" <<<"$members" ||
        fail "the packages/$name tarball does not carry $member, which its manifest promises"
    done < <(promised_members "$tarball")
    # `workspace:` and `catalog:` are pnpm's protocols and the registry has no meaning for either:
    # an archive that ships one installs nothing at the host.
    if tar -xzOf "$tarball" package/package.json | grep -Eq '"(workspace|catalog):'; then
      fail "the packages/$name tarball leaks a pnpm protocol into a dependency range"
    fi
    echo "escrow: $name tarball surface ok ($(wc -l <<<"$members" | tr -d ' ') members, every promise present)"
  done
}

assert_tarball_surface "$A_OUT"

# The packed gate launches Chromium. Install it only after the extraction has its dependencies;
# the outer checkout deliberately has no install, so its examples/web script has no runner yet.
(cd "$EXTRACT_A" && pnpm --dir examples/web run e2e:install)

# 3. The gates, in the first extraction, printed as they run.
for gate in "${GATES[@]}"; do
  echo "escrow: run $gate"
  # Parse the gate as shell text so an environment-assignment prefix remains an assignment.
  (cd "$EXTRACT_A" && bash -c "$gate")
done
echo "escrow: PASS — $REF reproduced and every gate green"
