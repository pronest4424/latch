// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockTarget} from "./utils/Mocks.sol";
import {IMLDSA44Verifier} from "../src/interfaces/IVerifiers.sol";
import {ISP1Verifier, ISP1VerifierWithHash, IMLDSAProofVerifier} from "../src/interfaces/IProofVerifiers.sol";
import {LatchAccountBase} from "../src/LatchAccountBase.sol";
import {LatchZKAccount} from "../src/LatchZKAccount.sol";
import {LatchZKAccountFactory} from "../src/LatchZKAccountFactory.sol";
import {LatchMLDSAProofVerifier} from "../src/verifiers/LatchMLDSAProofVerifier.sol";

/// @dev ML-DSA stand-in with real-length signatures (2,420 bytes, the first word carries the check), so the
///      ERC-1271 length dispatch of LatchZKAccount sees the same shapes as with the real verifier.
contract MockMLDSAVerifier2420 {
    function expandKey(bytes calldata pk) external pure returns (bytes memory ek) {
        require(pk.length == 1312, "pk length");
        ek = new bytes(15424);
        bytes32 h = keccak256(pk);
        assembly {
            mstore(add(ek, 0x20), h)
        }
    }

    function verifyExpanded(bytes calldata ek, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        pure
        returns (bool)
    {
        if (ek.length != 15424 || sig.length != 2420) return false;
        return bytes32(sig[0:32]) == keccak256(abi.encode(bytes32(ek[0:32]), message, ctx));
    }

    function sign(bytes memory pk, bytes32 digest) external pure returns (bytes memory sig) {
        sig = new bytes(2420);
        bytes32 w = keccak256(abi.encode(keccak256(pk), abi.encodePacked(digest), bytes("latch/v1")));
        assembly {
            mstore(add(sig, 0x20), w)
        }
    }
}

bytes32 constant V610_HASH = 0x4388a21c687fdd5f218d7e3d13190cac4c5355818d3605fd5fb811df468ee696;

/// @dev SP1 stand-in with the real v6.1.0 VERIFIER_HASH and the real 356-byte proof layout: a "proof" is the 4-byte
///      selector, keccak256(abi.encode(vkey, publicValues)), then 320 zero bytes. Like SP1VerifierGroth16 it ignores
///      trailing bytes (abi.decode does), so the length check under test is the wrapper's own. Reverts otherwise.
contract MockSP1Verifier is ISP1VerifierWithHash {
    error InvalidProof();

    function VERIFIER_HASH() external pure returns (bytes32) {
        return V610_HASH;
    }

    function verifyProof(bytes32 programVKey, bytes calldata publicValues, bytes calldata proofBytes) external pure {
        if (proofBytes.length < 36 || bytes32(proofBytes[4:36]) != keccak256(abi.encode(programVKey, publicValues))) {
            revert InvalidProof();
        }
    }

    function prove(bytes32 programVKey, bytes32 keyHash, bytes32 digest) external pure returns (bytes memory) {
        return encode(programVKey, abi.encode(keyHash, digest, true));
    }

    function encode(bytes32 programVKey, bytes memory pv) public pure returns (bytes memory) {
        return abi.encodePacked(bytes4(V610_HASH), keccak256(abi.encode(programVKey, pv)), new bytes(320));
    }
}

/// @dev Burns everything it is given, like a BN254 precompile fed an off-curve point.
contract GasBurnerSP1Verifier is ISP1VerifierWithHash {
    function VERIFIER_HASH() external pure returns (bytes32) {
        return V610_HASH;
    }

    function verifyProof(bytes32, bytes calldata, bytes calldata) external pure {
        assembly {
            invalid()
        }
    }
}

/// @dev Never reverts: if it were configured, every proof would pass.
contract AcceptAllSP1Verifier is ISP1VerifierWithHash {
    function VERIFIER_HASH() external pure returns (bytes32) {
        return V610_HASH;
    }

    function verifyProof(bytes32, bytes calldata, bytes calldata) external pure {}
}

/// @dev Another SP1 version (or an unrelated contract with the function).
contract OtherVersionSP1Verifier is ISP1VerifierWithHash {
    function VERIFIER_HASH() external pure returns (bytes32) {
        return keccak256("some other version");
    }

    function verifyProof(bytes32, bytes calldata, bytes calldata) external pure {
        revert();
    }
}

/// @dev Has code but no VERIFIER_HASH (e.g. a gateway or an EOA-like stub).
contract NoHashContract {
    fallback() external {}
}

contract LatchMLDSAProofVerifierTest is LatchTestBase {
    bytes32 constant VKEY = keccak256("program");
    MockSP1Verifier sp1;
    LatchMLDSAProofVerifier pv;

    function setUp() public {
        sp1 = new MockSP1Verifier();
        pv = new LatchMLDSAProofVerifier(sp1, VKEY);
    }

    function test_constructorChecks() public {
        vm.expectRevert(LatchMLDSAProofVerifier.VerifierHasNoCode.selector);
        new LatchMLDSAProofVerifier(ISP1Verifier(makeAddr("nothing")), VKEY);
        vm.expectRevert(LatchMLDSAProofVerifier.ZeroProgramVKey.selector);
        new LatchMLDSAProofVerifier(sp1, bytes32(0));
        ISP1Verifier other = new OtherVersionSP1Verifier();
        ISP1Verifier acceptAll = new AcceptAllSP1Verifier();
        ISP1Verifier noHash = ISP1Verifier(address(new NoHashContract()));
        vm.expectRevert(LatchMLDSAProofVerifier.WrongVerifierVersion.selector);
        new LatchMLDSAProofVerifier(other, VKEY);
        vm.expectRevert(LatchMLDSAProofVerifier.VerifierAcceptsBogusProof.selector);
        new LatchMLDSAProofVerifier(acceptAll, VKEY);
        vm.expectRevert();
        new LatchMLDSAProofVerifier(noHash, VKEY);
        assertEq(address(pv.SP1_VERIFIER()), address(sp1));
        assertEq(pv.PROGRAM_VKEY(), VKEY);
    }

    function test_publicValuesLayout() public view {
        bytes memory v = pv.publicValues(bytes32(uint256(1)), bytes32(uint256(2)));
        assertEq(v.length, 96);
        assertEq(v, abi.encodePacked(uint256(1), uint256(2), uint256(1)));
    }

    function test_acceptsOnlyTheBoundTuple() public view {
        bytes32 kh = keccak256("key");
        bytes32 d = keccak256("digest");
        bytes memory proof = sp1.prove(VKEY, kh, d);
        assertTrue(pv.verifyProof(kh, d, proof));
        assertFalse(pv.verifyProof(keccak256("other key"), d, proof));
        assertFalse(pv.verifyProof(kh, keccak256("other digest"), proof));
        assertFalse(pv.verifyProof(kh, d, sp1.prove(keccak256("other program"), kh, d)));
        assertFalse(pv.verifyProof(kh, d, ""));
    }

    /// @dev A proof of `valid = false` never matches: the verifier always rebuilds the values with `true`.
    function test_proofOfFailedVerificationRejected() public view {
        bytes32 kh = keccak256("key");
        bytes32 d = keccak256("digest");
        bytes memory falseProof = sp1.encode(VKEY, abi.encode(kh, d, false));
        assertEq(falseProof.length, 356);
        assertFalse(pv.verifyProof(kh, d, falseProof));
    }

    /// @dev Internal review L-1: SP1VerifierGroth16 accepts trailing bytes; the wrapper takes only the exact layout.
    function test_onlyExactProofLength() public view {
        bytes32 kh = keccak256("key");
        bytes32 d = keccak256("digest");
        bytes memory proof = sp1.prove(VKEY, kh, d);
        assertEq(proof.length, pv.PROOF_LENGTH());
        assertTrue(pv.verifyProof(kh, d, proof));
        assertFalse(pv.verifyProof(kh, d, bytes.concat(proof, hex"deadbeef")));
        assertFalse(pv.verifyProof(kh, d, bytes.concat(proof, new bytes(2420 - 356 - 1))));
        bytes memory short = new bytes(355);
        for (uint256 i; i < 355; i++) {
            short[i] = proof[i];
        }
        assertFalse(pv.verifyProof(kh, d, short));
    }

    function test_gasBurnerIsBoundedAndFalse() public {
        LatchMLDSAProofVerifier burner = new LatchMLDSAProofVerifier(new GasBurnerSP1Verifier(), VKEY);
        uint256 before = gasleft();
        bool ok = burner.verifyProof{gas: 10_000_000}(bytes32(0), bytes32(0), hex"00");
        uint256 used = before - gasleft();
        assertFalse(ok);
        assertLt(used, 600_000);
    }

    function testFuzz_randomProofRejected(bytes32 kh, bytes32 d, bytes calldata proof) public view {
        vm.assume(keccak256(proof) != keccak256(sp1.prove(VKEY, kh, d)));
        assertFalse(pv.verifyProof(kh, d, proof));
    }
}

contract LatchZKAccountTest is LatchTestBase {
    bytes32 constant VKEY = keccak256("program");
    uint64 constant DEADLINE = 2_000_000_000;

    MockMLDSAVerifier2420 mldsa;
    MockSP1Verifier sp1;
    LatchMLDSAProofVerifier pv;
    LatchZKAccountFactory factory;
    LatchZKAccount acct;
    MockTarget target;
    bytes pk;
    address guardian = makeAddr("guardian");
    address relayer = makeAddr("relayer");
    address bob = makeAddr("bob");

    event Executed(uint256 indexed nonce, bytes32 indexed digest, uint256 calls, uint256 value);
    event ProofsEnabledChanged(bool enabled, address indexed by);

    function setUp() public {
        vm.warp(1_700_000_000);
        mldsa = new MockMLDSAVerifier2420();
        sp1 = new MockSP1Verifier();
        pv = new LatchMLDSAProofVerifier(sp1, VKEY);
        factory = new LatchZKAccountFactory(IMLDSA44Verifier(address(mldsa)), pv);
        pk = fakePk(1);
        acct = LatchZKAccount(payable(factory.create(pk, guardian, 3 days, 0, true, bytes32(0))));
        target = new MockTarget();
        vm.deal(address(acct), 100 ether);
    }

    function _digest(LatchAccountBase.Call[] memory calls) internal view returns (bytes32) {
        return specDigest(address(acct), acct.nonce(), DEADLINE, calls);
    }

    function _proof(bytes memory key, LatchAccountBase.Call[] memory calls) internal view returns (bytes memory) {
        return sp1.prove(VKEY, keccak256(key), _digest(calls));
    }

    function _execProof(LatchAccountBase.Call[] memory calls) internal {
        bytes memory proof = _proof(pk, calls);
        vm.prank(relayer);
        acct.executeWithProof(calls, DEADLINE, proof);
    }

    function _execSig(LatchAccountBase.Call[] memory calls) internal {
        bytes memory sig = mldsa.sign(pk, _digest(calls));
        vm.prank(relayer);
        acct.execute(calls, DEADLINE, sig);
    }

    // ------------------------------------------------------------------ setup

    function test_initialState() public view {
        assertEq(acct.latchKind(), keccak256("latch.zkaccount.v1"));
        assertTrue(acct.proofsEnabled());
        assertEq(address(acct.proofVerifier()), address(pv));
        assertEq(address(acct.mldsaVerifier()), address(mldsa));
        assertEq(acct.keyHash(), keccak256(pk));
        assertEq(acct.publicKey(), pk);
        assertEq(acct.guardian(), guardian);
        assertEq(acct.nonce(), 0);
    }

    function test_cannotInitializeTwice() public {
        vm.expectRevert(LatchAccountBase.AlreadyInitialized.selector);
        acct.initialize(fakePk(2), address(0), 0, 0, true);
        LatchZKAccount impl = LatchZKAccount(payable(factory.implementation()));
        vm.expectRevert(LatchAccountBase.AlreadyInitialized.selector);
        impl.initialize(fakePk(2), address(0), 0, 0, true);
    }

    function test_executeDigestIsTheV1Digest() public view {
        LatchAccountBase.Call[] memory calls = one(address(target), 1, abi.encodeCall(MockTarget.store, (7)));
        assertEq(acct.executeDigest(calls, DEADLINE), _digest(calls));
    }

    // ------------------------------------------------------------------ proof path

    function test_executeWithProof_happyPath() public {
        LatchAccountBase.Call[] memory calls = one(address(target), 1 ether, abi.encodeCall(MockTarget.store, (42)));
        bytes32 d = _digest(calls);
        vm.expectEmit(true, true, false, true, address(acct));
        emit Executed(0, d, 1, 1 ether);
        _execProof(calls);
        assertEq(target.stored(), 42);
        assertEq(target.received(), 1 ether);
        assertEq(acct.nonce(), 1);
    }

    function test_executeWithProof_replayFails() public {
        LatchAccountBase.Call[] memory calls = one(address(target), 0, abi.encodeCall(MockTarget.store, (1)));
        bytes memory proof = _proof(pk, calls);
        acct.executeWithProof(calls, DEADLINE, proof);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.executeWithProof(calls, DEADLINE, proof);
    }

    function test_executeWithProof_boundToCallsAndDeadline() public {
        LatchAccountBase.Call[] memory calls = one(address(target), 0, abi.encodeCall(MockTarget.store, (1)));
        bytes memory proof = _proof(pk, calls);
        LatchAccountBase.Call[] memory other = one(address(target), 0, abi.encodeCall(MockTarget.store, (2)));
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.executeWithProof(other, DEADLINE, proof);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.executeWithProof(calls, DEADLINE - 1, proof);
        vm.warp(uint256(DEADLINE) + 1);
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.Expired.selector, DEADLINE));
        acct.executeWithProof(calls, DEADLINE, proof);
    }

    function test_executeWithProof_wrongKeyFails() public {
        LatchAccountBase.Call[] memory calls = one(address(target), 0, abi.encodeCall(MockTarget.store, (1)));
        bytes memory proof = _proof(fakePk(9), calls);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.executeWithProof(calls, DEADLINE, proof);
    }

    /// @dev A proof is bound to the account through the digest: the same proof does not work on another account
    ///      with the same key.
    function test_executeWithProof_boundToAccount() public {
        LatchZKAccount other = LatchZKAccount(payable(factory.create(pk, guardian, 3 days, 0, true, bytes32(uint256(1)))));
        LatchAccountBase.Call[] memory calls = one(address(target), 0, abi.encodeCall(MockTarget.store, (1)));
        bytes memory proof = _proof(pk, calls);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        other.executeWithProof(calls, DEADLINE, proof);
    }

    function test_proofAndSignatureShareTheNonce() public {
        LatchAccountBase.Call[] memory calls = one(address(target), 0, abi.encodeCall(MockTarget.store, (1)));
        bytes memory proof = _proof(pk, calls);
        bytes memory sig = mldsa.sign(pk, _digest(calls));
        acct.execute(calls, DEADLINE, sig);
        // The proof for the same operation is dead once the signature used the nonce.
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.executeWithProof(calls, DEADLINE, proof);
    }

    function test_signaturePathAlwaysWorks_evenWithProofsOff() public {
        _execSig(one(address(this), 0, abi.encodeCall(this.noop, ())));
        bytes memory off = abi.encodeCall(LatchZKAccount.setProofsEnabled, (false));
        _execSig(one(address(acct), 0, off));
        assertFalse(acct.proofsEnabled());
        _execSig(one(address(target), 0, abi.encodeCall(MockTarget.store, (5))));
        assertEq(target.stored(), 5);
    }

    function noop() external {}

    function test_dailyLimitAppliesToProofPath() public {
        _execSig(one(address(acct), 0, abi.encodeCall(LatchAccountBase.setDailyLimit, (1 ether))));
        _execProof(one(bob, 0.6 ether, ""));
        LatchAccountBase.Call[] memory calls = one(bob, 0.6 ether, "");
        bytes memory proof = _proof(pk, calls);
        vm.expectRevert(abi.encodeWithSelector(LatchAccountBase.DailyLimitExceeded.selector, 0.6 ether, 0.4 ether));
        acct.executeWithProof(calls, DEADLINE, proof);
    }

    // ------------------------------------------------------------------ switch

    function test_proofsDisabled_reverts() public {
        _execSig(one(address(acct), 0, abi.encodeCall(LatchZKAccount.setProofsEnabled, (false))));
        LatchAccountBase.Call[] memory calls = one(address(target), 0, abi.encodeCall(MockTarget.store, (1)));
        bytes memory proof = _proof(pk, calls);
        vm.expectRevert(LatchZKAccount.ProofsDisabled.selector);
        acct.executeWithProof(calls, DEADLINE, proof);
        // and back on, by the owner
        _execSig(one(address(acct), 0, abi.encodeCall(LatchZKAccount.setProofsEnabled, (true))));
        _execProof(calls);
        assertEq(target.stored(), 1);
    }

    function test_setProofsEnabled_onlySelf() public {
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.setProofsEnabled(false);
        vm.prank(guardian);
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.setProofsEnabled(true);
    }

    function test_guardianCanOnlyDisable() public {
        vm.prank(bob);
        vm.expectRevert(LatchZKAccount.OnlySelfOrGuardian.selector);
        acct.disableProofs();

        vm.expectEmit(true, true, false, true, address(acct));
        emit ProofsEnabledChanged(false, guardian);
        vm.prank(guardian);
        acct.disableProofs();
        assertFalse(acct.proofsEnabled());

        vm.prank(guardian);
        vm.expectRevert(LatchAccountBase.OnlySelf.selector);
        acct.setProofsEnabled(true);
    }

    function test_disableProofs_viaSelfCall() public {
        _execSig(one(address(acct), 0, abi.encodeCall(LatchZKAccount.disableProofs, ())));
        assertFalse(acct.proofsEnabled());
    }

    function test_disableProofs_noGuardianNoOutsider() public {
        LatchZKAccount solo = LatchZKAccount(payable(factory.create(pk, address(0), 0, 0, true, bytes32(uint256(5)))));
        vm.expectRevert(LatchZKAccount.OnlySelfOrGuardian.selector);
        solo.disableProofs();
        vm.prank(address(0));
        vm.expectRevert(LatchZKAccount.OnlySelfOrGuardian.selector);
        solo.disableProofs();
    }

    function test_createdWithProofsOff() public {
        LatchZKAccount off = LatchZKAccount(payable(factory.create(pk, guardian, 3 days, 0, false, bytes32(0))));
        assertTrue(address(off) != address(acct));
        assertFalse(off.proofsEnabled());
    }

    // ------------------------------------------------------------------ key changes

    function test_rotateKey_killsProofsForOldKey() public {
        bytes memory pk2 = fakePk(2);
        LatchAccountBase.Call[] memory calls = one(address(target), 0, abi.encodeCall(MockTarget.store, (3)));
        _execProof(one(address(acct), 0, abi.encodeCall(LatchZKAccount.rotateKey, (pk2))));
        assertEq(acct.keyHash(), keccak256(pk2));
        bytes memory oldProof = _proof(pk, calls);
        vm.expectRevert(LatchAccountBase.InvalidSignature.selector);
        acct.executeWithProof(calls, DEADLINE, oldProof);
        bytes memory newProof = _proof(pk2, calls);
        acct.executeWithProof(calls, DEADLINE, newProof);
        assertEq(target.stored(), 3);
    }

    function test_recovery_installsKeyForBothPaths() public {
        bytes memory pk2 = fakePk(3);
        vm.prank(guardian);
        acct.initiateRecovery(pk2);
        vm.warp(block.timestamp + 3 days);
        acct.executeRecovery();
        assertEq(acct.keyHash(), keccak256(pk2));
        LatchAccountBase.Call[] memory calls = one(address(target), 0, abi.encodeCall(MockTarget.store, (8)));
        bytes memory proof = _proof(pk2, calls);
        acct.executeWithProof(calls, DEADLINE, proof);
        assertEq(target.stored(), 8);
    }

    // ------------------------------------------------------------------ ERC-1271

    function test_erc1271_signatureAndProof() public {
        bytes32 h = keccak256("message");
        bytes32 d = acct.erc1271Digest(h);
        bytes memory sig = mldsa.sign(pk, d);
        bytes memory proof = sp1.prove(VKEY, keccak256(pk), d);
        assertEq(acct.isValidSignature(h, sig), bytes4(0x1626ba7e));
        assertEq(acct.isValidSignature(h, proof), bytes4(0x1626ba7e));
        assertEq(acct.isValidSignature(keccak256("other"), proof), bytes4(0xffffffff));
        assertEq(acct.isValidSignature(keccak256("other"), sig), bytes4(0xffffffff));

        vm.prank(guardian);
        acct.disableProofs();
        assertEq(acct.isValidSignature(h, proof), bytes4(0xffffffff));
        assertEq(acct.isValidSignature(h, sig), bytes4(0x1626ba7e));
    }

    /// @dev An ML-DSA-length blob is never sent to the proof verifier, and a proof is never read as a signature.
    function test_erc1271_noCrossInterpretation() public view {
        bytes32 h = keccak256("message");
        bytes32 d = acct.erc1271Digest(h);
        bytes memory proof = sp1.prove(VKEY, keccak256(pk), d);
        bytes memory padded = new bytes(2420);
        for (uint256 i; i < proof.length; i++) {
            padded[i] = proof[i];
        }
        assertEq(acct.isValidSignature(h, padded), bytes4(0xffffffff));
    }

    // ------------------------------------------------------------------ factory

    function test_factory_predictAndIdempotent() public {
        address predicted = factory.predict(pk, guardian, 3 days, 0, true, bytes32(0));
        assertEq(predicted, address(acct));
        assertTrue(factory.isDeployed(address(acct)));
        assertEq(factory.create(pk, guardian, 3 days, 0, true, bytes32(0)), address(acct));
        assertTrue(factory.predict(pk, guardian, 3 days, 0, false, bytes32(0)) != predicted);
        assertEq(address(factory.proofVerifier()), address(pv));
        assertEq(address(factory.mldsaVerifier()), address(mldsa));
    }

    function test_relayerGasGriefing_validProofStillNeedsEnoughGas() public {
        LatchAccountBase.Call[] memory calls = one(address(target), 0, abi.encodeCall(MockTarget.store, (1)));
        bytes memory proof = _proof(pk, calls);
        // Too little gas: the call reverts as a whole, so the nonce is not burned.
        (bool ok,) = address(acct).call{gas: 30_000}(abi.encodeCall(LatchZKAccount.executeWithProof, (calls, DEADLINE, proof)));
        assertFalse(ok);
        assertEq(acct.nonce(), 0);
        acct.executeWithProof(calls, DEADLINE, proof);
        assertEq(acct.nonce(), 1);
    }
}
