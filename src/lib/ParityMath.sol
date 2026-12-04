// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title ParityMath
/// @notice Constant-product helpers shared by the pool, the reactive contract and the tests.
/// @dev Prices are "token1 per token0" scaled by 1e18 (e.g. pUSD per pETH).
library ParityMath {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant BPS = 10_000;

    /// @notice Uniswap-v2 style output amount with a fee in basis points.
    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut, uint256 feeBps)
        internal
        pure
        returns (uint256)
    {
        if (amountIn == 0 || reserveIn == 0 || reserveOut == 0) return 0;
        uint256 amountInWithFee = amountIn * (BPS - feeBps);
        return (amountInWithFee * reserveOut) / (reserveIn * BPS + amountInWithFee);
    }

    /// @notice Spot price of token0 in token1, WAD-scaled.
    function price(uint256 reserve0, uint256 reserve1) internal pure returns (uint256) {
        if (reserve0 == 0) return 0;
        return (reserve1 * WAD) / reserve0;
    }

    /// @notice Relative gap between two prices in basis points of the lower one.
    function gapBps(uint256 priceA, uint256 priceB) internal pure returns (uint256) {
        if (priceA == 0 || priceB == 0) return 0;
        (uint256 hi, uint256 lo) = priceA > priceB ? (priceA, priceB) : (priceB, priceA);
        return ((hi - lo) * BPS) / lo;
    }

    /// @notice Gross input needed to move a constant-product pool's spot price to `target`.
    /// @return zeroForOne True if token0 must be sold into the pool (price is above target).
    /// @return amountIn Input amount including the pool fee. Zero if already at target.
    function amountToReachPrice(uint256 reserve0, uint256 reserve1, uint256 target, uint256 feeBps)
        internal
        pure
        returns (bool zeroForOne, uint256 amountIn)
    {
        uint256 p = price(reserve0, reserve1);
        if (p == 0 || target == 0 || p == target) return (false, 0);
        uint256 k = reserve0 * reserve1;
        if (p > target) {
            // Sell token0: reserve0 grows to sqrt(k / target).
            uint256 newReserve0 = sqrt((k * WAD) / target);
            if (newReserve0 <= reserve0) return (true, 0);
            uint256 net = newReserve0 - reserve0;
            return (true, (net * BPS) / (BPS - feeBps));
        } else {
            // Sell token1: reserve1 grows to sqrt(k * target).
            uint256 newReserve1 = sqrt((k * target) / WAD);
            if (newReserve1 <= reserve1) return (false, 0);
            uint256 net = newReserve1 - reserve1;
            return (false, (net * BPS) / (BPS - feeBps));
        }
    }

    /// @notice Babylonian integer square root (floor).
    function sqrt(uint256 x) internal pure returns (uint256 z) {
        if (x == 0) return 0;
        z = x;
        uint256 y = x / 2 + 1;
        while (y < z) {
            z = y;
            y = (x / y + y) / 2;
        }
    }
}
