// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { DemoToken } from "../tokens/DemoToken.sol";
import { ParityMath } from "../lib/ParityMath.sol";

/// @title ParityPool
/// @notice A minimal constant-product AMM (0.3% fee). One instance per chain; the reactive contract on
///         Lasna watches every `PriceUpdate` it emits.
/// @dev `PriceUpdate` carries a monotonic `seq` so the reactive side can drop out-of-order deliveries, and the
///      origin `block.timestamp`, which is threaded through to the callback so latency can be measured on-chain.
contract ParityPool {
    uint256 public constant FEE_BPS = 30;

    DemoToken public immutable token0;
    DemoToken public immutable token1;
    address public immutable owner;

    uint256 public reserve0;
    uint256 public reserve1;
    uint256 public seq;

    event PriceUpdate(uint256 indexed seq, uint256 reserve0, uint256 reserve1, uint256 timestamp);
    event Swap(address indexed sender, address indexed to, bool zeroForOne, uint256 amountIn, uint256 amountOut);

    error NotOwner();
    error ZeroAmount();
    error SlippageExceeded(uint256 amountOut, uint256 minOut);

    constructor(DemoToken token0_, DemoToken token1_) {
        token0 = token0_;
        token1 = token1_;
        owner = msg.sender;
    }

    /// @notice Seeds or deepens liquidity. Owner-only; the demo has no LP shares.
    function addLiquidity(uint256 amount0, uint256 amount1) external {
        if (msg.sender != owner) revert NotOwner();
        token0.transferFrom(msg.sender, address(this), amount0);
        token1.transferFrom(msg.sender, address(this), amount1);
        reserve0 += amount0;
        reserve1 += amount1;
        _emitPrice();
    }

    function getAmountOut(bool zeroForOne, uint256 amountIn) public view returns (uint256) {
        return zeroForOne
            ? ParityMath.getAmountOut(amountIn, reserve0, reserve1, FEE_BPS)
            : ParityMath.getAmountOut(amountIn, reserve1, reserve0, FEE_BPS);
    }

    /// @notice Swaps `amountIn` of token0 (zeroForOne) or token1 for the other token.
    function swap(bool zeroForOne, uint256 amountIn, uint256 minOut, address to) external returns (uint256 amountOut) {
        if (amountIn == 0) revert ZeroAmount();
        amountOut = getAmountOut(zeroForOne, amountIn);
        if (amountOut < minOut || amountOut == 0) revert SlippageExceeded(amountOut, minOut);

        if (zeroForOne) {
            token0.transferFrom(msg.sender, address(this), amountIn);
            token1.transfer(to, amountOut);
            reserve0 += amountIn;
            reserve1 -= amountOut;
        } else {
            token1.transferFrom(msg.sender, address(this), amountIn);
            token0.transfer(to, amountOut);
            reserve1 += amountIn;
            reserve0 -= amountOut;
        }

        emit Swap(msg.sender, to, zeroForOne, amountIn, amountOut);
        _emitPrice();
    }

    /// @notice Re-publishes the current reserves as a fresh `PriceUpdate`. Permissionless and state-neutral.
    /// @dev Reactive Network only delivers events emitted after a subscription exists, and the pools are seeded
    ///      before the reactive contract is deployed. Calling `sync()` once after wiring tells the reactive
    ///      contract both prices, so the very first shock can already trigger a rebalance.
    function sync() external {
        _emitPrice();
    }

    /// @notice Spot price of token0 in token1, WAD-scaled.
    function price() external view returns (uint256) {
        return ParityMath.price(reserve0, reserve1);
    }

    function _emitPrice() internal {
        unchecked {
            ++seq;
        }
        emit PriceUpdate(seq, reserve0, reserve1, block.timestamp);
    }
}
