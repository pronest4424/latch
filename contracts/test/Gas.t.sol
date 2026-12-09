// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "./utils/LatchTestBase.sol";
import {MockTarget, MockOwnable} from "./utils/Mocks.sol";
import {MLDSA44Verifier} from "../src/verifiers/MLDSA44Verifier.sol";
import {SLHDSASha2128sVerifier} from "../src/verifiers/SLHDSASha2128sVerifier.sol";
import {IMLDSA44Verifier, ISLHDSAVerifier} from "../src/interfaces/IVerifiers.sol";
import {LatchAccount} from "../src/LatchAccount.sol";
import {LatchAccountBase} from "../src/LatchAccountBase.sol";
import {LatchHybridAccount} from "../src/LatchHybridAccount.sol";
import {LatchController} from "../src/LatchController.sol";
import {LatchAccountFactory} from "../src/LatchAccountFactory.sol";
import {LatchHybridFactory} from "../src/LatchHybridFactory.sol";
import {LatchControllerFactory} from "../src/LatchControllerFactory.sol";

/// @notice Gas numbers for the README (execution gas measured with gasleft(); excludes the 21k base fee and
///         calldata). Run: forge test --mc GasBench -vv
contract GasBench is LatchTestBase {
    string sc;
    string mj;
    string sj;

    function setUp() public {
        sc = vm.readFile("test/fixtures/scenarios.json");
        mj = vm.readFile("test/fixtures/mldsa44.json");
        sj = vm.readFile("test/fixtures/slhdsa128s.json");
        vm.warp(1_800_000_000);
    }

    function _log(string memory k, uint256 g) internal {
        emit log_named_uint(k, g);
    }

    MLDSA44Verifier mv;
    SLHDSASha2128sVerifier sv;
    LatchAccountFactory af;
    LatchHybridFactory hf;
    LatchControllerFactory cf;

    function test_gasTable() public {
        _deploys();
        _verifiers();
        _creates();
        _account();
        _hybrid();
        _controller();
    }

    function _deploys() internal {
        uint256 g;
        g = gasleft();
        mv = new MLDSA44Verifier();
        _log("deploy MLDSA44Verifier", g - gasleft());
        g = gasleft();
        sv = new SLHDSASha2128sVerifier();
        _log("deploy SLHDSASha2128sVerifier", g - gasleft());
        g = gasleft();
        af = new LatchAccountFactory(IMLDSA44Verifier(address(mv)));
        _log("deploy LatchAccountFactory (+implementation)", g - gasleft());
        g = gasleft();
        hf = new LatchHybridFactory(IMLDSA44Verifier(address(mv)), ISLHDSAVerifier(address(sv)));
        _log("deploy LatchHybridFactory (+implementation)", g - gasleft());
        g = gasleft();
        cf = new LatchControllerFactory(IMLDSA44Verifier(address(mv)));
        _log("deploy LatchControllerFactory (+implementation)", g - gasleft());
    }

    function _verifiers() internal {
        uint256 g;
        bytes memory pk = vm.parseJsonBytes(mj, ".cases[0].pk");
        bytes memory m = vm.parseJsonBytes(mj, ".cases[0].msg");
        bytes memory c = vm.parseJsonBytes(mj, ".cases[0].ctx");
        bytes memory s = vm.parseJsonBytes(mj, ".cases[0].sig");
        g = gasleft();
        assertTrue(mv.verify(pk, m, c, s));
        _log("ML-DSA-44 verify (from pk)", g - gasleft());
        g = gasleft();
        bytes memory ek = mv.expandKey(pk);
        _log("ML-DSA-44 expandKey", g - gasleft());
        g = gasleft();
        assertTrue(mv.verifyExpanded(ek, m, c, s));
        _log("ML-DSA-44 verifyExpanded", g - gasleft());
        bytes memory spk = vm.parseJsonBytes(sj, ".cases[0].pk");
        bytes memory sm = vm.parseJsonBytes(sj, ".cases[0].msg");
        bytes memory scx = vm.parseJsonBytes(sj, ".cases[0].ctx");
        bytes memory ss = vm.parseJsonBytes(sj, ".cases[0].sig");
        g = gasleft();
        assertTrue(sv.verify(spk, sm, scx, ss));
        _log("SLH-DSA-SHA2-128s verify", g - gasleft());
    }

    function _creates() internal {
        uint256 g;
        bytes memory pk = vm.parseJsonBytes(mj, ".cases[0].pk");
        bytes memory spk = vm.parseJsonBytes(sj, ".cases[0].pk");
        g = gasleft();
        af.create(pk, address(0), 0, 0, bytes32(0));
        _log("LatchAccountFactory.create", g - gasleft());
        g = gasleft();
        hf.create(pk, bytes32(spk), address(0), 0, 0, bytes32(0));
        _log("LatchHybridFactory.create", g - gasleft());
        g = gasleft();
        cf.create(pk, 1 days, bytes32(0));
        _log("LatchControllerFactory.create", g - gasleft());
    }

    function _account() internal {
        uint256 g;
        LatchAccount impl = LatchAccount(payable(af.implementation()));
        address at = vm.parseJsonAddress(sc, ".account.account");
        vm.etch(at, proxyRuntime(address(impl)));
        LatchAccount acct = LatchAccount(payable(at));
        acct.initialize(vm.parseJsonBytes(sc, ".account.pk1"), address(0), 0, 0);
        vm.deal(at, 10 ether);
        MockTarget t = new MockTarget();
        vm.etch(vm.parseJsonAddress(sc, ".account.target"), address(t).code);
        LatchAccountBase.Call[] memory calls = new LatchAccountBase.Call[](2);
        calls[0] = LatchAccountBase.Call(vm.parseJsonAddress(sc, ".account.beef"), 1 ether, "");
        calls[1] = LatchAccountBase.Call(
            vm.parseJsonAddress(sc, ".account.target"), 0, vm.parseJsonBytes(sc, ".account.step0.calls[1].data")
        );
        bytes memory sig = vm.parseJsonBytes(sc, ".account.step0.sig");
        g = gasleft();
        acct.execute(calls, 2_000_000_000, sig);
        _log("LatchAccount.execute (transfer + call)", g - gasleft());
        bytes32 h = vm.parseJsonBytes32(sc, ".account.erc1271.hash");
        bytes memory s1271 = vm.parseJsonBytes(sc, ".account.erc1271.sig");
        g = gasleft();
        acct.isValidSignature(h, s1271);
        _log("LatchAccount.isValidSignature", g - gasleft());
    }

    function _hybrid() internal {
        uint256 g;
        LatchHybridAccount himpl = LatchHybridAccount(payable(hf.implementation()));
        address hat = vm.parseJsonAddress(sc, ".hybrid.account");
        vm.etch(hat, proxyRuntime(address(himpl)));
        LatchHybridAccount hacct = LatchHybridAccount(payable(hat));
        hacct.initialize(
            vm.parseJsonBytes(sc, ".hybrid.mldsaPk"), vm.parseJsonBytes32(sc, ".hybrid.slhPk"), address(0), 0, 0
        );
        vm.deal(hat, 1 ether);
        LatchAccountBase.Call[] memory hc = new LatchAccountBase.Call[](1);
        hc[0] = LatchAccountBase.Call(vm.parseJsonAddress(sc, ".account.beef"), 0.5 ether, "");
        bytes memory hms = vm.parseJsonBytes(sc, ".hybrid.step0.mldsaSig");
        bytes memory hss = vm.parseJsonBytes(sc, ".hybrid.step0.slhSig");
        g = gasleft();
        hacct.execute(hc, 2_000_000_000, hms, hss);
        _log("LatchHybridAccount.execute (transfer)", g - gasleft());
    }

    function _controller() internal {
        uint256 g;
        LatchController cimpl = LatchController(payable(cf.implementation()));
        address cat = vm.parseJsonAddress(sc, ".controller.controller");
        vm.etch(cat, proxyRuntime(address(cimpl)));
        LatchController ctl = LatchController(payable(cat));
        ctl.initialize(vm.parseJsonBytes(sc, ".controller.pk"), 1 days);
        MockOwnable o = new MockOwnable(cat);
        address own = vm.parseJsonAddress(sc, ".controller.ownable");
        vm.etch(own, address(o).code);
        vm.store(own, bytes32(0), bytes32(uint256(uint160(cat))));
        bytes memory dA = vm.parseJsonBytes(sc, ".controller.opA.data");
        bytes32 sA = vm.parseJsonBytes32(sc, ".controller.opA.salt");
        bytes memory sigA = vm.parseJsonBytes(sc, ".controller.opA.sig");
        g = gasleft();
        ctl.queue(own, 0, dA, sA, sigA);
        _log("LatchController.queue", g - gasleft());
        ctl.queue(
            own,
            0,
            vm.parseJsonBytes(sc, ".controller.opB.data"),
            vm.parseJsonBytes32(sc, ".controller.opB.salt"),
            vm.parseJsonBytes(sc, ".controller.opB.sig")
        );
        bytes32 idB = vm.parseJsonBytes32(sc, ".controller.opB.opId");
        bytes memory sigC = vm.parseJsonBytes(sc, ".controller.cancelB.sig");
        g = gasleft();
        ctl.cancel(idB, sigC);
        _log("LatchController.cancel", g - gasleft());
        vm.warp(block.timestamp + 1 days);
        g = gasleft();
        ctl.execute(own, 0, dA, sA);
        _log("LatchController.execute (setValue)", g - gasleft());
    }
}
