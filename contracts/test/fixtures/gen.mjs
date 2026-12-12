// Generates the JSON fixtures used by the forge tests, with @noble/post-quantum as the reference signer.
// Run from the repo root or from contracts/:  node contracts/test/fixtures/gen.mjs
// Output is deterministic (fixed seeds, extraEntropy: false), so re-running gives the same files.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { encodeAbiParameters, keccak256, toHex, stringToHex, getAddress } from 'viem';

const OUT = dirname(fileURLToPath(import.meta.url));
const enc = new TextEncoder();
const CTX = enc.encode('latch/v1');
const hex = (b) => toHex(b);
const bytesOf = (h) => Uint8Array.from(Buffer.from(h.slice(2), 'hex'));

// deterministic byte stream from a label
function drbg(label, n) {
  const out = new Uint8Array(n);
  let off = 0;
  for (let i = 0; off < n; i++) {
    const block = sha256(enc.encode(`${label}/${i}`));
    out.set(block.subarray(0, Math.min(32, n - off)), off);
    off += 32;
  }
  return out;
}

const signM = (msg, sk, ctx) => ml_dsa44.sign(msg, sk, { context: ctx, extraEntropy: false });
const signS = (msg, sk, ctx) => slh_dsa_sha2_128s.sign(msg, sk, { context: ctx, extraEntropy: false });
const mlKey = (label) => ml_dsa44.keygen(drbg(`latch-test-mldsa/${label}`, 32));
const slhKey = (label) => slh_dsa_sha2_128s.keygen(drbg(`latch-test-slh/${label}`, 48));

function write(name, obj) {
  writeFileSync(join(OUT, name), JSON.stringify(obj, null, 1) + '\n');
  console.log(`wrote ${name}`);
}

// ---------------------------------------------------------------- ML-DSA-44 vectors
{
  const cases = [];
  const ctxs = [CTX, new Uint8Array(0), enc.encode('x'), drbg('ctx255', 255)];
  const msgLens = [32, 0, 1, 135, 200, 32];
  for (let k = 0; k < 4; k++) {
    const { publicKey, secretKey } = mlKey(k);
    for (let i = 0; i < (k === 0 ? 6 : 3); i++) {
      const ctx = ctxs[(k + i) % ctxs.length];
      const msg = drbg(`mldsa-msg/${k}/${i}`, msgLens[(k + i) % msgLens.length]);
      const sig = signM(msg, secretKey, ctx);
      if (!ml_dsa44.verify(sig, msg, publicKey, { context: ctx })) throw new Error('self-check');
      cases.push({ pk: hex(publicKey), msg: hex(msg), ctx: hex(ctx), sig: hex(sig) });
    }
  }
  // a signature whose hint section uses many hint bits (for coverage of the hint path)
  let maxHints = 0;
  let best = null;
  const { publicKey, secretKey } = mlKey('hints');
  for (let i = 0; i < 40; i++) {
    const msg = drbg(`mldsa-hint/${i}`, 32);
    const sig = signM(msg, secretKey, CTX);
    const used = sig[2420 - 1];
    if (used > maxHints) {
      maxHints = used;
      best = { pk: hex(publicKey), msg: hex(msg), ctx: hex(CTX), sig: hex(sig) };
    }
  }
  cases.push(best);
  write('mldsa44.json', { count: cases.length, cases });
}

// ---------------------------------------------------------------- SLH-DSA-SHA2-128s vectors
{
  const cases = [];
  const ctxs = [CTX, new Uint8Array(0), drbg('slh-ctx', 77)];
  for (let k = 0; k < 3; k++) {
    const { publicKey, secretKey } = slhKey(k);
    const ctx = ctxs[k];
    const msg = drbg(`slh-msg/${k}`, k === 2 ? 100 : 32);
    const sig = signS(msg, secretKey, ctx);
    if (!slh_dsa_sha2_128s.verify(sig, msg, publicKey, { context: ctx })) throw new Error('self-check');
    cases.push({ pk: hex(publicKey), msg: hex(msg), ctx: hex(ctx), sig: hex(sig) });
  }
  write('slhdsa128s.json', { count: cases.length, cases });
}

