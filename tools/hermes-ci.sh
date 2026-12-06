#!/usr/bin/env bash
#
# Runs one bundle on the exact Hermes V1 release React Native 0.88.1 pins, and requires its
# stdout to be byte-identical to Node 26's.
#
# Every bundle this lane carries is a single file that imports only the runtime, built by its own
# tool: `tools/build-hermes-corpus.ts` for the golden corpus and `tools/build-client-e2e.ts` for
# the client replay over the four committed fixtures. The bundle is the argument (default: the
# corpus), so one engine lane proves both without a second copy of this script.
#
# The engine is built with `-DHERMES_ENABLE_INTL=ON`, because that is how the engine ships: RN
# 0.88.1 enables Intl in both of its Hermes builds (`ReactAndroid/hermes-engine/build.gradle.kts`
# and `sdks/hermes-engine/utils/build-apple-framework.sh`), so a lane built with Intl off would
# test a configuration no device runs. Intl being present is not the risk — the runtime must not
# *need* it — so what this lane proves is that the shipped engine, with a locale database it could
# reach for, still prints exactly Node's bytes; the Intl capability check additionally pins what that database is
# (Collator/DateTimeFormat/NumberFormat, and no `Intl.PluralRules`). The runtime reads none of it:
# plural categories come from `make-plural`'s data, which the capability check documents rather than assumes.
#
# The bundle is built separately, so this script owns one thing: the engine. It resolves the
# `hermes-compiler` version from the installed React Native manifest, builds that exact tag
# (cached by tag under `~/.hermes-build`), compiles the bundle to bytecode, runs it, and diffs
# the two outputs. Hermes is a source-built C++ engine, so this lane runs on the Ubuntu CI
# runner, not on a developer workstation.
#
# A host with no `Intl` at all is covered where it is cheap to cover: the Node leg of
# `test/hermes-corpus.test.ts` runs the same bundle with `globalThis.Intl = undefined` and
# requires the same bytes.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$root"

repository=https://github.com/facebook/hermes.git
cache_root=${HERMES_CACHE_DIR:-$HOME/.hermes-build}
bundle=${1:-dist/hermes-corpus.js}
# The bytecode and both outputs sit beside their bundle, so two lanes never overwrite each other.
stem=${bundle%.js}
bytecode=${stem}.hbc
node_output=${stem}.node.txt
hermes_output=${stem}.hermes.txt

# `-O` selects the optimized compilation this engine ships in. The flag set is proven against
# the built binary by the capability check below before the corpus runs, so a release that spells the
# mode differently fails in seconds with a named cause instead of as a confusing byte diff.
hermes_flags=(-O)

log() { printf '%s\n' "hermes-ci: $*" >&2; }

if [[ "$(uname -s)" != Linux ]]; then
  log "this lane builds Hermes from source with the Ubuntu toolchain; run it in CI or a Linux container, not on $(uname -s)"
  exit 1
fi

# The version is read from the React Native release the workspace installs, so the engine
# under test cannot drift away from the engine a device runs.
rn_manifest=examples/mobile-rn-expo/node_modules/react-native/package.json
if [[ ! -f "$rn_manifest" ]]; then
  log "$rn_manifest is missing; run pnpm install --frozen-lockfile first"
  exit 1
fi
version=$(node -p "require('./$rn_manifest').dependencies['hermes-compiler']")
if [[ -z "$version" || "$version" == undefined ]]; then
  log "$rn_manifest declares no hermes-compiler dependency"
  exit 1
fi
tag="hermes-v$version"
log "React Native declares hermes-compiler $version, so the engine under test is $tag"

if [[ ! -f "$bundle" ]]; then
  log "$bundle is missing; build the bundle before running this lane"
  exit 1
fi

checkout="$cache_root/$tag/src"
build="$cache_root/$tag/build"
hermes="$build/bin/hermes"

