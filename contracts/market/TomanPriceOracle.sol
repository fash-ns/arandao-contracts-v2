// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {
  Ownable,
  Ownable2Step
} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/**
 * @title TomanPriceOracle
 * @notice Operator-fed price of 1 Iranian Toman in USDT.
 *
 * Units: every price is USDT per 1 Toman (1 Toman = 10 IRR), scaled by 1e18.
 * Example: at 125,000 Toman per USDT, the price is 1e18 / 125_000 = 8e12.
 * USDT's own 6 decimals are too coarse here: the same price would round to 8.
 *
 * Trust: the operator sets the price at most once per `MIN_UPDATE_INTERVAL`. The owner
 * can correct the price or replace the operator at any time. Every price takes effect
 * immediately, so both accounts must be trusted.
 */
contract TomanPriceOracle is Ownable2Step {
  // ─── Constants ──────────────────────────────────────────────────────────────

  /// @notice Decimals of every price in this contract.
  uint8 public constant decimals = 18;

  /// @notice Minimum time the operator must wait after the last price update.
  /// @dev Does not apply to the owner's `correctPrice()`.
  uint256 public constant MIN_UPDATE_INTERVAL = 8 hours;

  /// @notice Age after which the price is stale and `getPrice()` reverts.
  uint256 public constant MAX_PRICE_AGE = 72 hours;

  // ─── Storage ────────────────────────────────────────────────────────────────

  /// @notice Account allowed to set the price.
  address public operator;

  /// @notice Time of the last price update; 0 if no price was ever set.
  uint256 public lastUpdatedAt;

  /// @dev Latest price. Read it through `getPrice()`, which checks its age.
  uint256 private _price;

  // ─── Events ─────────────────────────────────────────────────────────────────

  /// @dev `setter` is the operator for a regular update, or the owner for a correction.
  event PriceSet(address indexed setter, uint256 price, uint256 timestamp);
  event OperatorUpdated(
    address indexed previousOperator,
    address indexed newOperator
  );

  // ─── Errors ─────────────────────────────────────────────────────────────────

  error ZeroAddress();
  error ZeroPrice();
  error NotOperator();
  error UpdateTooSoon(uint256 nextUpdateAt);
  error NoPrice();
  error StalePrice(uint256 lastUpdatedAt);

  // ─── Constructor ────────────────────────────────────────────────────────────

  /**
   * @param _owner     Account that manages the operator.
   * @param _operator  Account that sets the price.
   */
  constructor(address _owner, address _operator) Ownable(_owner) {
    _setOperator(_operator);
  }

  // ─── Operator ───────────────────────────────────────────────────────────────

  /**
   * @notice Set the price of 1 Toman in USDT. Takes effect immediately.
   * @param price USDT per 1 Toman, scaled by 1e18.
   */
  function setPrice(uint256 price) external {
    if (msg.sender != operator) revert NotOperator();

    // The first price can be set at any time.
    if (lastUpdatedAt != 0) {
      uint256 nextUpdateAt = lastUpdatedAt + MIN_UPDATE_INTERVAL;
      if (block.timestamp < nextUpdateAt) revert UpdateTooSoon(nextUpdateAt);
    }

    _setPrice(price);
  }

  // ─── Price query ────────────────────────────────────────────────────────────

  /**
   * @notice Latest price of 1 Toman in USDT.
   * @dev Reverts if no price was ever set or the latest one is stale.
   * @return USDT per 1 Toman, scaled by 1e18. Never zero.
   */
  function getPrice() external view returns (uint256) {
    if (lastUpdatedAt == 0) revert NoPrice();
    if (block.timestamp - lastUpdatedAt > MAX_PRICE_AGE)
      revert StalePrice(lastUpdatedAt);
    return _price;
  }

  // ─── Admin ──────────────────────────────────────────────────────────────────

  /**
   * @notice Correct the price without waiting for `MIN_UPDATE_INTERVAL`.
   * @dev Counts as a price update: the operator's waiting time and the price age restart.
   * @param price USDT per 1 Toman, scaled by 1e18.
   */
  function correctPrice(uint256 price) external onlyOwner {
    _setPrice(price);
  }

  /// @notice Replace the operator.
  function setOperator(address newOperator) external onlyOwner {
    _setOperator(newOperator);
  }

  // ─── Internal ───────────────────────────────────────────────────────────────

  function _setPrice(uint256 price) internal {
    if (price == 0) revert ZeroPrice();
    _price = price;
    lastUpdatedAt = block.timestamp;
    emit PriceSet(msg.sender, price, block.timestamp);
  }

  function _setOperator(address newOperator) internal {
    if (newOperator == address(0)) revert ZeroAddress();
    emit OperatorUpdated(operator, newOperator);
    operator = newOperator;
  }
}
