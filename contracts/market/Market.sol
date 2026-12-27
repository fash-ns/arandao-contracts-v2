// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {IMarketToken} from "./IMarketToken.sol";
import {MarketLib} from "./MarketLib.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ICreateOrder} from "./ICreateOrder.sol";
import {IPriceFeed} from "./IPriceFeed.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

contract DMarketV2 is ReentrancyGuard {
  using SafeERC20 for IERC20;

  address public immutable marketTokenAddress;
  address public immutable purchaseTokenAddress;
  address public immutable arcAddress;
  address public immutable coreAddress;
  address public immutable irtUsdtpriceFeedAddress;
  uint256 private constant lockArcAmount = 1 ether;
  mapping(uint256 => MarketLib.Product) public products;
  mapping(address => uint256) public sellerLockedArcTime;
  /// @dev IRT price cached for the current purchase so the oracle is read at most once.
  ///      Cleared at the end of purchaseProduct.
  uint256 private transient _irtPriceCache;

  constructor(
    address _marketTokenAddress,
    address _purchaseTokenAddress,
    address _arcAddress,
    address _coreAddress,
    address _irtUsdtpriceFeedAddress
  ) {
    marketTokenAddress = _marketTokenAddress;
    purchaseTokenAddress = _purchaseTokenAddress;
    arcAddress = _arcAddress;
    coreAddress = _coreAddress;
    irtUsdtpriceFeedAddress = _irtUsdtpriceFeedAddress;
  }

  function lockSellerArc() public nonReentrant {
    address sellerAddress = msg.sender;
    require(
      sellerLockedArcTime[sellerAddress] == 0,
      "Seller has already locked ARC"
    );
    IERC20 arcContract = IERC20(arcAddress);
    uint256 arcBalance = arcContract.balanceOf(sellerAddress);
    require(
      arcBalance >= lockArcAmount,
      "Seller has less ARC balance than required."
    );
    arcContract.safeTransferFrom(sellerAddress, address(this), lockArcAmount);
    sellerLockedArcTime[sellerAddress] = block.timestamp;
    emit MarketLib.SellerLockedArc(
      sellerAddress,
      lockArcAmount,
      block.timestamp
    );
  }

  function withdrawSellerArc() public nonReentrant {
    address sellerAddress = msg.sender;
    if (sellerLockedArcTime[sellerAddress] == 0) {
      revert MarketLib.MarketSellerArcNotLocked(sellerAddress);
    }
    if (block.timestamp < sellerLockedArcTime[sellerAddress] + 365 days) {
      revert MarketLib.ArcWithdrawDurationIsNotOver(
        sellerLockedArcTime[sellerAddress]
      );
    }

    IERC20 arcContract = IERC20(arcAddress);
    sellerLockedArcTime[sellerAddress] = 0;
    arcContract.safeTransfer(sellerAddress, lockArcAmount);
    emit MarketLib.SellerWithdrawnArc(sellerAddress, lockArcAmount);
  }

  function createProduct(
    uint256 bv,
    uint256 sv,
    uint256 dsv,
    MarketLib.ProductPriceType priceType,
    uint256 quantity,
    string memory ipfsCid
  ) public {
    if (sellerLockedArcTime[msg.sender] == 0) {
      revert MarketLib.MarketSellerArcNotLocked(msg.sender);
    }

    if (quantity == 0) revert MarketLib.MarketInvalidQuantity();
    // Exact check (no rounding): keeps sv >= bv / 100 true after IRT -> USDT conversion,
    // otherwise getSellerShare could underflow and make the product unpurchasable.
    require(sv * 100 >= bv, "SV Should be greater than 1 percent of BV.");

    IMarketToken marketTokenContract = IMarketToken(marketTokenAddress);
    uint256 tokenId = marketTokenContract.mint(msg.sender, quantity, ipfsCid);
    products[tokenId] = MarketLib.Product(
      msg.sender,
      bv,
      sv,
      dsv,
      priceType,
      true
    );
    emit MarketLib.ProductCreated(
      msg.sender,
      tokenId,
      bv,
      sv,
      dsv,
      priceType,
      quantity
    );
  }

  function setProductStatus(uint256 tokenId, bool status) public {
    MarketLib.Product storage product = products[tokenId];
    require(product.sellerAddress != address(0), "Product not found");
    require(
      product.sellerAddress == msg.sender,
      "Only seller can toggle product status"
    );

    product.active = status;

    emit MarketLib.ProductStatusChanged(tokenId, status);
  }

  /// @dev Resolves the buyer's effective parent:
  ///      Registered buyer   -> their parent in the users tree (parentAddress is ignored by Core).
  ///      Registered root    -> parentAddress (root has no tree parent).
  ///      Unregistered buyer -> parentAddress (the parent they will be registered under).
  ///      Must be called BEFORE createOrder, since createOrder registers new buyers.
  function _resolveParent(
    address buyer,
    address parentAddress
  ) internal view returns (address) {
    ICreateOrder core = ICreateOrder(coreAddress);
    uint256 buyerId = core.getUserIdByAddress(buyer);
    if (buyerId != 0) {
      uint256 parentId = core.getUserById(buyerId).parentId;
      if (parentId != 0) {
        return core.getUserById(parentId).userAddress;
      }
    }
    return parentAddress;
  }

  /// @dev USDT per 1 Toman (1e18-scaled), read from the oracle once per purchase.
  ///      Only called for IRT items, so a stale/missing oracle price never blocks USDT purchases.
  function _getIrtPrice() internal returns (uint256 price) {
    price = _irtPriceCache;
    if (price == 0) {
      // The oracle never returns 0 (it reverts on missing/stale price), so 0 means "not cached"
      price = IPriceFeed(irtUsdtpriceFeedAddress).getPrice();
      _irtPriceCache = price;
    }
  }

  /// @dev Converts product values to USDT (6 decimals). USDT-priced values are returned as-is.
  ///      IRT-priced values are whole Toman: usdt = ceil(toman * price / 1e12)
  ///      (price is USDT per Toman, 1e18-scaled).
  ///      Rounding up: the oracle price itself is rounded down, so flooring here would make a
  ///      product worth exactly X USDT convert to slightly less than X (e.g. below Core's minBv).
  ///      getSellerShare cannot underflow: createProduct enforces sv * 100 >= bv, so
  ///      ceil(bv * p) <= ceil(100 * sv * p) <= 100 * ceil(sv * p), i.e. bv' / 100 <= sv'.
  function _toUsdt(
    uint256 bv,
    uint256 sv,
    uint256 dsv,
    MarketLib.ProductPriceType priceType
  ) internal returns (uint256, uint256, uint256) {
    if (priceType == MarketLib.ProductPriceType.USDT) return (bv, sv, dsv);

    uint256 price = _getIrtPrice();
    return (
      Math.mulDiv(bv, price, 1e12, Math.Rounding.Ceil),
      Math.mulDiv(sv, price, 1e12, Math.Rounding.Ceil),
      Math.mulDiv(dsv, price, 1e12, Math.Rounding.Ceil)
    );
  }

  /// @dev Validates one cart item, pays the seller and delivers the product token.
  ///      alreadyRequired is the cart total so far; the buyer's initial balance must cover it plus this item.
  function _processItem(
    MarketLib.PurchaseProduct memory item,
    uint256 alreadyRequired,
    uint256 userBalance
  )
    internal
    returns (
      ICreateOrder.CreateOrderStruct memory order,
      uint256 requiredBalance,
      uint256 coreAmount,
      uint256 dsvAmount
    )
  {
    uint256 tokenId = item.productId;
    uint256 quantity = item.quantity;
    if (quantity == 0) revert MarketLib.MarketInvalidQuantity();

    MarketLib.Product memory product = products[tokenId];
    require(product.sellerAddress != address(0), "Product not found");
    require(
      product.sellerAddress != msg.sender,
      "User cannot purchase his own product."
    );
    if (!product.active) revert MarketLib.MarketProductInactive(tokenId);
    if (sellerLockedArcTime[product.sellerAddress] == 0)
      revert MarketLib.MarketSellerArcNotLocked(product.sellerAddress);

    // Every cart item is priced in USDT from here on (IRT products converted at the current ratio)
    (product.bv, product.sv, product.dsv) = _toUsdt(
      product.bv,
      product.sv,
      product.dsv,
      product.priceType
    );

    requiredBalance =
      MarketLib.calculatePayablePriceOfProduct(
        product.bv,
        product.sv,
        product.dsv
      ) * quantity;
    if (userBalance < alreadyRequired + requiredBalance)
      revert MarketLib.MarketBuyerInsufficientBalance(
        alreadyRequired + requiredBalance,
        userBalance
      );

    IMarketToken marketTokenContract = IMarketToken(marketTokenAddress);
    uint256 sellerProductBalance = marketTokenContract.balanceOf(
      product.sellerAddress,
      tokenId
    );
    if (sellerProductBalance < quantity)
      revert MarketLib.MarketSellerInsufficientBalance(
        quantity,
        sellerProductBalance
      );

    uint256 sellerAmount =
      MarketLib.getSellerShare(product.bv, product.sv) * quantity;
    dsvAmount = product.dsv * quantity;
    coreAmount = requiredBalance - sellerAmount - dsvAmount;

    IERC20(purchaseTokenAddress).safeTransferFrom(
      msg.sender,
      product.sellerAddress,
      sellerAmount
    );
    marketTokenContract.safeTransferFrom(
      product.sellerAddress,
      msg.sender,
      tokenId,
      quantity,
      bytes("")
    );

    order = ICreateOrder.CreateOrderStruct({
      sellerAddress: product.sellerAddress,
      sv: product.sv * quantity,
      bv: product.bv * quantity
    });

    emit MarketLib.ProductPurchased(
      msg.sender,
      tokenId,
      quantity,
      product.bv,
      product.sv,
      product.dsv,
      requiredBalance
    );
  }

  /// @dev Pays dsv to the effective parent, pulls Core's share into Market and approves Core.
  function _collectPayments(
    address effectiveParent,
    uint256 totalDsvAmount,
    uint256 totalCoreTransferAmount
  ) internal {
    IERC20 purchaseTokenContract = IERC20(purchaseTokenAddress);
    if (totalDsvAmount > 0) {
      if (effectiveParent == address(0) || effectiveParent == msg.sender) {
        revert MarketLib.MarketDsvRecipientNotFound(msg.sender);
      }
      purchaseTokenContract.safeTransferFrom(
        msg.sender,
        effectiveParent,
        totalDsvAmount
      );
      emit MarketLib.DirectSellValuePaid(
        msg.sender,
        effectiveParent,
        totalDsvAmount
      );
    }

    // Reject fee-on-transfer / rebasing tokens: Market must receive exactly what Core will pull
    uint256 marketBalanceBefore = purchaseTokenContract.balanceOf(
      address(this)
    );
    purchaseTokenContract.safeTransferFrom(
      msg.sender,
      address(this),
      totalCoreTransferAmount
    );
    uint256 received =
      purchaseTokenContract.balanceOf(address(this)) - marketBalanceBefore;
    if (received != totalCoreTransferAmount)
      revert MarketLib.MarketUnsupportedPurchaseToken(
        totalCoreTransferAmount,
        received
      );
    purchaseTokenContract.forceApprove(coreAddress, totalCoreTransferAmount);
  }

  /// @dev Price protection for IRT products comes from the buyer's ERC20 allowance:
  ///      the app approves exactly the quoted total, so a higher oracle price makes the pull revert.
  function purchaseProduct(
    MarketLib.PurchaseProduct[] memory purchaseProducts,
    address parentAddress,
    uint8 position
  ) public nonReentrant {
    uint256 totalCoreTransferAmount = 0;
    uint256 totalDsvAmount = 0;
    uint256 totalRequiredBalance = 0;
    // Read once: the whole cart must be covered by the buyer's initial balance
    uint256 userBalance = IERC20(purchaseTokenAddress).balanceOf(msg.sender);

    ICreateOrder.CreateOrderStruct[]
      memory _products = new ICreateOrder.CreateOrderStruct[](
        purchaseProducts.length
      );
    for (uint256 i = 0; i < purchaseProducts.length; i++) {
      uint256 requiredBalance;
      uint256 coreAmount;
      uint256 dsvAmount;
      (_products[i], requiredBalance, coreAmount, dsvAmount) = _processItem(
        purchaseProducts[i],
        totalRequiredBalance,
        userBalance
      );
      totalRequiredBalance += requiredBalance;
      totalCoreTransferAmount += coreAmount;
      totalDsvAmount += dsvAmount;
    }
    _irtPriceCache = 0;

    // Resolve before createOrder: createOrder registers unregistered buyers
    address effectiveParent = _resolveParent(msg.sender, parentAddress);

    _collectPayments(effectiveParent, totalDsvAmount, totalCoreTransferAmount);

    ICreateOrder createOrderContract = ICreateOrder(coreAddress);

    createOrderContract.createOrder(
      msg.sender,
      parentAddress,
      position,
      _products,
      totalCoreTransferAmount
    );
    emit MarketLib.PurchaseCompleted(
      msg.sender,
      effectiveParent,
      position,
      totalCoreTransferAmount,
      purchaseProducts.length
    );
  }
}
