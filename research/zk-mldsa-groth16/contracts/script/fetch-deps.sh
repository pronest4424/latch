#!/usr/bin/env bash
# Fetch the Foundry dependencies of this research project at pinned commits.
# They are plain clones into lib/ (gitignored), not git submodules, so the main repo stays clean.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p lib

fetch() { # name url tag commit
  local name=$1 url=$2 tag=$3 commit=$4
  if [ ! -d "lib/$name/.git" ]; then
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$tag" "$url" "lib/$name"
  fi
  local got
  got=$(git -C "lib/$name" rev-parse HEAD)
  if [ "$got" != "$commit" ]; then
    echo "lib/$name is at $got, expected $commit (tag $tag)" >&2
    exit 1
  fi
  echo "lib/$name @ $tag = $commit"
}

# succinctlabs/sp1-contracts: SP1VerifierGroth16 v6.0.0 / v6.1.0, ISP1Verifier, SP1MockVerifier.
fetch sp1-contracts https://github.com/succinctlabs/sp1-contracts v6.1.1 d3629729c3216eb51bd4859d027a8eb729399fa4
# foundry-rs/forge-std
fetch forge-std https://github.com/foundry-rs/forge-std v1.17.0 f3dae6e6ee381f25eb6a246f7da9b85c91a68219
