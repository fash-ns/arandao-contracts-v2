// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title ITwapOracle
/// @notice Permissionless Uniswap V2 TWAP feed (token priced in quoteToken).
/// @dev `getPrice()` returns quoteToken base units per 1 full token after ÷1.5
///      (×2/3). Never returns 0 (implementations should revert). First `update()`
///      after INITIAL_INTERVAL (6d); later updates after MIN_INTERVAL (7d). Overdue
///      updates do not clear the last price.
interface ITwapOracle {
    /// @notice TWAP ÷ 1.5 in quoteToken base units for one full token. Never 0.
    function getPrice() external view returns (uint256 price);

    /// @notice Commit a new TWAP window. Permissionless; gated by 6d then 7d.
    function update() external;

    /// @notice True when the current required interval has elapsed.
    function updateReady() external view returns (bool);
}
