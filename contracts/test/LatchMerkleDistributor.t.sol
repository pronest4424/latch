// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {LatchMerkleDistributor} from "../src/rewards/LatchMerkleDistributor.sol";

/// @dev Plain ERC-20 that returns bool (like USDG).
contract MockERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external virtual returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external virtual returns (bool) {
        _spend(from, amount);
        _move(from, to, amount);
        return true;
    }

    function _spend(address from, uint256 amount) internal {
        uint256 a = allowance[from][msg.sender];
        require(a >= amount, "allowance");
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amount;
    }

    function _move(address from, address to, uint256 amount) internal {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

/// @dev USDT-style token: transfer and transferFrom return nothing.
contract MockERC20NoBool {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external {
        allowance[msg.sender][spender] = amount;
    }

    function transfer(address to, uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }

    function transferFrom(address from, address to, uint256 amount) external {
        require(allowance[from][msg.sender] >= amount && balanceOf[from] >= amount, "funds");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

/// @dev Returns false instead of reverting on transfer.
contract MockERC20ReturnsFalse is MockERC20 {
    function transfer(address, uint256) external pure override returns (bool) {
        return false;
    }
}

/// @dev Takes a 1% fee on transferFrom.
contract MockERC20Fee is MockERC20 {
    function transferFrom(address from, address to, uint256 amount) external override returns (bool) {
        _spend(from, amount);
        uint256 fee = amount / 100;
        _move(from, address(0xFEE), fee);
        _move(from, to, amount - fee);
        return true;
    }
}

/// @dev OpenZeppelin StandardMerkleTree (types address, uint256) in Solidity, the same algorithm as
///      scripts/rewards/merkle.ts: double-hashed leaves sorted by hash, tree array of 2n-1 nodes with the leaves at
///      the end in reverse order, sorted-pair keccak for inner nodes.
library TestTree {
    function leaf(address account, uint256 amount) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(account, amount))));
    }

    function hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }

    /// @return root   The tree root.
    /// @return proofs proofs[i] is the proof of (accounts[i], amounts[i]).
    function build(address[] memory accounts, uint256[] memory amounts)
        internal
        pure
        returns (bytes32 root, bytes32[][] memory proofs)
    {
        uint256 n = accounts.length;
        require(n > 0 && n == amounts.length, "tree input");
        bytes32[] memory hashes = new bytes32[](n);
        uint256[] memory order = new uint256[](n);
        for (uint256 i; i < n; i++) {
            hashes[i] = leaf(accounts[i], amounts[i]);
            order[i] = i;
        }
        // insertion sort of leaf indices by hash
        for (uint256 i = 1; i < n; i++) {
            uint256 cur = order[i];
            uint256 j = i;
            while (j > 0 && hashes[order[j - 1]] > hashes[cur]) {
                order[j] = order[j - 1];
                j--;
            }
            order[j] = cur;
        }
        bytes32[] memory tree = new bytes32[](2 * n - 1);
        uint256[] memory treeIndex = new uint256[](n);
        for (uint256 k; k < n; k++) {
            uint256 idx = tree.length - 1 - k;
            tree[idx] = hashes[order[k]];
            treeIndex[order[k]] = idx;
        }
        for (uint256 i = tree.length - n; i > 0; i--) {
            tree[i - 1] = hashPair(tree[2 * (i - 1) + 1], tree[2 * (i - 1) + 2]);
        }
        root = tree[0];
        proofs = new bytes32[][](n);
        for (uint256 a; a < n; a++) {
            uint256 depth;
            for (uint256 i = treeIndex[a]; i > 0; i = (i - 1) / 2) {
                depth++;
            }
            bytes32[] memory p = new bytes32[](depth);
            uint256 i = treeIndex[a];
            for (uint256 d; d < depth; d++) {
                p[d] = tree[i % 2 == 1 ? i + 1 : i - 1];
                i = (i - 1) / 2;
            }
            proofs[a] = p;
        }
    }
}