// ---------------------------------------------------------------- end-to-end scenarios (viem digests)
// Fixed addresses: the forge tests place proxies / mocks at exactly these addresses with vm.etch.
const CHAIN_ID = 31337n;
const ACCOUNT = getAddress('0x00000000000000000000000000000000000a11ce');
const HYBRID = getAddress('0x0000000000000000000000000000000000000b1d');
const CONTROLLER = getAddress('0x000000000000000000000000000000000000c0de');
const TARGET = getAddress('0x0000000000000000000000000000000000007a29');
const OWNABLE = getAddress('0x0000000000000000000000000000000000000a11');
const BEEF = getAddress('0x000000000000000000000000000000000000beef');
const DEADLINE = 2000000000n;
const ETH = 10n ** 18n;

const TAG_ACCOUNT = keccak256(stringToHex('latch.account.v1'));
const TAG_1271 = keccak256(stringToHex('latch.erc1271.v1'));
const TAG_CONTROLLER = keccak256(stringToHex('latch.controller.v1'));
const CALL_TUPLE = {
  type: 'tuple[]',
  components: [
    { name: 'target', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'data', type: 'bytes' },
  ],
};
const sel = (sig) => keccak256(stringToHex(sig)).slice(0, 10);
const encCall = (sig, types, args) => sel(sig) + encodeAbiParameters(types.map((type) => ({ type })), args).slice(2);

function accountDigest(account, nonce, deadline, calls) {
  const callsHash = keccak256(encodeAbiParameters([CALL_TUPLE], [calls]));
  const digest = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint64' }, { type: 'bytes32' }],
      [TAG_ACCOUNT, CHAIN_ID, account, nonce, deadline, callsHash],
    ),
  );
  return { callsHash, digest };
}
const erc1271Digest = (account, hash) =>
  keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }], [TAG_1271, CHAIN_ID, account, hash]));
const opId = (target, value, data, salt) =>
  keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }], [target, value, keccak256(data), salt]));
const opDigest = (nonce, action, id) =>
  keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'bytes32' }],
      [TAG_CONTROLLER, CHAIN_ID, CONTROLLER, nonce, action, id],
    ),
  );
const callsJson = (calls) => calls.map((c) => ({ target: c.target, value: c.value.toString(), data: c.data }));

