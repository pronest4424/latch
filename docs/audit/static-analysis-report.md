# Static analysis report

Tools run on the in-scope contracts (`contracts/src/`, see `AUDIT-SCOPE.md`) at the scope-freeze code commit
`524d677`, on 2026-12-14. Static analysers produce many false positives; every finding below was read against the
code and is explained. **No finding was a bug, and no contract code was changed because of them.** This is not an
audit.

| Tool | Version | Detectors | Findings (instances) | Real issues |
|---|---|---:|---:|---:|
| Slither | 0.11.6 | 102 | 141 | 0 |
| Aderyn | 0.6.8 | 88 | 20 "high" + 26 "low" | 0 |

## How to reproduce

```bash
cd contracts
slither . --filter-paths "test/|script/|lib/" --exclude-dependencies --json slither.json
aderyn . --src src -o aderyn-report.json
```

Aderyn 0.6.8 needed two local changes to build and run on Windows; neither touches a detector:
1. `aderyn/src/mcp.rs`: the shutdown handler defines `terminate` for Unix only; added
   `#[cfg(not(unix))] let terminate = std::future::pending::<()>();`. Built with `RUSTC_BOOTSTRAP=1` because
   `aderyn_driver` still has a `#![feature]` attribute for a feature stable since Rust 1.98.
2. `aderyn_core/src/detect/entrypoint.rs`: it panics with "File Not Found in Ignore stats" when its two path forms
   differ on Windows; changed the panic into "no inline-ignore comments for this file" (Latch has none).
On Linux or macOS the stock `aderyn` should run unchanged.

## Slither (0.11.6): 141 findings

| Detector | Impact / confidence | Count | Where | Verdict |
|---|---|---:|---|---|
| `arbitrary-send-eth` | High / Medium | 1 | `LatchController.execute` | By design. The controller runs a call that its ML-DSA key queued and that waited out the public delay; the target and value are what the key signed. |
| `incorrect-return` | High / Medium | 2 | `MLDSA44Verifier._run`, `SLHDSASha2128sVerifier._run` | By design. The verifiers end in assembly `return(0, 0x20)` to hand the bool straight back. `_run` is the last statement of every external function that calls it (`verify`, `verifyExpanded`, `expandKey`); no internal caller expects control back. Documented in the verifier NatSpec and `foundry.toml` (`ignored_warnings_from`). |
| `incorrect-equality` | Medium / High | 5 | `LatchAccountBase` (`_spentToday`, `_run`, `applyDailyLimit`, `executeRecovery`), `LatchHybridAccount.pendingRecoverySlhPublicKey` | Intended. `eta == 0` is the "nothing pending" sentinel; `_spentDay == today` compares day numbers. Neither is a balance check an attacker can steer by sending ETH. |
| `uninitialized-local` | Medium / Medium | 1 | `LatchAccountBase._run` (`total`) | Intended: a sum that starts at zero. |
| `unused-return` | Medium / Medium | 4 | the four factories, `MinimalProxy.deploy` | The address is computed with `predict` first; `deploy` reverts (`ProxyDeployFailed`) if CREATE2 returns zero, so the return value carries no extra information. |
| `missing-zero-check` | Low / Medium | 2 | `LatchController.execute` (target), `LatchSafeGuard` constructor (`safe_`) | Execute target: whatever the key signed. Guard: a guard bound to `address(0)` can never be called by a Safe (`checkTransaction` requires `msg.sender == safe`), so it is useless but harmless. |
| `calls-loop` | Low / Medium | 7 | `LatchBatchVerifier`, `LatchAccountBase._run` | By design: a batch verifies each entry; an account runs each call of a signed batch. A failing call reverts the whole batch (`CallFailed`), which is the intended semantics. |
| `reentrancy-benign` | Low / Medium | 4 | the four factories | `isDeployed[x] = true` after calling `initialize` on the proxy the factory itself just created from a fixed implementation. No untrusted code runs in between. |
| `reentrancy-events` | Low / Medium | 7 | factories, `LatchController.execute`, `LatchControllerV2.breakGlassPause`, `LatchAccountBase._run` | Events emitted after the external call. State that matters (op status, nonces, break-glass nonce) is written before the call; a re-entrant call can at most reorder events in the log. |
| `timestamp` | Low / Medium | 12 | delays, deadlines, daily window | By design: delays and deadlines are time-based. On Robinhood Chain the sequencer sets `block.timestamp`; the threat model covers skew. |
| `assembly` | Informational | 47 | verifiers, `SSTORE2`, `MinimalProxy`, `LatchSafeGuard`, `LatchHybridAccount` | Intended; the verifiers are mostly Yul for gas. Covered by real-signature tests, the NIST ACVP vectors and tamper tests. |
| `too-many-digits` | Informational | 42 | verifiers | Field constants and Keccak round constants. |
| `low-level-calls` | Informational | 4 | `LatchController`, `LatchControllerV2`, `LatchAccountBase`, `LatchSafeGuard` | Intended: arbitrary signed calls, `pause()`, and the guard's `staticcall` to `getTransactionHash`; every result is checked. |
| `missing-inheritance` | Informational | 2 | both verifiers | They implement `IMLDSA44Verifier` / `ISLHDSAVerifier` without declaring it. Adding `is ...` would change the deployed bytecode's source but not behaviour; left as is to keep deployed = source. |
| `cyclomatic-complexity` | Informational | 1 | `MLDSA44Verifier._run` | Expected for a full verifier in one function. |

