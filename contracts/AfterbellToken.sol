// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title AFTERBELL utility token (TESTNET deployment)
/// @notice Plain OpenZeppelin ERC-20 + EIP-2612 permit. Issuance is controlled by `owner()`
///         (the deployer key, documented in docs/TOKEN.md). The optional faucet exists only so
///         testnet users can try the watch flow; the owner can disable it permanently.
contract AfterbellToken is ERC20, ERC20Permit, Ownable {
    uint256 public constant FAUCET_AMOUNT = 100 ether;
    uint256 public constant FAUCET_COOLDOWN = 1 days;

    bool public faucetEnabled;
    bool public faucetRetired;
    mapping(address => uint256) public lastFaucetClaim;

    event FaucetStatus(bool enabled);
    event FaucetRetired();

    error FaucetDisabled();
    error FaucetCooldown(uint256 nextClaimAt);

    constructor(address initialOwner, uint256 initialSupply, bool enableFaucet)
        ERC20("AFTERBELL", "BELL")
        ERC20Permit("AFTERBELL")
        Ownable(initialOwner)
    {
        _mint(initialOwner, initialSupply);
        faucetEnabled = enableFaucet;
        emit FaucetStatus(enableFaucet);
    }

    /// @notice Owner-controlled issuance.
    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }

    function setFaucetEnabled(bool enabled) external onlyOwner {
        if (faucetRetired) revert FaucetDisabled();
        faucetEnabled = enabled;
        emit FaucetStatus(enabled);
    }

    /// @notice Irreversibly turn the faucet off (e.g. before any non-test deployment).
    function retireFaucet() external onlyOwner {
        faucetRetired = true;
        faucetEnabled = false;
        emit FaucetRetired();
    }

    /// @notice Testnet convenience: claim a fixed amount once per cooldown.
    function claimTestTokens() external {
        if (!faucetEnabled) revert FaucetDisabled();
        uint256 next = lastFaucetClaim[msg.sender] + FAUCET_COOLDOWN;
        if (lastFaucetClaim[msg.sender] != 0 && block.timestamp < next) revert FaucetCooldown(next);
        lastFaucetClaim[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);
    }
}