{
  // --- ML-DSA account: transfer + contract call, then rotate the key, then a transfer with the new key
  const k1 = mlKey('account-1');
  const k2 = mlKey('account-2');
  const steps = [];
  const calls0 = [
    { target: BEEF, value: 1n * ETH, data: '0x' },
    { target: TARGET, value: 0n, data: encCall('store(uint256)', ['uint256'], [42n]) },
  ];
  const calls1 = [{ target: ACCOUNT, value: 0n, data: encCall('rotateKey(bytes)', ['bytes'], [hex(k2.publicKey)]) }];
  const calls2 = [{ target: BEEF, value: 2n * ETH, data: '0x' }];
  for (const [nonce, calls, key] of [[0n, calls0, k1], [1n, calls1, k1], [2n, calls2, k2]]) {
    const { callsHash, digest } = accountDigest(ACCOUNT, nonce, DEADLINE, calls);
    steps.push({ nonce: Number(nonce), calls: callsJson(calls), callsHash, digest, sig: hex(signM(bytesOf(digest), key.secretKey, CTX)) });
  }
  const hash1271 = keccak256(stringToHex('hello latch'));
  const d1271 = erc1271Digest(ACCOUNT, hash1271);
  const account = {
    chainId: Number(CHAIN_ID), account: ACCOUNT, target: TARGET, beef: BEEF, deadline: Number(DEADLINE),
    pk1: hex(k1.publicKey), pk2: hex(k2.publicKey), keyHash1: keccak256(hex(k1.publicKey)), keyHash2: keccak256(hex(k2.publicKey)),
    tagAccount: TAG_ACCOUNT, tag1271: TAG_1271,
    step0: steps[0], step1: steps[1], step2: steps[2],
    erc1271: { hash: hash1271, digest: d1271, sig: hex(signM(bytesOf(d1271), k1.secretKey, CTX)) },
  };

  // --- hybrid account: one transfer, plus an ERC-1271 signature
  const hm = mlKey('hybrid');
  const hs = slhKey('hybrid');
  const hcalls = [{ target: BEEF, value: ETH / 2n, data: '0x' }];
  const hd = accountDigest(HYBRID, 0n, DEADLINE, hcalls);
  const hh = keccak256(stringToHex('hybrid hello'));
  const hd1271 = erc1271Digest(HYBRID, hh);
  const hybrid = {
    account: HYBRID, mldsaPk: hex(hm.publicKey), slhPk: hex(hs.publicKey),
    step0: {
      nonce: 0, calls: callsJson(hcalls), callsHash: hd.callsHash, digest: hd.digest,
      mldsaSig: hex(signM(bytesOf(hd.digest), hm.secretKey, CTX)), slhSig: hex(signS(bytesOf(hd.digest), hs.secretKey, CTX)),
    },
    erc1271: {
      hash: hh, digest: hd1271,
      sig: encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], [
        hex(signM(bytesOf(hd1271), hm.secretKey, CTX)), hex(signS(bytesOf(hd1271), hs.secretKey, CTX)),
      ]),
    },
  };

  // --- controller: queue op A (nonce 0), queue op B (nonce 1), cancel op B (nonce 2), queue setDelay (nonce 3)
  const kc = mlKey('controller');
  const dataA = encCall('setValue(uint256)', ['uint256'], [7n]);
  const saltA = '0x' + '00'.repeat(31) + '01';
  const dataB = encCall('transferOwnership(address)', ['address'], [BEEF]);
  const saltB = '0x' + '00'.repeat(31) + '02';
  const dataC = encCall('setDelay(uint64)', ['uint64'], [2n * 86400n]);
  const saltC = '0x' + '00'.repeat(31) + '03';
  const idA = opId(OWNABLE, 0n, dataA, saltA);
  const idB = opId(OWNABLE, 0n, dataB, saltB);
  const idC = opId(CONTROLLER, 0n, dataC, saltC);
  const cstep = (nonce, action, id) => {
    const digest = opDigest(nonce, action, id);
    return { nonce: Number(nonce), action, opId: id, digest, sig: hex(signM(bytesOf(digest), kc.secretKey, CTX)) };
  };
  const controller = {
    controller: CONTROLLER, ownable: OWNABLE, pk: hex(kc.publicKey), tagController: TAG_CONTROLLER,
    opA: { target: OWNABLE, value: '0', data: dataA, salt: saltA, ...cstep(0n, 1, idA) },
    opB: { target: OWNABLE, value: '0', data: dataB, salt: saltB, ...cstep(1n, 1, idB) },
    cancelB: cstep(2n, 2, idB),
    opC: { target: CONTROLLER, value: '0', data: dataC, salt: saltC, ...cstep(3n, 1, idC) },
  };
  // --- controller v2: install a cold key (queued op, nonce 0), then a break-glass pause of PAUSABLE (bg nonce 0)
  const CONTROLLER2 = getAddress('0x000000000000000000000000000000000000c0d2');
  const PAUSABLE = getAddress('0x0000000000000000000000000000000000009a05');
  const hot = mlKey('controller-v2-hot');
  const cold = mlKey('controller-v2-cold');
  const dataCold = encCall('setColdKey(bytes)', ['bytes'], [hex(cold.publicKey)]);
  const saltCold = '0x' + '00'.repeat(31) + '01';
  const idCold = opId(CONTROLLER2, 0n, dataCold, saltCold);
  const dCold = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'bytes32' }],
      [TAG_CONTROLLER, CHAIN_ID, CONTROLLER2, 0n, 1, idCold],
    ),
  );
  const dPause = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'address' }],
      [TAG_CONTROLLER, CHAIN_ID, CONTROLLER2, 0n, 3, PAUSABLE],
    ),
  );
  const breakGlass = {
    controller: CONTROLLER2, pausable: PAUSABLE, hotPk: hex(hot.publicKey), coldPk: hex(cold.publicKey),
    setCold: { data: dataCold, salt: saltCold, opId: idCold, digest: dCold, sig: hex(signM(bytesOf(dCold), hot.secretKey, CTX)) },
    pause: { digest: dPause, coldSig: hex(signM(bytesOf(dPause), cold.secretKey, CTX)), hotSig: hex(signM(bytesOf(dPause), hot.secretKey, CTX)) },
  };

  // --- Safe guard: one Safe transaction (1 ETH to BEEF at Safe nonce 0) co-signed for EXECUTOR
  const SAFE = getAddress('0x0000000000000000000000000000000000005afe');
  const GUARD = getAddress('0x0000000000000000000000000000000000009a4d');
  const EXECUTOR = getAddress('0x000000000000000000000000000000000000e0a1');
  const ZERO = getAddress('0x0000000000000000000000000000000000000000');
  const TAG_SAFE_GUARD = keccak256(stringToHex('latch.safe.guard.v1'));
  const kg = mlKey('safe-guard');
  // MockSafe.getTransactionHash (test/utils/Mocks.sol)
  const safeTxHash = keccak256(
    encodeAbiParameters(
      ['address', 'address', 'uint256', 'bytes32', 'uint8', 'uint256', 'uint256', 'uint256', 'address', 'address', 'uint256'].map((type) => ({ type })),
      [SAFE, BEEF, ETH, keccak256('0x'), 0, 0n, 0n, 0n, ZERO, ZERO, 0n],
    ),
  );
  const inner = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }], [safeTxHash, EXECUTOR]));
  const dGuard = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }],
      [TAG_SAFE_GUARD, CHAIN_ID, GUARD, SAFE, 0n, inner],
    ),
  );
  const safeGuard = {
    safe: SAFE, guard: GUARD, executor: EXECUTOR, to: BEEF, value: ETH.toString(), pk: hex(kg.publicKey),
    tag: TAG_SAFE_GUARD, safeTxHash, digest: dGuard, sig: hex(signM(bytesOf(dGuard), kg.secretKey, CTX)),
  };
  // --- real Safe v1.4.1 on a Robinhood Chain testnet fork (test/SafeGuardFork.t.sol): setGuard runs at Safe
  //     nonce 0 without a guard, then a 1 ETH transfer at nonce 1 is co-signed. safeTxHash is Safe's EIP-712 hash.
  const FORK_CHAIN_ID = 46630n;
  const FORK_SAFE = getAddress('0x0000000000000000000000000000000000005af4');
  const FORK_GUARD = getAddress('0x0000000000000000000000000000000000009a4e');
  const kf = mlKey('safe-guard-fork');
  const domain = keccak256(
    encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }], [
      keccak256(stringToHex('EIP712Domain(uint256 chainId,address verifyingContract)')), FORK_CHAIN_ID, FORK_SAFE,
    ]),
  );
  const structHash = keccak256(
    encodeAbiParameters(
      ['bytes32', 'address', 'uint256', 'bytes32', 'uint8', 'uint256', 'uint256', 'uint256', 'address', 'address', 'uint256'].map((type) => ({ type })),
      [
        keccak256(stringToHex('SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)')),
        BEEF, ETH, keccak256('0x'), 0, 0n, 0n, 0n, ZERO, ZERO, 1n,
      ],
    ),
  );
  const forkTxHash = keccak256(`0x1901${domain.slice(2)}${structHash.slice(2)}`);
  const forkInner = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }], [forkTxHash, EXECUTOR]));
  const dFork = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }, { type: 'bytes32' }],
      [TAG_SAFE_GUARD, FORK_CHAIN_ID, FORK_GUARD, FORK_SAFE, 1n, forkInner],
    ),
  );
  const safeFork = {
    chainId: Number(FORK_CHAIN_ID), safe: FORK_SAFE, guard: FORK_GUARD, executor: EXECUTOR, to: BEEF, value: ETH.toString(),
    pk: hex(kf.publicKey), safeTxHash: forkTxHash, digest: dFork, sig: hex(signM(bytesOf(dFork), kf.secretKey, CTX)),
  };
  write('scenarios.json', { account, hybrid, controller, breakGlass, safeGuard, safeFork });
}
