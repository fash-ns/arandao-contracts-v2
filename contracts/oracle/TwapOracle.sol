// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

// ─── Minimal interfaces ─────────────────────────────────────────────────────────

interface IUniswapV2Pair {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast);
    function price0CumulativeLast() external view returns (uint256);
    function price1CumulativeLast() external view returns (uint256);
}

interface IERC20Decimals {
    function decimals() external view returns (uint8);
}

/**
 * @title TwapOracle
 * @notice Permissionless Uniswap V2 TWAP price feed for one token priced in quoteToken.
 *
 * Deploy with a live Uniswap V2 pair. The constructor snapshots cumulative prices
 * and seeds the average with the current spot so `getPrice()` is usable immediately.
 *
 * First `update()` is allowed after `INITIAL_INTERVAL` (6 days) from deploy; every
 * later `update()` requires `MIN_INTERVAL` (7 days) from the previous one. If updates
 * are skipped, `getPrice()` still returns the last committed TWAP — age alone never
 * zeroes or disables the feed.
 *
 * `getPrice()` returns TWAP in quoteToken base units for one full token, scaled by
 * 2/3 (÷ 1.5). Example: raw 390e6 → 260e6. It never returns zero (reverts instead).
 *
 * TWAP math mirrors UniswapV2OracleLibrary (UQ112x112). Cumulative subtractions are
 * unchecked because Uniswap V2 accumulators are designed to overflow.
 */
