// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {LatchTestBase} from "../utils/LatchTestBase.sol";
import {MockMLDSAVerifier, MockPausable} from "../utils/Mocks.sol";
import {IMLDSA44Verifier} from "../../src/interfaces/IVerifiers.sol";
import {LatchControllerV2} from "../../src/LatchControllerV2.sol";
import {LatchControllerV2Factory} from "../../src/LatchControllerV2Factory.sol";

/// @dev A protocol contract run by the controller: holds ETH, can be paused, unpaused, drained, handed over and
///      upgraded by its owner. It records every function the controller calls on it.
contract DemoVault {
    address public owner;
    bool public paused;
    address public implementation;
    uint256 public nonPauseCalls;
    uint256 public pauseCalls;

    constructor(address owner_) payable {
        owner = owner_;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "owner");
        if (msg.sig == this.pause.selector) pauseCalls++;
        else nonPauseCalls++;
        _;
    }

    function pause() external onlyOwner {
        paused = true;
    }

    function unpause() external onlyOwner {
        paused = false;
    }

    function withdraw(address to, uint256 amount) external onlyOwner {
        payable(to).transfer(amount);
    }

    function setOwner(address o) external onlyOwner {
        owner = o;
    }

    function upgradeTo(address impl) external onlyOwner {
        implementation = impl;
    }

    receive() external payable {}
}

/// @dev The cold-key holder (it has the cold key, not the main key). It may sign anything with the cold key.
contract BreakGlassHandler is LatchTestBase {
    MockMLDSAVerifier public mock;
    LatchControllerV2 public ctl;
    DemoVault public vault;
    MockPausable public pausable;
    bytes internal coldPk;
    address internal thief = makeAddr("thief");

    uint256 public coldOnlyQueued;
    uint256 public coldExecuted;
    uint256 public pausesDone;
    uint256 public replayed;

    bytes internal lastBgSig;
    address internal lastBgTarget;
    uint256 internal saltCounter;

    constructor(MockMLDSAVerifier m, LatchControllerV2 c, DemoVault v, MockPausable p, bytes memory cold) {
        (mock, ctl, vault, pausable, coldPk) = (m, c, v, p, cold);
    }

    function _targets(uint256 i) internal view returns (address) {
        address[5] memory t = [address(vault), address(pausable), address(ctl), thief, address(mock)];
        return t[i % 5];
    }

    /// break-glass pause on anything, with a fresh, valid cold signature
    function breakGlass(uint256 i) external {
        address t = _targets(i);
        bytes memory sig = mock.sign(coldPk, ctl.breakGlassDigest(t));
        try ctl.breakGlassPause(t, sig) {
            pausesDone++;
        } catch {}
        (lastBgSig, lastBgTarget) = (sig, t);
    }

    function replayBreakGlass(uint256 i) external {
        if (lastBgSig.length == 0) return;
        try ctl.breakGlassPause(_targets(i), lastBgSig) {
            replayed++;
        } catch {}
    }

    /// the cold key signs a normal queue for a harmful change; queue must refuse it
    function coldQueue(uint8 kind, uint256 x) external {
        bytes memory data;
        address target = address(vault);
        kind = kind % 6;
        if (kind == 0) data = abi.encodeCall(DemoVault.withdraw, (thief, 1 ether));
        else if (kind == 1) data = abi.encodeCall(DemoVault.unpause, ());
        else if (kind == 2) data = abi.encodeCall(DemoVault.setOwner, (thief));
        else if (kind == 3) data = abi.encodeCall(DemoVault.upgradeTo, (thief));
        else {
            target = address(ctl);
            data = kind == 4
                ? abi.encodeWithSignature("rotateKey(bytes)", coldPk)
                : abi.encodeWithSignature("setDelay(uint64)", uint64(bound(x, 1 hours, 30 days)));
        }
        bytes32 salt = bytes32(++saltCounter);
        bytes memory sig = mock.sign(coldPk, ctl.opDigest(1, ctl.hashOp(target, 0, data, salt)));
        try ctl.queue(target, 0, data, salt, sig) {
            coldOnlyQueued++;
        } catch {}
        // and try to run it straight away (nothing should be queued)
        try ctl.execute(target, 0, data, salt) {
            coldExecuted++;
        } catch {}
    }

    function wait(uint256 s) external {
        vm.warp(block.timestamp + bound(s, 0, 3 days));
    }
}

/// @notice The break-glass cold key can pause and do nothing else: no unpause, no funds, no owner or upgrade change,
///         no change to the controller itself. The only selector it ever calls is pause() (0x8456cb59).
contract BreakGlassInvariantTest is LatchTestBase {
    BreakGlassHandler handler;
    LatchControllerV2 ctl;
    DemoVault vault;
    MockPausable pausable;
    bytes hotPk;
    bytes coldPk;

    function setUp() public {
        vm.warp(1_700_000_000);
        MockMLDSAVerifier mock = new MockMLDSAVerifier();
        LatchControllerV2Factory f = new LatchControllerV2Factory(IMLDSA44Verifier(address(mock)));
        hotPk = fakePk(1);
        coldPk = fakePk(99);
        ctl = LatchControllerV2(payable(f.create(hotPk, 1 days, bytes32(0))));
        vault = new DemoVault{value: 5 ether}(address(ctl));
        pausable = new MockPausable(address(ctl));
        vm.deal(address(ctl), 1 ether);

        // install the cold key the normal way: main key signs, wait the delay, execute
        bytes memory data = abi.encodeCall(LatchControllerV2.setColdKey, (coldPk));
        bytes32 id = ctl.hashOp(address(ctl), 0, data, bytes32(0));
        ctl.queue(address(ctl), 0, data, bytes32(0), mock.sign(hotPk, ctl.opDigest(1, id)));
        vm.warp(block.timestamp + 1 days);
        ctl.execute(address(ctl), 0, data, bytes32(0));
        require(ctl.coldKeyHash() == keccak256(coldPk), "setup");

        handler = new BreakGlassHandler(mock, ctl, vault, pausable, coldPk);
        targetContract(address(handler));
    }

    function invariant_coldKeyCannotQueueOrExecute() public view {
        assertEq(handler.coldOnlyQueued(), 0);
        assertEq(handler.coldExecuted(), 0);
    }

    function invariant_noFundsMove() public view {
        assertEq(address(vault).balance, 5 ether);
        assertEq(address(ctl).balance, 1 ether);
    }

    function invariant_onlyPauseIsEverCalled() public view {
        assertEq(vault.nonPauseCalls(), 0);
        assertEq(vault.owner(), address(ctl));
        assertEq(vault.implementation(), address(0));
    }

    function invariant_controllerUnchanged() public view {
        assertEq(ctl.keyHash(), keccak256(hotPk));
        assertEq(ctl.delay(), 1 days);
        assertEq(ctl.coldKeyHash(), keccak256(coldPk));
        assertEq(ctl.nonce(), 1); // only the setup queue
    }

    function invariant_eachPauseUsesItsOwnSignature() public view {
        // a used break-glass signature never passes again; each success advanced the nonce once
        assertEq(handler.replayed(), 0);
        assertEq(ctl.breakGlassNonce(), handler.pausesDone());
    }

    function invariant_pausedStaysPaused() public view {
        // once paused, nothing reachable by the cold key can unpause
        if (vault.pauseCalls() > 0) assertTrue(vault.paused());
    }
}
