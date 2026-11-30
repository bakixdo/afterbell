// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title WatchRedeemer
/// @notice Minimal, verifiable payment rail for AFTERBELL watch packages.
///         A payment is bound to a server-issued `orderId` (an opaque hash — no position,
///         threshold or user data goes on-chain), a package, the exact quoted amount and a
///         deadline. Each (orderId, payer) pair can be paid once, so a third party paying
///         someone else's orderId first cannot block the real payer. The server only
///         activates a watch for the order owner's own payment. Funds go to `treasury`.
///         Owner trust: the owner can change price (which makes pending orders revert) and
///         treasury (a payment then goes to the new treasury and the server rejects it as
///         RECIPIENT_MISMATCH). Use a multisig owner and announce changes.
contract WatchRedeemer is Ownable {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    address public treasury;
    /// packageId => price in token base units (0 = not for sale)
    mapping(uint256 => uint256) public packagePrice;
    /// keccak256(abi.encode(orderId, payer)) => paid
    mapping(bytes32 => bool) private _paid;

    event WatchPaid(bytes32 indexed orderId, address indexed payer, uint256 indexed packageId, uint256 amount, address treasury);
    event PackagePriceSet(uint256 indexed packageId, uint256 price);
    event TreasurySet(address indexed treasury);

    error OrderExpired();
    error OrderAlreadyPaid();
    error PriceMismatch(uint256 expected, uint256 offered);
    error PackageUnavailable();
    error ZeroAddress();

    constructor(address initialOwner, IERC20 token_, address treasury_) Ownable(initialOwner) {
        if (address(token_) == address(0) || treasury_ == address(0)) revert ZeroAddress();
        token = token_;
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }

    function setPackagePrice(uint256 packageId, uint256 price) external onlyOwner {
        packagePrice[packageId] = price;
        emit PackagePriceSet(packageId, price);
    }

    function setTreasury(address treasury_) external onlyOwner {
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }

    /// @notice Pay for an order after approving `amount` to this contract.
    function redeem(bytes32 orderId, uint256 packageId, uint256 amount, uint256 deadline) external {
        _redeem(orderId, packageId, amount, deadline);
    }

    /// @notice Pay for an order using an EIP-2612 permit for exactly `amount` (single transaction).
    /// @dev permit is wrapped in try/catch so a front-run permit cannot grief the payment.
    function redeemWithPermit(
        bytes32 orderId,
        uint256 packageId,
        uint256 amount,
        uint256 deadline,
        uint256 permitDeadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        try IERC20Permit(address(token)).permit(msg.sender, address(this), amount, permitDeadline, v, r, s) {} catch {}
        _redeem(orderId, packageId, amount, deadline);
    }

    function isPaid(bytes32 orderId, address payer) external view returns (bool) {
        return _paid[keccak256(abi.encode(orderId, payer))];
    }

    function _redeem(bytes32 orderId, uint256 packageId, uint256 amount, uint256 deadline) internal {
        if (block.timestamp > deadline) revert OrderExpired();
        bytes32 key = keccak256(abi.encode(orderId, msg.sender));
        if (_paid[key]) revert OrderAlreadyPaid();
        uint256 price = packagePrice[packageId];
        if (price == 0) revert PackageUnavailable();
        if (price != amount) revert PriceMismatch(price, amount);
        _paid[key] = true;
        token.safeTransferFrom(msg.sender, treasury, amount);
        emit WatchPaid(orderId, msg.sender, packageId, amount, treasury);
    }
}
