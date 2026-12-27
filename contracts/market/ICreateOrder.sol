// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface ICreateOrder {
  struct User {
    uint256 parentId; // Parent user ID (0 for root)
    address userAddress; // Address of the user
    uint8 position; // Position under parent (0-3)
    bytes32[] path; // Encoded path from root to user
    uint256 lastCalculatedOrder; // Last processed order ID for this user
    uint256[4] childrenBv; // Accumulated BV for each direct childs of normal nodes position
    uint256[4] childrenAggregateBv; // Accumulated BV for each direct childs of normal nodes position. Aggregated
    uint256[2] normalNodesBv; // Accumulated BV for normal nodes
    uint256 bv; // User's total business volume
    uint256 eligibleArcWithdrawWeekNo; // Week number when user could withdraw earned ARC (networker side)
    uint256 superNodeTotalSteps; // User's total steps
    uint256 bvOnBridgeTime; // User's bv when the user is bridged
    uint256 fvEntranceMonth; // The month number where user entered fast value pool
    uint8 fvEntranceShare; // Could be 1 for half share and 2 for whole share
    uint256 minBvForFv; // The minimum BV for user to enter fast value pool
    bool migrated; //True for users who are bridged from old smart contract
    uint256 withdrawableCommission; // User's earned commission available for withdrawal
    uint256 lastArcWithdrawNetworkerWeekNumber; // User's last week number of ARC withdraw for networker
    uint256 lastArcWithdrawUserWeekNumber; // User's last week number of ARC withdraw for user
    uint256 createdAt; // Block timestamp of registration
    bool active; // Whether user is active
  }

  struct CreateOrderStruct {
    address sellerAddress;
    uint256 sv; // Seller value
    uint256 bv; // Business value
  }

  function createOrder(
    address buyerAddress,
    address parentAddress,
    uint8 position,
    CreateOrderStruct[] calldata orders,
    uint256 totalAmount
  ) external;

  function getUserIdByAddress(
    address userAddress
  ) external view returns (uint256);

  function getUserById(uint256 userId) external view returns (User memory);
}
