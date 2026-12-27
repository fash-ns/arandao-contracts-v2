// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

/**
 * @title AssetRightsCoin
 * @author Developer: Farbod Shams<farbodshams.2000@gmail.com>
 * website: https://dnm.pro
 */

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract MockMintableToken is ERC20, ERC20Burnable, Ownable {
  mapping(address => uint) public userMint;

  error UserMintedToday();
  error InvalidMintAmount();

  uint256 public maxMintAmount;

  constructor(
    string memory name,
    string memory symbol,
    uint256 maxMint
  ) ERC20(name, symbol) Ownable(msg.sender) {
    maxMintAmount = maxMint;
  }

  modifier onlyEligibleToMint() {
    if (userMint[msg.sender] + 1 days >= block.timestamp) {
      revert UserMintedToday();
    }
    _;
  }

  /**
   * @notice Mints tokens to the given address.
   * @dev Any caller may invoke this function. Each address is limited to one mint
   *      per 24-hour period. Reverts with {UserMintedToday} if the caller has
   *      already minted within the current day. The minted amount must not exceed
   *      {MAX_MINT_AMOUNT}; amounts above that revert with {InvalidMintAmount}.
   * @param to Recipient of the minted tokens.
   * @param amount Number of tokens to mint (sender must be owner or amount <= MAX_MINT_AMOUNT).
   */
  function mint(address to, uint256 amount) public onlyEligibleToMint {
    if (msg.sender != owner() && amount > maxMintAmount) {
      revert InvalidMintAmount();
    }
    _mint(to, amount);
    userMint[msg.sender] = block.timestamp;
  }
}
