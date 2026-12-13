#!/usr/bin/env bash
# One command for the proof screenshots, so they stay consistent:
#   1. the Foundry test summary (every suite, pass / fail counts)
#   2. the NIST ACVP totals (writes src/data/acvp-report.json)
#   3. LatchBatchVerifier gas: N separate transactions vs one verifyBatch, against the deployed contracts
#
#   bash scripts/demo-proof.sh [mainnet|testnet]
# Needs forge (Foundry) and node. Step 3 only reads the chain (eth_estimateGas); nothing is sent.
set -euo pipefail
cd "$(dirname "$0")/.."
network="${1:-mainnet}"

echo "== 1. forge test =="
# The Safe fork test reads the public testnet RPC; without it that one test is skipped.
export LATCH_TESTNET_RPC="${LATCH_TESTNET_RPC:-https://rpc.testnet.chain.robinhood.com}"
(cd contracts && forge test --summary 2>&1 | sed -n '/^╭/,/^╰/p')
echo
echo "== 2. NIST ACVP vectors =="
node scripts/acvp-report.mjs
echo
echo "== 3. LatchBatchVerifier gas ($network) =="
node scripts/batch-gas.mjs --network "$network"
