// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title ITwapOracle
/// @notice Permissionless Uniswap V2 TWAP feed (token priced in quoteToken).
/// @dev `getPrice()` returns quoteToken base units per 1 full token after ÷1.5
///      (×2/3). Never returns 0 (implementations should revert). `update()` is
///      callable by anyone after MIN_INTERVAL; overdue updates do not clear the last price.
interface ITwapOracle {
    /// @notice TWAP ÷ 1.5 in quoteToken base units for one full token. Never 0.
    function getPrice() external view returns (uint256 price);

    /// @notice Commit a new TWAP window. Permissionless; gated by MIN_INTERVAL.
    function update() external;

    /// @notice True when MIN_INTERVAL has elapsed and `update()` may succeed.
    function updateReady() external view returns (bool);
}