contract LatchMerkleDistributorTest is Test {
    event WeekPublished(uint256 indexed week, bytes32 root, uint256 total, uint256 sweepAfter);
    event Claimed(uint256 indexed week, address indexed account, uint256 amount, address sender);
    event Swept(uint256 indexed week, uint256 amount);

    uint256 constant WINDOW = 90 days;
    uint256 constant WEEK = 1;

    MockERC20 token;
    LatchMerkleDistributor dist;
    address owner = makeAddr("owner");
    address sweepTo = makeAddr("revenue");
    address stranger = makeAddr("stranger");

    address[] accounts;
    uint256[] amounts;
    bytes32 root;
    bytes32[][] proofs;
    uint256 total;

    function setUp() public {
        vm.warp(1_800_000_000);
        token = new MockERC20();
        dist = new LatchMerkleDistributor(address(token), owner, sweepTo, WINDOW);
        token.mint(owner, 1e15);
        vm.prank(owner);
        token.approve(address(dist), type(uint256).max);

        accounts = [makeAddr("alice"), makeAddr("bob"), makeAddr("carol"), makeAddr("dave"), makeAddr("erin")];
        amounts = [uint256(1_000_000), 2_500_000, 333_333, 7, 12_345_678];
        (root, proofs) = TestTree.build(accounts, amounts);
        for (uint256 i; i < amounts.length; i++) {
            total += amounts[i];
        }
    }

    function _publish() internal {
        vm.prank(owner);
        dist.publishWeek(WEEK, root, total);
    }

    // ---------------------------------------------------------------- constructor

    function test_constructor_setsImmutables() public view {
        assertEq(dist.token(), address(token));
        assertEq(dist.owner(), owner);
        assertEq(dist.sweepTo(), sweepTo);
        assertEq(dist.claimWindow(), WINDOW);
    }

    function test_constructor_rejectsBadArgs() public {
        vm.expectRevert(LatchMerkleDistributor.ZeroAddress.selector);
        new LatchMerkleDistributor(address(0), owner, sweepTo, WINDOW);
        vm.expectRevert(LatchMerkleDistributor.ZeroAddress.selector);
        new LatchMerkleDistributor(address(token), address(0), sweepTo, WINDOW);
        vm.expectRevert(LatchMerkleDistributor.ZeroAddress.selector);
        new LatchMerkleDistributor(address(token), owner, address(0), WINDOW);
        vm.expectRevert(LatchMerkleDistributor.NotAContract.selector);
        new LatchMerkleDistributor(makeAddr("eoa"), owner, sweepTo, WINDOW);
        vm.expectRevert(LatchMerkleDistributor.BadClaimWindow.selector);
        new LatchMerkleDistributor(address(token), owner, sweepTo, 1 days - 1);
        vm.expectRevert(LatchMerkleDistributor.BadClaimWindow.selector);
        new LatchMerkleDistributor(address(token), owner, sweepTo, 365 days + 1);
        new LatchMerkleDistributor(address(token), owner, sweepTo, 1 days);
        new LatchMerkleDistributor(address(token), owner, sweepTo, 365 days);
    }

    // ---------------------------------------------------------------- publishWeek

    function test_publish_pullsExactFunding() public {
        uint256 ownerBefore = token.balanceOf(owner);
        vm.expectEmit(address(dist));
        emit WeekPublished(WEEK, root, total, block.timestamp + WINDOW);
        _publish();
        assertEq(token.balanceOf(address(dist)), total);
        assertEq(token.balanceOf(owner), ownerBefore - total);
        (bytes32 r, uint256 t, uint256 rem, uint256 sweepAfter, bool swept) = dist.weekInfo(WEEK);
        assertEq(r, root);
        assertEq(t, total);
        assertEq(rem, total);
        assertEq(sweepAfter, block.timestamp + WINDOW);
        assertFalse(swept);
    }

    function test_publish_onlyOwner() public {
        vm.prank(stranger);
        vm.expectRevert(LatchMerkleDistributor.NotOwner.selector);
        dist.publishWeek(WEEK, root, total);
    }

    function test_publish_twiceReverts() public {
        _publish();
        vm.prank(owner);
        vm.expectRevert(LatchMerkleDistributor.WeekExists.selector);
        dist.publishWeek(WEEK, keccak256("other"), 1);
    }

    function test_publish_rejectsZeroRootAndTotal() public {
        vm.startPrank(owner);
        vm.expectRevert(LatchMerkleDistributor.ZeroRoot.selector);
        dist.publishWeek(WEEK, bytes32(0), total);
        vm.expectRevert(LatchMerkleDistributor.ZeroTotal.selector);
        dist.publishWeek(WEEK, root, 0);
        vm.expectRevert(LatchMerkleDistributor.TotalTooLarge.selector);
        dist.publishWeek(WEEK, root, uint256(type(uint128).max) + 1);
        vm.stopPrank();
    }

    function test_publish_withoutAllowanceReverts() public {
        vm.prank(owner);
        token.approve(address(dist), total - 1);
        vm.prank(owner);
        vm.expectRevert(LatchMerkleDistributor.TransferFailed.selector);
        dist.publishWeek(WEEK, root, total);
        (bytes32 r,,,,) = dist.weekInfo(WEEK);
        assertEq(r, bytes32(0), "nothing recorded");
    }

    function test_publish_feeOnTransferTokenReverts() public {
        MockERC20Fee fee = new MockERC20Fee();
        LatchMerkleDistributor d = new LatchMerkleDistributor(address(fee), owner, sweepTo, WINDOW);
        fee.mint(owner, total);
        vm.startPrank(owner);
        fee.approve(address(d), total);
        vm.expectRevert(LatchMerkleDistributor.FundingMismatch.selector);
        d.publishWeek(WEEK, root, total);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- claim

    function test_claim_valid() public {
        _publish();
        vm.expectEmit(address(dist));
        emit Claimed(WEEK, accounts[0], amounts[0], accounts[0]);
        vm.prank(accounts[0]);
        dist.claim(WEEK, accounts[0], amounts[0], proofs[0]);
        assertEq(token.balanceOf(accounts[0]), amounts[0]);
        assertTrue(dist.isClaimed(WEEK, accounts[0]));
        assertFalse(dist.isClaimed(WEEK, accounts[1]));
        (,, uint256 rem,,) = dist.weekInfo(WEEK);
        assertEq(rem, total - amounts[0]);
    }

    function test_claim_allAccountsEmptiesWeek() public {
        _publish();
        for (uint256 i; i < accounts.length; i++) {
            dist.claim(WEEK, accounts[i], amounts[i], proofs[i]);
            assertEq(token.balanceOf(accounts[i]), amounts[i]);
        }
        (,, uint256 rem,,) = dist.weekInfo(WEEK);
        assertEq(rem, 0);
        assertEq(token.balanceOf(address(dist)), 0);
    }

    function test_claim_doubleReverts() public {
        _publish();
        dist.claim(WEEK, accounts[1], amounts[1], proofs[1]);
        vm.expectRevert(LatchMerkleDistributor.AlreadyClaimed.selector);
        dist.claim(WEEK, accounts[1], amounts[1], proofs[1]);
    }

    function test_claim_wrongProofReverts() public {
        _publish();
        vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
        dist.claim(WEEK, accounts[0], amounts[0], proofs[1]);
        bytes32[] memory p = proofs[0];
        p[0] = bytes32(uint256(p[0]) ^ 1);
        vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
        dist.claim(WEEK, accounts[0], amounts[0], p);
        vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
        dist.claim(WEEK, accounts[0], amounts[0], new bytes32[](0));
    }

    function test_claim_wrongAmountReverts() public {
        _publish();
        vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
        dist.claim(WEEK, accounts[0], amounts[0] + 1, proofs[0]);
        vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
        dist.claim(WEEK, accounts[0], amounts[0] - 1, proofs[0]);
    }

    function test_claim_wrongAccountReverts() public {
        _publish();
        vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
        dist.claim(WEEK, stranger, amounts[0], proofs[0]);
        vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
        dist.claim(WEEK, accounts[1], amounts[0], proofs[0]);
    }

    function test_claim_unpublishedWeekReverts() public {
        vm.expectRevert(LatchMerkleDistributor.UnknownWeek.selector);
        dist.claim(WEEK, accounts[0], amounts[0], proofs[0]);
        _publish();
        vm.expectRevert(LatchMerkleDistributor.UnknownWeek.selector);
        dist.claim(WEEK + 1, accounts[0], amounts[0], proofs[0]);
    }

    function test_claim_proofOfOtherWeekReverts() public {
        _publish();
        address[] memory a2 = new address[](2);
        uint256[] memory m2 = new uint256[](2);
        (a2[0], a2[1], m2[0], m2[1]) = (accounts[0], stranger, 5, 6);
        (bytes32 root2, bytes32[][] memory p2) = TestTree.build(a2, m2);
        vm.prank(owner);
        dist.publishWeek(WEEK + 1, root2, 11);
        vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
        dist.claim(WEEK + 1, accounts[0], amounts[0], proofs[0]);
        vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
        dist.claim(WEEK, accounts[0], 5, p2[0]);
        // the same account claims in both weeks independently
        dist.claim(WEEK, accounts[0], amounts[0], proofs[0]);
        dist.claim(WEEK + 1, accounts[0], 5, p2[0]);
        assertEq(token.balanceOf(accounts[0]), amounts[0] + 5);
    }

    function test_claim_byThirdPartyPaysAccount() public {
        _publish();
        vm.expectEmit(address(dist));
        emit Claimed(WEEK, accounts[4], amounts[4], stranger);
        vm.prank(stranger);
        dist.claim(WEEK, accounts[4], amounts[4], proofs[4]);
        assertEq(token.balanceOf(accounts[4]), amounts[4]);
        assertEq(token.balanceOf(stranger), 0);
    }

    function test_claim_afterWindowBeforeSweepStillWorks() public {
        _publish();
        vm.warp(block.timestamp + WINDOW + 30 days);
        dist.claim(WEEK, accounts[2], amounts[2], proofs[2]);
        assertEq(token.balanceOf(accounts[2]), amounts[2]);
    }

    /// A tree whose amounts add up to more than its week's total cannot reach into other weeks' funds.
    function test_claim_cannotExceedWeekTotal() public {
        _publish(); // week 1 funds sit in the contract
        address[] memory a2 = new address[](2);
        uint256[] memory m2 = new uint256[](2);
        (a2[0], a2[1], m2[0], m2[1]) = (stranger, accounts[0], 900, 200);
        (bytes32 root2, bytes32[][] memory p2) = TestTree.build(a2, m2);
        vm.prank(owner);
        dist.publishWeek(2, root2, 1000); // under-funded by 100
        dist.claim(2, stranger, 900, p2[0]);
        vm.expectRevert(LatchMerkleDistributor.ExceedsWeekRemaining.selector);
        dist.claim(2, accounts[0], 200, p2[1]);
        assertEq(token.balanceOf(address(dist)), total + 100, "week 1 untouched");
    }

    // ---------------------------------------------------------------- sweep

    function test_sweep_beforeTimeReverts() public {
        _publish();
        vm.warp(block.timestamp + WINDOW - 1);
        vm.expectRevert(LatchMerkleDistributor.SweepTooEarly.selector);
        dist.sweep(WEEK);
    }

    function test_sweep_unknownWeekReverts() public {
        vm.expectRevert(LatchMerkleDistributor.UnknownWeek.selector);
        dist.sweep(WEEK);
    }

    function test_sweep_afterTimeSendsRemainingAndBlocksClaims() public {
        _publish();
        dist.claim(WEEK, accounts[0], amounts[0], proofs[0]);
        uint256 rest = total - amounts[0];
        vm.warp(block.timestamp + WINDOW);
        vm.expectEmit(address(dist));
        emit Swept(WEEK, rest);
        vm.prank(stranger);
        dist.sweep(WEEK);
        assertEq(token.balanceOf(sweepTo), rest);
        assertEq(token.balanceOf(address(dist)), 0);
        (,, uint256 rem,, bool swept) = dist.weekInfo(WEEK);
        assertEq(rem, 0);
        assertTrue(swept);

        vm.expectRevert(LatchMerkleDistributor.WeekSwept.selector);
        dist.claim(WEEK, accounts[1], amounts[1], proofs[1]);
        vm.expectRevert(LatchMerkleDistributor.WeekSwept.selector);
        dist.sweep(WEEK);
    }

    function test_sweep_onlyTakesItsOwnWeek() public {
        _publish();
        vm.warp(block.timestamp + 10 days);
        address[] memory a2 = new address[](1);
        uint256[] memory m2 = new uint256[](1);
        (a2[0], m2[0]) = (stranger, 4242);
        (bytes32 root2,) = TestTree.build(a2, m2);
        vm.prank(owner);
        dist.publishWeek(2, root2, 4242);
        vm.warp(block.timestamp + WINDOW - 10 days);
        dist.sweep(WEEK);
        assertEq(token.balanceOf(sweepTo), total);
        assertEq(token.balanceOf(address(dist)), 4242);
        vm.expectRevert(LatchMerkleDistributor.SweepTooEarly.selector);
        dist.sweep(2);
        // single-leaf tree: empty proof
        dist.claim(2, stranger, 4242, new bytes32[](0));
        assertEq(token.balanceOf(stranger), 4242);
    }

    function test_sweep_fullyClaimedWeek() public {
        _publish();
        for (uint256 i; i < accounts.length; i++) {
            dist.claim(WEEK, accounts[i], amounts[i], proofs[i]);
        }
        vm.warp(block.timestamp + WINDOW);
        dist.sweep(WEEK);
        assertEq(token.balanceOf(sweepTo), 0);
        (,,,, bool swept) = dist.weekInfo(WEEK);
        assertTrue(swept);
    }

    // ---------------------------------------------------------------- token variants

    function test_noBoolToken_fullFlow() public {
        MockERC20NoBool t = new MockERC20NoBool();
        LatchMerkleDistributor d = new LatchMerkleDistributor(address(t), owner, sweepTo, WINDOW);
        t.mint(owner, total);
        vm.startPrank(owner);
        t.approve(address(d), total);
        d.publishWeek(WEEK, root, total);
        vm.stopPrank();
        assertEq(t.balanceOf(address(d)), total);
        d.claim(WEEK, accounts[3], amounts[3], proofs[3]);
        assertEq(t.balanceOf(accounts[3]), amounts[3]);
        vm.warp(block.timestamp + WINDOW);
        d.sweep(WEEK);
        assertEq(t.balanceOf(sweepTo), total - amounts[3]);
    }

    function test_noBoolToken_failedPullReverts() public {
        MockERC20NoBool t = new MockERC20NoBool();
        LatchMerkleDistributor d = new LatchMerkleDistributor(address(t), owner, sweepTo, WINDOW);
        vm.prank(owner);
        vm.expectRevert(LatchMerkleDistributor.TransferFailed.selector);
        d.publishWeek(WEEK, root, total); // no balance, no allowance
    }

    function test_falseReturningTokenReverts() public {
        MockERC20ReturnsFalse t = new MockERC20ReturnsFalse();
        LatchMerkleDistributor d = new LatchMerkleDistributor(address(t), owner, sweepTo, WINDOW);
        t.mint(owner, total);
        vm.startPrank(owner);
        t.approve(address(d), total);
        d.publishWeek(WEEK, root, total);
        vm.stopPrank();
        vm.expectRevert(LatchMerkleDistributor.TransferFailed.selector);
        d.claim(WEEK, accounts[0], amounts[0], proofs[0]);
        assertFalse(d.isClaimed(WEEK, accounts[0]), "rolled back");
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_claimsOfRandomTree(uint256 seed, uint8 size) public {
        uint256 n = bound(size, 1, 24);
        address[] memory a = new address[](n);
        uint256[] memory m = new uint256[](n);
        uint256 sum;
        for (uint256 i; i < n; i++) {
            // distinct accounts: index in the low bits, randomness above
            a[i] = address(uint160(uint256(keccak256(abi.encode(seed, i))) << 8 | (i + 1)));
            m[i] = bound(uint256(keccak256(abi.encode(seed, i, "amount"))), 1, 1e18);
            sum += m[i];
        }
        (bytes32 r, bytes32[][] memory p) = TestTree.build(a, m);
        uint256 week = seed % 1000;
        token.mint(owner, sum);
        vm.prank(owner);
        dist.publishWeek(week, r, sum);

        // claim in a seed-dependent order, each one also tried with a wrong amount
        uint256 start = seed % n;
        for (uint256 k; k < n; k++) {
            uint256 i = (start + k) % n;
            vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
            dist.claim(week, a[i], m[i] + 1, p[i]);
            dist.claim(week, a[i], m[i], p[i]);
            assertEq(token.balanceOf(a[i]), m[i]);
        }
        (,, uint256 rem,,) = dist.weekInfo(week);
        assertEq(rem, 0);
        assertEq(token.balanceOf(address(dist)), 0);
    }

    // ---------------------------------------------------------------- fixture from scripts/rewards/build-merkle.ts

    /// The week file written by the TypeScript builder: its root matches the Solidity tree of the same
    /// allocations, and every proof in it claims on-chain.
    function test_fixture_fromTypeScriptBuilder() public {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/test/fixtures/rewards-week-fixture.json"));
        uint256 week = vm.parseJsonUint(json, ".week");
        bytes32 fRoot = vm.parseJsonBytes32(json, ".root");
        uint256 fTotal = vm.parseUint(vm.parseJsonString(json, ".total"));
        string[] memory keys = vm.parseJsonKeys(json, ".claims");
        assertEq(keys.length, 5);

        address[] memory a = new address[](keys.length);
        uint256[] memory m = new uint256[](keys.length);
        bytes32[][] memory p = new bytes32[][](keys.length);
        uint256 sum;
        for (uint256 i; i < keys.length; i++) {
            string memory base = string.concat(".claims.", keys[i]);
            a[i] = vm.parseAddress(keys[i]);
            m[i] = vm.parseUint(vm.parseJsonString(json, string.concat(base, ".amount")));
            p[i] = vm.parseJsonBytes32Array(json, string.concat(base, ".proof"));
            sum += m[i];
        }
        assertEq(sum, fTotal, "total = sum of claims");
        (bytes32 solRoot, bytes32[][] memory solProofs) = TestTree.build(a, m);
        assertEq(solRoot, fRoot, "TS root == Solidity root");

        vm.prank(owner);
        dist.publishWeek(week, fRoot, fTotal);
        for (uint256 i; i < keys.length; i++) {
            assertEq(keccak256(abi.encode(p[i])), keccak256(abi.encode(solProofs[i])), "TS proof == Solidity proof");
            vm.expectRevert(LatchMerkleDistributor.InvalidProof.selector);
            dist.claim(week, a[i], m[i] + 1, p[i]);
            dist.claim(week, a[i], m[i], p[i]);
            assertEq(token.balanceOf(a[i]), m[i]);
        }
        (,, uint256 rem,,) = dist.weekInfo(week);
        assertEq(rem, 0);
    }
}