## Aderyn (0.6.8): 20 high, 26 low instances

| Detector | Severity (tool) | Count | Where | Verdict |
|---|---|---:|---|---|
| `incorrect-shift-order` | High | 7 | `LatchSafeGuard.sol:157`, `MLDSA44Verifier.sol:618, 798`, `SLHDSASha2128sVerifier.sol:127, 174, 183, 197` | **Checked each one; all correct.** Yul is `shl(shift, value)`: `shl(96, 1)` is `1 << 96` (mask), `shl(p, 1)` is `1 << p`, `shl(224, 0x637297a4)` places an error selector, `shl(104, idxTree)` places an ADRS field. The heuristic flags a small literal in the second position. |
| `yul-return` | High | 3 | both verifiers | Same as Slither `incorrect-return`: by design. |
| `reentrancy-state-change` | High | 6 | factories (4), `LatchControllerV2.setColdKey`, `LatchSafeGuard.checkTransaction` | Factories: as above. `setColdKey`: the call before the write is `mldsaVerifier.expandKey` on the immutable, stateless verifier. Guard: the call is a view (`nonce()`, `staticcall` to `getTransactionHash`) on the Safe that is the caller itself. |
| `abi-encode-packed-hash-collision` | High | 2 | `MinimalProxy.sol:12`, `SSTORE2.sol:16` | No collision possible: both build contract init code; the only hashed packed encoding (`predict`) packs fixed-size values (`bytes1`, `address`, `bytes32`, `bytes32`). |
| `eth-send-unchecked-address` | High | 1 | `LatchController.execute` | Same as Slither `arbitrary-send-eth`. |
| `unprotected-initializer` | High | 1 | `LatchAccount.initialize` | The implementation is locked in its constructor (`_initialized = true`); every proxy is created and initialised in the same factory call, so there is no window. A proxy someone else deploys pointing at the implementation is their own account. Same pattern in the hybrid account and controllers (not flagged). |
| `unspecific-solidity-pragma` | Low | 16 | all files | `^0.8.24`; the build pins `0.8.28` in `foundry.toml`, and the deployed bytecode was built with 0.8.28. |
| `unused-error` | Low | 2 | `LatchAccountBase.InvalidSignature`, `MLDSA44Verifier.InvalidPublicKeyLength` | Both used: `InvalidSignature` by the derived `LatchAccount` and `LatchHybridAccount`; `InvalidPublicKeyLength` is raised in assembly by its selector `0x637297a4`. |
| `missing-inheritance` | Low | 2 | verifiers | As above. |
| `literal-instead-of-constant` | Low | 2 | `LatchAccountBase` | Style. |
| `return-bomb` | Low | 1 | `LatchController.execute` | The call returns `(ok, result)` and copies return data from the target the key signed. A target returning huge data can make that op run out of gas: the op then simply does not execute; the key holder chose the target. No funds at risk. |
| `state-change-without-event` | Low | 1 | `LatchHybridAccount.initiateRecovery` | `_pendingRecoverySlhPk` is set together with `_startRecovery`, which emits `RecoveryInitiated`. |
| `state-no-address-check` | Low | 1 | `LatchAccountBase._startRecovery` | The address is the SSTORE2 pointer returned by `create`, which reverts on failure. |
| `internal-function-used-once` | Low | 1 | `SSTORE2` | Style. |

## What static analysis does not cover

Neither tool checks that the verifiers implement FIPS 204 / FIPS 205 correctly. That is covered (not proven) by:
real `@noble/post-quantum` signatures and tampered variants (`MLDSA44Verifier.t.sol`, `SLHDSASha2128sVerifier.t.sol`,
`E2E*.t.sol`), the NIST ACVP sigVer vectors for the interface Latch uses (`ACVP.t.sol`: 29/29), and the invariant
suites for the account and controller logic (`test/invariants/`). An independent review of the verifiers is the main
thing an audit should add.
