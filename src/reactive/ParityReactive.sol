// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { AbstractReactive } from "@reactive/src/base/AbstractReactive.sol";
import { ParityMath } from "../lib/ParityMath.sol";
import { ParityExecutor } from "../destination/ParityExecutor.sol";

/// @title ParityReactive
/// @notice Lives on Reactive Lasna. Watches the same `ParityPool` market on two chains (Base Sepolia and
///         Unichain Sepolia). When the two prices drift apart by more than `thresholdBps`, it requests one
///         callback per chain so each local `ParityExecutor` trades its pool toward the shared mid price.
///
///         The full loop is observable on-chain:
///           1. `PriceUpdate` on chain A             (origin event, origin timestamp)
///           2. `react()` on Lasna -> `GapDetected` + `RebalanceRequested` x2
///           3. `rebalance()` callbacks on A and B   (`Rebalanced` / `Skipped`, latency vs. origin timestamp)
///           4. `react()` on Lasna -> `LegAcked` x2 -> `LoopClosed`
///
/// @dev Only one rebalance is in flight at a time. A new one can't start until both legs are acknowledged, or
///      until `timeout` seconds pass (checked against Lasna's `block.timestamp`, never block counts).
contract ParityReactive is AbstractReactive {
    // ---------------------------------------------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------------------------------------------

    uint256 public constant POOL_FEE_BPS = 30;

    uint256 public constant PRICE_UPDATE_TOPIC0 = uint256(keccak256("PriceUpdate(uint256,uint256,uint256,uint256)"));
    uint256 public constant REBALANCED_TOPIC0 =
        uint256(keccak256("Rebalanced(uint256,bool,uint256,uint256,uint256,uint256,uint256,uint256,uint256)"));
    uint256 public constant SKIPPED_TOPIC0 = uint256(keccak256("Skipped(uint256,uint8,uint256,uint256,uint256,uint256)"));

    /// @dev `ParityExecutor.SkipReason.AtTarget`: the pool was already at the target when the callback landed.
    ///      Nothing failed, so it counts as a clean acknowledgement (no cooldown).
    uint256 private constant SKIP_AT_TARGET = 4;

    // ---------------------------------------------------------------------------------------------------------
    // Types & storage
    // ---------------------------------------------------------------------------------------------------------

    struct Venue {
        uint256 chainId;
        address pool;
        address executor;
        uint256 reserve0;
        uint256 reserve1;
        uint256 seq;
        uint256 timestamp;
    }

    struct Config {
        uint16 thresholdBps; // minimum gap that triggers a rebalance
        uint16 slippageBps; // tolerance applied to each leg's expected output
        uint32 timeout; // seconds before an unacknowledged epoch is abandoned
        uint32 cooldown; // seconds to wait after an epoch in which a leg was skipped
        uint64 callbackGasLimit;
        uint128 maxIn0; // per-leg cap when selling token0
        uint128 maxIn1; // per-leg cap when selling token1
    }

    address public immutable owner;

    Venue[2] internal _venues;
    Config public config;
    bool public paused;

    uint256 public epoch;
    uint256 public inFlightEpoch;
    uint8 public ackMask;
    uint8 public skipMask;
    uint256 public firedAt;
    uint256 public cooldownUntil;

    uint256 public rebalanceCount;
    uint256 public closedCount;
    uint256 public expiredCount;

    // ---------------------------------------------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------------------------------------------

    event PriceObserved(
        uint256 indexed chainId, uint256 indexed seq, uint256 price, uint256 originTimestamp, uint256 originBlock
    );
    event GapDetected(
        uint256 indexed epoch,
        uint256 priceA,
        uint256 priceB,
        uint256 gapBps,
        uint256 targetPrice,
        uint256 triggerChainId,
        uint256 triggerSeq,
        uint256 triggerTimestamp
    );
    event RebalanceRequested(
        uint256 indexed epoch,
        uint256 indexed chainId,
        address executor,
        bool zeroForOne,
        uint256 amountIn,
        uint256 minOut
    );
    event LegAcked(uint256 indexed epoch, uint256 indexed chainId, bool executed);
    event LoopClosed(uint256 indexed epoch, uint256 lasnaSeconds, bool fullyExecuted);
    event CooldownStarted(uint256 indexed epoch, uint256 until);
    event EpochExpired(uint256 indexed epoch);
    event ExecutorsSet(address executorA, address executorB);
    event ConfigSet(Config config);
    event PausedSet(bool paused);

    error NotOwner();
    error InvalidConfig();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    // ---------------------------------------------------------------------------------------------------------
    // Construction & admin
    // ---------------------------------------------------------------------------------------------------------

    constructor(uint256 chainA, address poolA, uint256 chainB, address poolB, Config memory config_) payable {
        owner = msg.sender;
        _validate(config_);
        config = config_;

        _venues[0].chainId = chainA;
        _venues[0].pool = poolA;
        _venues[1].chainId = chainB;
        _venues[1].pool = poolB;

        SYSTEM.subscribe(chainA, poolA, PRICE_UPDATE_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        SYSTEM.subscribe(chainB, poolB, PRICE_UPDATE_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    /// @notice Wires the executors (deployed after this contract, since they authenticate it) and subscribes to
    ///         their acknowledgement events.
    function setExecutors(address executorA, address executorB) external onlyOwner {
        for (uint256 i; i < 2; ++i) {
            Venue storage v = _venues[i];
            if (v.executor != address(0)) _ackSubscriptions(v.chainId, v.executor, false);
            v.executor = i == 0 ? executorA : executorB;
            _ackSubscriptions(v.chainId, v.executor, true);
        }
        emit ExecutorsSet(executorA, executorB);
    }

    function setConfig(Config calldata config_) external onlyOwner {
        _validate(config_);
        config = config_;
        emit ConfigSet(config_);
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit PausedSet(paused_);
    }

    /// @notice Manually abandons the in-flight epoch.
    function reset() external onlyOwner {
        if (inFlightEpoch != 0) {
            emit EpochExpired(inFlightEpoch);
            inFlightEpoch = 0;
            ackMask = 0;
            skipMask = 0;
            ++expiredCount;
        }
        cooldownUntil = 0;
    }

    function coverDebt() external {
        _coverDebt();
    }

    function withdraw(address payable to, uint256 amount) external onlyOwner {
        _pay(to, amount);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------------------

    function venue(uint256 i) external view returns (Venue memory) {
        return _venues[i];
    }

    function prices() public view returns (uint256 priceA, uint256 priceB, uint256 gap) {
        priceA = ParityMath.price(_venues[0].reserve0, _venues[0].reserve1);
        priceB = ParityMath.price(_venues[1].reserve0, _venues[1].reserve1);
        gap = ParityMath.gapBps(priceA, priceB);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Reactive entry point
    // ---------------------------------------------------------------------------------------------------------

    /// @inheritdoc IReactive
    function react(LogRecord memory log_) external onlySystem {
        if (log_.opCode != 2) return;

        if (log_.topic0 == PRICE_UPDATE_TOPIC0) {
            (bool found, uint256 i) = _match(log_.chainId, log_.contractAddress, true);
            if (found) _onPrice(i, log_);
        } else if (log_.topic0 == REBALANCED_TOPIC0 || log_.topic0 == SKIPPED_TOPIC0) {
            (bool found, uint256 i) = _match(log_.chainId, log_.contractAddress, false);
            if (found) {
                bool ok = log_.topic0 == REBALANCED_TOPIC0;
                if (!ok && log_.data.length >= 32) ok = abi.decode(log_.data, (uint256)) == SKIP_AT_TARGET;
                _onAck(i, log_.topic1, ok);
            }
        }
        // Anything else falls through: reverting as a filter would still be billed.
    }

    // ---------------------------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------------------------

    function _onPrice(uint256 i, LogRecord memory log_) internal {
        Venue storage v = _venues[i];
        uint256 seq = log_.topic1;
        if (seq <= v.seq) return; // stale or duplicate delivery

        (uint256 r0, uint256 r1, uint256 ts) = abi.decode(log_.data, (uint256, uint256, uint256));
        v.reserve0 = r0;
        v.reserve1 = r1;
        v.seq = seq;
        v.timestamp = ts;
        emit PriceObserved(v.chainId, seq, ParityMath.price(r0, r1), ts, log_.blockNumber);

        _expireIfStale();
        _evaluate(i);
    }

    function _onAck(uint256 i, uint256 ackEpoch, bool executed) internal {
        if (ackEpoch != inFlightEpoch || ackEpoch == 0) return;
        uint8 bit = uint8(1 << i);
        if (ackMask & bit != 0) return;
        ackMask |= bit;
        if (!executed) skipMask |= bit;
        emit LegAcked(ackEpoch, _venues[i].chainId, executed);

        if (ackMask == 3) {
            bool clean = skipMask == 0;
            emit LoopClosed(ackEpoch, block.timestamp - firedAt, clean);
            inFlightEpoch = 0;
            ackMask = 0;
            skipMask = 0;
            ++closedCount;
            if (clean) {
                // The gap may still be open (capped legs, or prices moved meanwhile): look again right away.
                _evaluate(i);
            } else {
                // A leg failed (slippage / inventory): back off instead of hammering a broken leg.
                cooldownUntil = block.timestamp + config.cooldown;
                emit CooldownStarted(ackEpoch, cooldownUntil);
            }
        }
    }

    function _expireIfStale() internal {
        if (inFlightEpoch != 0 && block.timestamp > firedAt + config.timeout) {
            emit EpochExpired(inFlightEpoch);
            inFlightEpoch = 0;
            ackMask = 0;
            skipMask = 0;
            ++expiredCount;
        }
    }

    /// @param trigger Index of the venue whose latest observation is evaluated (attribution for latency).
    function _evaluate(uint256 trigger) internal {
        if (paused || inFlightEpoch != 0 || block.timestamp < cooldownUntil) return;
        Venue storage a = _venues[0];
        Venue storage b = _venues[1];
        if (a.executor == address(0) || b.executor == address(0) || a.seq == 0 || b.seq == 0) return;

        (uint256 priceA, uint256 priceB, uint256 gap) = prices();
        Config memory cfg = config;
        if (gap < cfg.thresholdBps) return;

        uint256 target = (priceA + priceB) / 2;
        (bool zA, uint256 inA) = _legSize(a, target, cfg);
        (bool zB, uint256 inB) = _legSize(b, target, cfg);
        if (inA == 0 && inB == 0) return;

        uint256 ep = ++epoch;
        inFlightEpoch = ep;
        firedAt = block.timestamp;
        // A leg with nothing to do is pre-acknowledged.
        ackMask = (inA == 0 ? 1 : 0) | (inB == 0 ? 2 : 0);
        ++rebalanceCount;

        Venue storage t = _venues[trigger];
        emit GapDetected(ep, priceA, priceB, gap, target, t.chainId, t.seq, t.timestamp);

        if (inA != 0) _requestLeg(ep, a, zA, inA, target, cfg, t);
        if (inB != 0) _requestLeg(ep, b, zB, inB, target, cfg, t);
    }

    function _legSize(Venue storage v, uint256 target, Config memory cfg)
        internal
        view
        returns (bool zeroForOne, uint256 amountIn)
    {
        (zeroForOne, amountIn) = ParityMath.amountToReachPrice(v.reserve0, v.reserve1, target, POOL_FEE_BPS);
        uint256 cap = zeroForOne ? cfg.maxIn0 : cfg.maxIn1;
        if (amountIn > cap) amountIn = cap;
    }

    function _requestLeg(
        uint256 ep,
        Venue storage v,
        bool zeroForOne,
        uint256 amountIn,
        uint256 target,
        Config memory cfg,
        Venue storage t
    ) internal {
        uint256 expected = zeroForOne
            ? ParityMath.getAmountOut(amountIn, v.reserve0, v.reserve1, POOL_FEE_BPS)
            : ParityMath.getAmountOut(amountIn, v.reserve1, v.reserve0, POOL_FEE_BPS);
        uint256 minOut = (expected * (ParityMath.BPS - cfg.slippageBps)) / ParityMath.BPS;

        // First argument is a placeholder: the network overwrites it with this contract's address.
        bytes memory payload = abi.encodeCall(
            ParityExecutor.rebalance,
            (
                address(0),
                ParityExecutor.Order({
                    epoch: ep,
                    zeroForOne: zeroForOne,
                    amountIn: amountIn,
                    minOut: minOut,
                    targetPrice: target,
                    triggerChainId: t.chainId,
                    triggerSeq: t.seq,
                    triggerTimestamp: t.timestamp
                })
            )
        );

        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: v.chainId,
                recipient: v.executor,
                gasLimit: cfg.callbackGasLimit,
                payload: payload
            })
        );

        emit RebalanceRequested(ep, v.chainId, v.executor, zeroForOne, amountIn, minOut);
    }

    function _match(uint256 chainId, address emitter, bool isPool) internal view returns (bool, uint256) {
        for (uint256 i; i < 2; ++i) {
            Venue storage v = _venues[i];
            if (v.chainId == chainId && (isPool ? v.pool : v.executor) == emitter) return (true, i);
        }
        return (false, 0);
    }

    function _ackSubscriptions(uint256 chainId, address executor, bool on) internal {
        if (on) {
            SYSTEM.subscribe(chainId, executor, REBALANCED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
            SYSTEM.subscribe(chainId, executor, SKIPPED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        } else {
            SYSTEM.unsubscribe(chainId, executor, REBALANCED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
            SYSTEM.unsubscribe(chainId, executor, SKIPPED_TOPIC0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        }
    }

    function _validate(Config memory c) internal pure {
        if (
            c.thresholdBps == 0 || c.slippageBps >= ParityMath.BPS || c.timeout == 0 || c.callbackGasLimit < 100_000
        ) revert InvalidConfig();
    }
}
