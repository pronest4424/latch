// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MerkleProof} from "./MerkleProof.sol";

/// @title LatchMerkleDistributor
/// @notice Weekly payouts of Latch revenue to $LATCH holders. Each week the owner publishes a Merkle root of
///         (account, amount) pairs and, in the same call, pays in exactly the week's total. Anyone may then claim
///         for an account with its proof; the tokens always go to the account. After the claim window the week's
///         unclaimed rest can be swept, by anyone, to the public revenue wallet.
/// @dev    The Uniswap MerkleDistributor pattern, one root per week. Leaves use the OpenZeppelin StandardMerkleTree
///         encoding for the types ["address", "uint256"]:
///             leaf = keccak256(bytes.concat(keccak256(abi.encode(account, amount))))
///         and proofs are checked with OpenZeppelin's sorted-pair MerkleProof.
///
///         The contract holds the funds of several weeks at once, so every week keeps its own `remaining`: a claim
///         can never take more than what was paid in for its own week, even if a published tree were wrong.
///
///         No upgradeability and no admin functions beyond `publishWeek`: the owner can neither change a published
///         week nor take tokens out. `owner`, `sweepTo`, `token` and `claimWindow` are fixed at deployment.
///         Fee-on-transfer or rebasing tokens are not supported (publishing one reverts with `FundingMismatch`).
contract LatchMerkleDistributor {
    /// @dev Storage layout: claims read slot 0 (root) and read/write slot 1 (remaining, sweepAfter, swept);
    ///      `total` lives alone in slot 2 and is only read by the `weekInfo` view.
    struct Week {
        bytes32 root;
        uint128 remaining;
        uint64 sweepAfter;
        bool swept;
        uint128 total;
    }

    /// @notice Shortest and longest claim window the constructor accepts.
    uint256 public constant MIN_CLAIM_WINDOW = 1 days;
    uint256 public constant MAX_CLAIM_WINDOW = 365 days;

    /// @notice The ERC-20 paid out (USDG, 6 decimals, on Robinhood Chain).
    address public immutable token;
    /// @notice The only address that may publish weeks (a Latch controller or a multisig). Never changes.
    address public immutable owner;
    /// @notice Where unclaimed tokens of a week go after its claim window (the public revenue wallet).
    address public immutable sweepTo;
    /// @notice Seconds after publication during which a week cannot be swept.
    uint256 public immutable claimWindow;

    mapping(uint256 week => Week) private _weeks;
    mapping(uint256 week => mapping(address account => bool)) private _claimed;

    /// @notice A week's root was published and its `total` paid in.
    event WeekPublished(uint256 indexed week, bytes32 root, uint256 total, uint256 sweepAfter);
    /// @notice `amount` of `week` was paid to `account` (the claim was sent by `sender`).
    event Claimed(uint256 indexed week, address indexed account, uint256 amount, address sender);
    /// @notice The unclaimed rest of `week`, `amount`, was sent to `sweepTo`.
    event Swept(uint256 indexed week, uint256 amount);

    error ZeroAddress();
    error NotAContract();
    error BadClaimWindow();
    error NotOwner();
    error WeekExists();
    error ZeroRoot();
    error ZeroTotal();
    error TotalTooLarge();
    error FundingMismatch();
    error UnknownWeek();
    error WeekSwept();
    error AlreadyClaimed();
    error InvalidProof();
    error ExceedsWeekRemaining();
    error SweepTooEarly();
    error TransferFailed();

    /// @param token_       The ERC-20 to distribute; must be a contract.
    /// @param owner_       The publisher of weeks; fixed forever.
    /// @param sweepTo_     Receiver of unclaimed tokens after the window; fixed forever.
    /// @param claimWindow_ Seconds from publication until a week may be swept, within [1 day, 365 days].
    constructor(address token_, address owner_, address sweepTo_, uint256 claimWindow_) {
        if (token_ == address(0) || owner_ == address(0) || sweepTo_ == address(0)) revert ZeroAddress();
        if (token_.code.length == 0) revert NotAContract();
        if (claimWindow_ < MIN_CLAIM_WINDOW || claimWindow_ > MAX_CLAIM_WINDOW) revert BadClaimWindow();
        token = token_;
        owner = owner_;
        sweepTo = sweepTo_;
        claimWindow = claimWindow_;
    }

    /// @notice Publishes the Merkle root of `week` and pulls exactly `total` tokens from the caller, who must have
    ///         approved this contract for at least `total`.
    /// @dev    Only the owner. A week can be published once; `root` must be non-zero and `total` positive.
    ///         `total` should equal the sum of the tree's amounts: claims of the week stop at `total` in any case.
    function publishWeek(uint256 week, bytes32 root, uint256 total) external {
        if (msg.sender != owner) revert NotOwner();
        Week storage w = _weeks[week];
        if (w.root != bytes32(0)) revert WeekExists();
        if (root == bytes32(0)) revert ZeroRoot();
        if (total == 0) revert ZeroTotal();
        if (total > type(uint128).max) revert TotalTooLarge();

        uint256 sweepAfter = block.timestamp + claimWindow;
        w.root = root;
        w.total = uint128(total);
        w.remaining = uint128(total);
        w.sweepAfter = uint64(sweepAfter);
        emit WeekPublished(week, root, total, sweepAfter);

        uint256 before = _balance();
        _call(abi.encodeCall(IERC20Min.transferFrom, (msg.sender, address(this), total)));
        if (_balance() - before != total) revert FundingMismatch();
    }

    /// @notice Pays `amount` of `week` to `account` if `proof` shows (account, amount) is a leaf of the week's root.
    /// @dev    Anyone may submit; the tokens always go to `account`. Claims stay open until the week is swept, also
    ///         after `sweepAfter`. State is written before the transfer.
    function claim(uint256 week, address account, uint256 amount, bytes32[] calldata proof) external {
        Week storage w = _weeks[week];
        bytes32 root = w.root;
        if (root == bytes32(0)) revert UnknownWeek();
        if (w.swept) revert WeekSwept();
        if (_claimed[week][account]) revert AlreadyClaimed();
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(account, amount))));
        if (!MerkleProof.verifyCalldata(proof, root, leaf)) revert InvalidProof();
        uint256 remaining = w.remaining;
        if (amount > remaining) revert ExceedsWeekRemaining();

        _claimed[week][account] = true;
        w.remaining = uint128(remaining - amount);
        emit Claimed(week, account, amount, msg.sender);

        _call(abi.encodeCall(IERC20Min.transfer, (account, amount)));
    }

    /// @notice Sends what is left of `week` to `sweepTo` once its claim window is over; anyone may call it.
    ///         After this, claims for the week revert.
    function sweep(uint256 week) external {
        Week storage w = _weeks[week];
        if (w.root == bytes32(0)) revert UnknownWeek();
        if (w.swept) revert WeekSwept();
        if (block.timestamp < w.sweepAfter) revert SweepTooEarly();

        uint256 amount = w.remaining;
        w.swept = true;
        w.remaining = 0;
        emit Swept(week, amount);

        if (amount != 0) _call(abi.encodeCall(IERC20Min.transfer, (sweepTo, amount)));
    }

    /// @notice Whether `account` has claimed its amount of `week`.
    function isClaimed(uint256 week, address account) external view returns (bool) {
        return _claimed[week][account];
    }

    /// @notice A week's state; all zero if it was never published. (Named `weekInfo` because `weeks` is a reserved
    ///         Solidity keyword, the time unit.)
    function weekInfo(uint256 week)
        external
        view
        returns (bytes32 root, uint256 total, uint256 remaining, uint256 sweepAfter, bool swept)
    {
        Week storage w = _weeks[week];
        return (w.root, w.total, w.remaining, w.sweepAfter, w.swept);
    }

    function _balance() private view returns (uint256) {
        return IERC20Min(token).balanceOf(address(this));
    }

    /// @dev Calls the token and accepts either no return data or an ABI-encoded `true` (tokens such as USDT return
    ///      nothing). The constructor made sure `token` has code, so an empty return is not a call to an EOA.
    function _call(bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || (ret.length != 0 && (ret.length < 32 || abi.decode(ret, (uint256)) != 1))) {
            revert TransferFailed();
        }
    }
}

/// @dev The three ERC-20 functions the distributor calls; return values are checked in `_call`.
interface IERC20Min {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}