contract TwapOracle {
    // ─── Constants ──────────────────────────────────────────────────────────────

    /// @notice Minimum seconds before the first permissionless `update()` after deploy.
    uint256 public constant INITIAL_INTERVAL = 6 days;

    /// @notice Minimum seconds between successive `update()` calls after the first.
    uint256 public constant MIN_INTERVAL = 7 days;

    /// @dev `getPrice` returns rawTwap * PRICE_NUMERATOR / PRICE_DENOMINATOR (÷ 1.5).
    uint256 private constant PRICE_NUMERATOR = 2;
    uint256 private constant PRICE_DENOMINATOR = 3;

    // ─── Immutables ─────────────────────────────────────────────────────────────

    /// @notice Token being priced (e.g. ARC).
    address public immutable token;

    /// @notice Numeraire token (e.g. USDT).
    address public immutable quoteToken;

    /// @notice Uniswap V2 pair for {token, quoteToken} (either token order).
    IUniswapV2Pair public immutable pair;

    /// @notice Decimals of `token`, cached at deploy.
    uint8 public immutable tokenDecimals;

    /// @dev True if `pair.token0() == token` (use price0 cumulative); else price1.
    bool private immutable _token0IsToken;

    // ─── TWAP snapshot ──────────────────────────────────────────────────────────

    uint256 private _price0CumulativeLast;
    uint256 private _price1CumulativeLast;

    /// @notice `block.timestamp` (uint32) of the last successful seed/`update()`.
    uint32 public lastUpdatedAt;

    /// @notice True after the first successful permissionless `update()` (not the seed).
    bool public hasUpdated;

    /// @notice Last committed TWAP as UQ112x112 (quote per token).
    /// @dev Decode via × 10^tokenDecimals >> 112 for quoteToken base units.
    uint224 public priceAverageX112;

    // ─── Events ─────────────────────────────────────────────────────────────────

    event PriceUpdated(uint32 blockTimestamp, uint224 priceAverageX112);

    // ─── Errors ─────────────────────────────────────────────────────────────────

    error ZeroAddress();
    error InvalidPair();
    error NoLiquidity();
    error PeriodNotElapsed(uint256 elapsed, uint256 required);
    error PriceOverflow();
    /// @dev Spot/TWAP decode or ÷1.5 floor would be zero — feed must stay non-zero.
    error ZeroPrice();

    // ─── Constructor ────────────────────────────────────────────────────────────

    /**
     * @param _token       Asset to price (e.g. ARC).
     * @param _quoteToken  Quote asset (e.g. USDT).
     * @param _pair        Uniswap V2 pair that holds exactly {_token, _quoteToken}.
     */
    constructor(address _token, address _quoteToken, address _pair) {
        if (_token == address(0) || _quoteToken == address(0) || _pair == address(0)) {
            revert ZeroAddress();
        }

        IUniswapV2Pair pair_ = IUniswapV2Pair(_pair);
        address t0 = pair_.token0();
        address t1 = pair_.token1();

        bool tokenIsT0 = (t0 == _token && t1 == _quoteToken);
        bool tokenIsT1 = (t1 == _token && t0 == _quoteToken);
        if (!tokenIsT0 && !tokenIsT1) revert InvalidPair();

        token = _token;
        quoteToken = _quoteToken;
        pair = pair_;
        tokenDecimals = IERC20Decimals(_token).decimals();
        _token0IsToken = tokenIsT0;

        // Interpolate cumulatives to this block so the first `update()` window
        // starts at deploy time, not at the pair's last swap timestamp.
        (uint112 reserve0, uint112 reserve1, uint32 pairTimestampLast) = pair_.getReserves();
        if (reserve0 == 0 || reserve1 == 0) revert NoLiquidity();

        uint32 blockTimestamp = uint32(block.timestamp % 2 ** 32);
        uint256 p0 = pair_.price0CumulativeLast();
        uint256 p1 = pair_.price1CumulativeLast();
        unchecked {
            if (pairTimestampLast != blockTimestamp) {
                uint32 delta = blockTimestamp - pairTimestampLast;
                p0 += _toUQ112x112(reserve1, reserve0) * uint256(delta);
                p1 += _toUQ112x112(reserve0, reserve1) * uint256(delta);
            }
        }

        _price0CumulativeLast = p0;
        _price1CumulativeLast = p1;
        lastUpdatedAt = blockTimestamp;

        // Spot seed: usable until the first permissionless TWAP `update()`.
        uint256 spotX112 = tokenIsT0
            ? _toUQ112x112(reserve1, reserve0)
            : _toUQ112x112(reserve0, reserve1);
        if (spotX112 == 0) revert ZeroPrice();
        if (spotX112 > type(uint224).max) revert PriceOverflow();
        // forge-lint: disable-next-line(unsafe-typecast) -- bounded by checks above
        priceAverageX112 = uint224(spotX112);

        // Fail closed if the seeded price would already round to zero after ÷1.5.
        if (_priceFromAverageX112(priceAverageX112) == 0) revert ZeroPrice();

        emit PriceUpdated(blockTimestamp, priceAverageX112);
    }

    // ─── TWAP update ────────────────────────────────────────────────────────────

    /**
     * @notice Commit a new TWAP window. Permissionless.
     * @dev First call needs `INITIAL_INTERVAL` from deploy; later calls need `MIN_INTERVAL`
     *      from the previous update. Reverts with `ZeroPrice` if the new average would
     *      decode to zero after ÷1.5. Skipping updates does not clear the last price.
     */
    function update() external {
        (uint256 price0Cumulative, uint256 price1Cumulative, uint32 blockTimestamp) = _currentCumulativePrices();

        uint32 timeElapsed32;
        unchecked {
            // uint32 wrap is intentional (~136-year modular timestamps).
            timeElapsed32 = blockTimestamp - lastUpdatedAt;
        }
        uint256 timeElapsed = uint256(timeElapsed32);
        uint256 required = _requiredInterval();
        if (timeElapsed < required) revert PeriodNotElapsed(timeElapsed, required);

        uint256 deltaX112;
        unchecked {
            // Uniswap V2 cumulative counters are designed to overflow.
            deltaX112 = _token0IsToken
                ? (price0Cumulative - _price0CumulativeLast) / timeElapsed
                : (price1Cumulative - _price1CumulativeLast) / timeElapsed;
        }
        if (deltaX112 == 0) revert ZeroPrice();
        if (deltaX112 > type(uint224).max) revert PriceOverflow();
        // forge-lint: disable-next-line(unsafe-typecast) -- bounded by checks above
        uint224 newAverage = uint224(deltaX112);
        // Reject before writing state so a bad window cannot zero the feed.
        if (_priceFromAverageX112(newAverage) == 0) revert ZeroPrice();

        priceAverageX112 = newAverage;
        _price0CumulativeLast = price0Cumulative;
        _price1CumulativeLast = price1Cumulative;
        lastUpdatedAt = blockTimestamp;
        hasUpdated = true;

        emit PriceUpdated(blockTimestamp, priceAverageX112);
    }

    // ─── Price query ────────────────────────────────────────────────────────────

    /**
     * @notice One full `token` in `quoteToken` units, TWAP scaled by 2/3 (÷ 1.5).
     * @dev Uses the last committed average even if `update()` is overdue.
     *      Never returns 0 — reverts with `ZeroPrice` if the scaled value would be 0.
     */
    function getPrice() external view returns (uint256 price) {
        price = _priceFromAverageX112(priceAverageX112);
        if (price == 0) revert ZeroPrice();
    }

    // ─── View helpers ───────────────────────────────────────────────────────────

    /// @notice Whether `update()` would succeed at the current block timestamp.
    function updateReady() external view returns (bool) {
        (,, uint32 blockTimestamp) = _currentCumulativePrices();
        uint32 elapsed;
        unchecked {
            elapsed = blockTimestamp - lastUpdatedAt;
        }
        return uint256(elapsed) >= _requiredInterval();
    }

    /// @notice Seconds until `update()` is allowed; 0 if it is already allowed.
    function nextUpdateIn() external view returns (uint256) {
        (,, uint32 blockTimestamp) = _currentCumulativePrices();
        uint32 elapsed;
        unchecked {
            elapsed = blockTimestamp - lastUpdatedAt;
        }
        uint256 elapsedU = uint256(elapsed);
        uint256 required = _requiredInterval();
        return elapsedU >= required ? 0 : required - elapsedU;
    }

    // ─── Internal ───────────────────────────────────────────────────────────────

    /// @dev 6 days until the first update; 7 days thereafter.
    function _requiredInterval() internal view returns (uint256) {
        return hasUpdated ? MIN_INTERVAL : INITIAL_INTERVAL;
    }

    /**
     * @dev Decode UQ112x112 average → quoteToken units for 1 full token, then ×2/3.
     *      Does not enforce non-zero; callers must check.
     */
    function _priceFromAverageX112(uint224 averageX112) internal view returns (uint256) {
        uint256 raw = _decodePriceX112(averageX112, 10 ** uint256(tokenDecimals));
        if (raw > type(uint256).max / PRICE_NUMERATOR) revert PriceOverflow();
        return (raw * PRICE_NUMERATOR) / PRICE_DENOMINATOR;
    }

    /// @dev Current cumulative prices with same-block reserve interpolation.
    function _currentCumulativePrices()
        internal
        view
        returns (uint256 price0Cumulative, uint256 price1Cumulative, uint32 blockTimestamp)
    {
        blockTimestamp = uint32(block.timestamp % 2 ** 32);
        price0Cumulative = pair.price0CumulativeLast();
        price1Cumulative = pair.price1CumulativeLast();

        (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast) = pair.getReserves();

        unchecked {
            if (blockTimestampLast != blockTimestamp && reserve0 != 0 && reserve1 != 0) {
                uint32 delta = blockTimestamp - blockTimestampLast;
                price0Cumulative += _toUQ112x112(reserve1, reserve0) * uint256(delta);
                price1Cumulative += _toUQ112x112(reserve0, reserve1) * uint256(delta);
            }
        }
    }

    /// @dev UQ112x112 encode: numerator * 2^112 / denominator.
    function _toUQ112x112(uint112 numerator, uint112 denominator) internal pure returns (uint256) {
        return (uint256(numerator) << 112) / uint256(denominator);
    }

    /// @dev priceX112 * amountIn >> 112, with mul overflow detection.
    function _decodePriceX112(uint224 priceX112, uint256 amountIn) internal pure returns (uint256) {
        uint256 product;
        unchecked {
            product = uint256(priceX112) * amountIn;
        }
        if (amountIn != 0 && product / amountIn != uint256(priceX112)) revert PriceOverflow();
        return product >> 112;
    }
}