if [[ ! -x "$hermes" ]]; then
  # The tag is fetched by name and must exist: checking out a missing tag cannot fall
  # forward to a branch or a newer engine, which would test the wrong release.
  if ! git ls-remote --exit-code --tags "$repository" "refs/tags/$tag" >/dev/null; then
    log "$repository has no tag $tag"
    exit 1
  fi

  if [[ "${HERMES_SKIP_DEPS:-0}" != 1 ]] && command -v apt-get >/dev/null 2>&1; then
    log "installing the build dependencies"
    sudo apt-get update -qq
    sudo apt-get install -y --no-install-recommends \
      build-essential clang cmake ninja-build python3 tzdata libreadline-dev libicu-dev
  fi

  # The build is configured only when its prerequisites exist; a missing `cmake` or
  # `ninja` would otherwise surface as a cryptic CMake error pages into the build.
  missing=()
  for tool in cmake ninja clang python3; do
    command -v "$tool" >/dev/null 2>&1 || missing+=("$tool")
  done
  if (( ${#missing[@]} > 0 )); then
    log "missing build prerequisites (${missing[*]}); install them, or set HERMES_SKIP_DEPS=1 only after installing them another way"
    exit 1
  fi

  log "building $tag (cached afterwards in $cache_root)"
  mkdir -p "$cache_root"
  rm -rf "$checkout"
  # A previous failed configure leaves a CMake cache behind; reusing it would mix the
  # new configure with stale cached options, so the build directory goes too.
  rm -rf "$build"
  git clone --depth 1 --branch "$tag" "$repository" "$checkout"
  cmake -S "$checkout" -B "$build" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DHERMES_ENABLE_INTL=ON \
    -DHERMES_BUILD_APPLE_FRAMEWORK=OFF
  cmake --build "$build" --target hermes -j "$(nproc)"
fi

log "compiling $bundle to bytecode"
# One trivial program through the same emit and run invocations as the corpus: if the binary
# does not accept the flags, or `print` does not terminate the line the way Node's `console`
# does, or the build did not take the Intl option, this lane says so before spending the corpus
# run on it. CMake ignores a `-D` it does not recognise, so passing the flag is not the same as
# it taking effect.
#
# The printed line is also the capability record the plural decision rests on: Hermes implements
# `Intl` by delegating to the platform's ICU/Foundation, and its ECMA-402 surface is Collator,
# DateTimeFormat, NumberFormat, Locale and getCanonicalLocales — no `Intl.PluralRules` (checked
# against `lib/VM/JSLib/Intl.cpp` at this exact tag). If a future engine adds it, this line
# changes and the lane fails, which is the prompt to revisit `make-plural` rather than a silent
# drift in plural output.
intl_check_source=dist/hermes-intl-check.js
intl_check_bytecode=dist/hermes-intl-check.hbc
intl_check_output=dist/hermes-intl-check.txt
printf 'print([typeof Intl, typeof Intl.PluralRules, typeof Intl.NumberFormat, typeof Intl.DateTimeFormat].join(" "));\n' >"$intl_check_source"
"$hermes" "${hermes_flags[@]}" -emit-binary -out "$intl_check_bytecode" "$intl_check_source"
"$hermes" "${hermes_flags[@]}" "$intl_check_bytecode" >"$intl_check_output"
# `object undefined function function`: the engine ships a locale database, and the one Intl
# service plural selection would need is not part of it.
if ! diff -u <(printf 'object undefined function function\n') "$intl_check_output"; then
  log "$tag did not run the Intl capability check with ${hermes_flags[*]}, or its Intl surface is not (Intl: object, PluralRules: undefined, NumberFormat/DateTimeFormat: function); check that -DHERMES_ENABLE_INTL=ON still names that option and delete $cache_root/$tag to rebuild a cached one"
  exit 1
fi
rm -f "$intl_check_source" "$intl_check_bytecode" "$intl_check_output"

"$hermes" "${hermes_flags[@]}" -emit-binary -out "$bytecode" "$bundle"
if [[ ! -s "$bytecode" ]]; then
  log "$bytecode was not produced"
  exit 1
fi

log "running the bundle on Node $(node --version) and on $tag"
node "$bundle" >"$node_output"
"$hermes" "${hermes_flags[@]}" "$bytecode" >"$hermes_output"

if ! diff -u "$node_output" "$hermes_output"; then
  log "$tag printed different bytes than Node; the engine and the host disagree"
  exit 1
fi
log "byte-identical output on both engines ($(wc -c <"$node_output" | tr -d ' ') bytes)"
