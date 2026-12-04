// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { AbstractCallback } from "@reactive/src/base/AbstractCallback.sol";
import { DemoToken } from "../tokens/DemoToken.sol";
import { ParityPool } from "../origin/ParityPool.sol";
import { ParityMath } from "../lib/ParityMath.sol";

/// @title ParityExecutor
/// @notice Callback contract deployed next to a `ParityPool`. It holds inventory of both tokens and, when the
///         Lasna reactive contract detects a cross-chain price gap, swaps against the local pool to pull its
///         price back to the cross-chain target.
/// @dev Every callback ends in exactly one `Rebalanced` or `Skipped` event. The reactive contract subscribes to
///      both, which closes the loop (origin event -> react -> callback -> ack event -> react) and releases the
///      in-flight lock. A callback never reverts on business conditions, so the loop always closes.
///
///      The reactive contract sizes each leg from its own view of the pool, which can be a few seconds old by the
///      time the callback lands. The executor therefore re-sizes against *live* reserves: it never trades more
///      than requested, never pushes the price past the target, and skips (benignly) if the pool is already there.
contract ParityExecutor is AbstractCallback {
    enum SkipReason {
        None,
        Duplicate,
        InsufficientInventory,
        Slippage,
        AtTarget
    }

    /// @notice Callback order, built by `ParityReactive`.
    struct Order {
        uint256 epoch; // reactive-side epoch id, shared by both legs
        bool zeroForOne; // true: sell token0 (pETH) into the pool
        uint256 amountIn; // maximum input, as sized on Lasna
        uint256 minOut; // minimum output for `amountIn`; scaled down pro rata if the leg is re-sized
        uint256 targetPrice; // cross-chain mid price the leg should move the pool toward (WAD)
        uint256 triggerChainId; // chain whose PriceUpdate opened the gap
        uint256 triggerSeq; // pool sequence number of that PriceUpdate
        uint256 triggerTimestamp; // origin block.timestamp of that PriceUpdate
    }

    ParityPool public immutable pool;
    DemoToken public immutable token0;
    DemoToken public immutable token1;
    address public immutable owner;

    /// @notice Epochs already handled; the reactive contract never reuses one.
    mapping(uint256 => bool) public handled;

    uint256 public executedCount;
    uint256 public skippedCount;
    /// @notice Latest origin-to-execution latency in seconds (also emitted per callback).
    uint256 public lastLatency;
    uint256 public lastEpoch;

    /// @param latency `block.timestamp - triggerTimestamp`, seconds, measured on this chain.
    event Rebalanced(
        uint256 indexed epoch,
        bool zeroForOne,
        uint256 amountIn,
        uint256 amountOut,
        uint256 priceAfter,
        uint256 triggerChainId,
        uint256 triggerSeq,
        uint256 triggerTimestamp,
        uint256 latency
    );

    event Skipped(
        uint256 indexed epoch,
        SkipReason reason,
        uint256 triggerChainId,
        uint256 triggerSeq,
        uint256 triggerTimestamp,
        uint256 latency
    );

    error NotOwner();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @param callbackProxy_ Reactive callback proxy on this chain.
    /// @param reactive_ The `ParityReactive` contract on Lasna allowed to drive this executor.
    constructor(IPayable callbackProxy_, address reactive_, ParityPool pool_)
        payable
        AbstractCallback(callbackProxy_, reactive_)
    {
        pool = pool_;
        token0 = pool_.token0();
        token1 = pool_.token1();
        owner = msg.sender;
    }

    /// @notice Callback entry point. The first argument is overwritten by the network with the requesting
    ///         reactive contract's address.
    function rebalance(address reactive_, Order calldata o)
        external
        onlyServiceProvider
        onlyCallbackSender(reactive_)
    {
        uint256 latency = block.timestamp > o.triggerTimestamp ? block.timestamp - o.triggerTimestamp : 0;
        lastLatency = latency;
        lastEpoch = o.epoch;

        if (handled[o.epoch]) return _skip(o, SkipReason.Duplicate, latency);
        handled[o.epoch] = true;

        // Re-size against live reserves.
        (bool liveDir, uint256 liveAmount) = ParityMath.amountToReachPrice(
            pool.reserve0(), pool.reserve1(), o.targetPrice, pool.FEE_BPS()
        );
        if (liveAmount == 0 || liveDir != o.zeroForOne) return _skip(o, SkipReason.AtTarget, latency);
        uint256 amountIn = liveAmount < o.amountIn ? liveAmount : o.amountIn;
        uint256 minOut = o.amountIn == 0 ? 0 : (o.minOut * amountIn) / o.amountIn;

        DemoToken tokenIn = o.zeroForOne ? token0 : token1;
        if (tokenIn.balanceOf(address(this)) < amountIn) return _skip(o, SkipReason.InsufficientInventory, latency);

        tokenIn.approve(address(pool), amountIn);
        try pool.swap(o.zeroForOne, amountIn, minOut, address(this)) returns (uint256 amountOut) {
            _executed(o, amountIn, amountOut, latency);
        } catch {
            tokenIn.approve(address(pool), 0);
            _skip(o, SkipReason.Slippage, latency);
        }
    }

    /// @notice Settles any outstanding callback debt from this contract's balance.
    function coverDebt() external {
        _coverDebt();
    }

    function withdrawToken(DemoToken token, address to, uint256 amount) external onlyOwner {
        token.transfer(to, amount);
    }

    function withdrawNative(address payable to, uint256 amount) external onlyOwner {
        _pay(to, amount);
    }

    function _executed(Order calldata o, uint256 amountIn, uint256 amountOut, uint256 latency) internal {
        unchecked {
            ++executedCount;
        }
        emit Rebalanced(
            o.epoch,
            o.zeroForOne,
            amountIn,
            amountOut,
            pool.price(),
            o.triggerChainId,
            o.triggerSeq,
            o.triggerTimestamp,
            latency
        );
    }

    function _skip(Order calldata o, SkipReason reason, uint256 latency) internal {
        unchecked {
            ++skippedCount;
        }
        emit Skipped(o.epoch, reason, o.triggerChainId, o.triggerSeq, o.triggerTimestamp, latency);
    }
}
