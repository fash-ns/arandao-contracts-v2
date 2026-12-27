// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC1155Receiver} from "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {MarketLib} from "../market/MarketLib.sol";

interface IDMarketPurchase {
  function purchaseProduct(
    MarketLib.PurchaseProduct[] memory purchaseProducts,
    address parentAddress,
    uint8 position
  ) external;
}

/// @dev ERC20 that burns 1% on every transfer (fee-on-transfer).
contract MockFeeOnTransferToken is ERC20 {
  constructor(address holder, uint256 supply) ERC20("Fee", "FEE") {
    _mint(holder, supply);
  }

  function decimals() public pure override returns (uint8) {
    return 6;
  }

  function _update(address from, address to, uint256 value) internal override {
    if (from != address(0) && to != address(0)) {
      uint256 fee = value / 100;
      super._update(from, address(0), fee);
      super._update(from, to, value - fee);
    } else {
      super._update(from, to, value);
    }
  }
}

/// @dev Buyer contract that re-enters purchaseProduct from onERC1155Received.
contract MockReentrantBuyer is IERC1155Receiver {
  IDMarketPurchase public market;
  uint256 public productId;
  address public parent;
  bool private entered;

  constructor(address _market) {
    market = IDMarketPurchase(_market);
  }

  function buy(
    address token,
    uint256 amount,
    uint256 _productId,
    address _parent
  ) external {
    productId = _productId;
    parent = _parent;
    IERC20(token).approve(address(market), amount);
    MarketLib.PurchaseProduct[] memory p = new MarketLib.PurchaseProduct[](1);
    p[0] = MarketLib.PurchaseProduct(_productId, 1);
    market.purchaseProduct(p, _parent, 0);
  }

  function onERC1155Received(
    address,
    address,
    uint256,
    uint256,
    bytes calldata
  ) external returns (bytes4) {
    if (!entered) {
      entered = true;
      MarketLib.PurchaseProduct[] memory p = new MarketLib.PurchaseProduct[](1);
      p[0] = MarketLib.PurchaseProduct(productId, 1);
      market.purchaseProduct(p, parent, 0);
    }
    return this.onERC1155Received.selector;
  }

  function onERC1155BatchReceived(
    address,
    address,
    uint256[] calldata,
    uint256[] calldata,
    bytes calldata
  ) external pure returns (bytes4) {
    return this.onERC1155BatchReceived.selector;
  }

  function supportsInterface(bytes4 id) external pure returns (bool) {
    return
      id == type(IERC1155Receiver).interfaceId ||
      id == type(IERC165).interfaceId;
  }
}
