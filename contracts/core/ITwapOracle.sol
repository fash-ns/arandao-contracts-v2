// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title ITwapOracle
/// @notice Minimal consumer interface for the ARC TWAP oracle.
/// @dev Returns Uniswap V2 TWAP of one full token in quoteToken units, already
///      scaled by 2/3 (÷1.5). Never returns 0 (reverts on zero).
interface ITwapOracle {
    /// @notice TWAP ÷ 1.5 in quoteToken base units for one full token. Never 0.
    function getPrice() external view returns (uint256 price);
}
