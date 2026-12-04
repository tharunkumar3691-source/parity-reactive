// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test, Vm } from "forge-std/Test.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";

import { DemoToken } from "../src/tokens/DemoToken.sol";
import { ParityPool } from "../src/origin/ParityPool.sol";
import { ParityExecutor } from "../src/destination/ParityExecutor.sol";
import { ParityReactive } from "../src/reactive/ParityReactive.sol";
import { MockSystemContract } from "./mocks/MockSystemContract.sol";
import { MockCallbackProxy } from "./mocks/MockCallbackProxy.sol";

/// @notice Simulates the Reactive Omni loop inside one EVM:
///         origin logs -> subscription match -> react() as SYSTEM -> callback requests -> proxy delivery -> ...
///         Logical chain ids are attached to emitters with `chainOf`.
abstract contract ParityHarness is Test {
    address internal constant SYSTEM_ADDR = 0x8888888888888888888888888888888888888888;

    uint256 internal constant BASE_SEPOLIA = 84532;
    uint256 internal constant UNICHAIN_SEPOLIA = 1301;

    uint256 internal constant SEED_ETH = 100 ether; // pETH per pool
    uint256 internal constant SEED_USD = 300_000 ether; // pUSD per pool -> price 3000
    uint256 internal constant INV_ETH = 50 ether; // executor inventory
    uint256 internal constant INV_USD = 150_000 ether;

    MockSystemContract internal sys;
    MockCallbackProxy internal proxyA;
    MockCallbackProxy internal proxyB;

    DemoToken internal ethA;
    DemoToken internal usdA;
    DemoToken internal ethB;
    DemoToken internal usdB;
    ParityPool internal poolA;
    ParityPool internal poolB;
    ParityExecutor internal exA;
    ParityExecutor internal exB;
    ParityReactive internal rc;

    mapping(address => uint256) internal chainOf;
    mapping(uint256 => MockCallbackProxy) internal proxyFor;

    uint256 internal reactCalls;
    uint256 internal callbacksDelivered;
    uint256 internal callbacksFailed;

    function setUp() public virtual {
        vm.warp(1_764_000_000);
        vm.recordLogs();

        MockSystemContract impl = new MockSystemContract();
        vm.etch(SYSTEM_ADDR, address(impl).code);
        sys = MockSystemContract(payable(SYSTEM_ADDR));

        proxyA = new MockCallbackProxy();
        proxyB = new MockCallbackProxy();
        proxyFor[BASE_SEPOLIA] = proxyA;
        proxyFor[UNICHAIN_SEPOLIA] = proxyB;

        (ethA, usdA, poolA) = _deployVenue();
        (ethB, usdB, poolB) = _deployVenue();
        chainOf[address(poolA)] = BASE_SEPOLIA;
        chainOf[address(poolB)] = UNICHAIN_SEPOLIA;

        // Like the real network, nothing emitted before the subscription exists is ever delivered.
        vm.getRecordedLogs();

        rc = new ParityReactive(BASE_SEPOLIA, address(poolA), UNICHAIN_SEPOLIA, address(poolB), defaultConfig());

        exA = new ParityExecutor(IPayable(payable(address(proxyA))), address(rc), poolA);
        exB = new ParityExecutor(IPayable(payable(address(proxyB))), address(rc), poolB);
        chainOf[address(exA)] = BASE_SEPOLIA;
        chainOf[address(exB)] = UNICHAIN_SEPOLIA;
        _fundExecutor(ethA, usdA, address(exA));
        _fundExecutor(ethB, usdB, address(exB));

        rc.setExecutors(address(exA), address(exB));

        // Deploy stage 7/8: re-publish both starting prices so the reactive contract knows them.
        poolA.sync();
        poolB.sync();
        pump();
    }

    function defaultConfig() internal pure virtual returns (ParityReactive.Config memory) {
        return ParityReactive.Config({
            thresholdBps: 100, // 1%
            slippageBps: 50, // 0.5%
            timeout: 120,
            cooldown: 60,
            callbackGasLimit: 500_000,
            maxIn0: 20 ether,
            maxIn1: 60_000 ether
        });
    }

    // ---------------------------------------------------------------------------------------------------------
    // Loop simulation
    // ---------------------------------------------------------------------------------------------------------

    /// @notice Runs react + callback delivery until the system is quiet.
    function pump() internal {
        for (uint256 iter; iter < 32; ++iter) {
            uint256 reacted = reactPending();
            uint256 delivered = deliverCallbacks();
            if (reacted == 0 && delivered == 0) return;
        }
        revert("pump: no quiescence");
    }

    /// @notice Delivers every recorded origin log to matching subscribers, without delivering callbacks.
    function reactPending() internal returns (uint256 n) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            uint256 cid = chainOf[logs[i].emitter];
            if (cid == 0) continue;
            IReactive.LogRecord memory rec = _toRecord(cid, logs[i]);
            address[] memory subs =
                sys.subscribersFor(cid, rec.contractAddress, rec.topic0, rec.topic1, rec.topic2, rec.topic3);
            for (uint256 j; j < subs.length; ++j) {
                vm.prank(SYSTEM_ADDR);
                IReactive(payable(subs[j])).react(rec);
                ++n;
                ++reactCalls;
            }
        }
    }

    /// @notice Delivers queued callback requests through the per-chain proxy.
    function deliverCallbacks() internal returns (uint256 n) {
        MockSystemContract.CallbackRequest[] memory cbs = sys.takeCallbacks();
        for (uint256 i; i < cbs.length; ++i) {
            MockCallbackProxy proxy = proxyFor[cbs[i].chainId];
            require(address(proxy) != address(0), "no proxy for chain");
            bool ok = proxy.deliver(cbs[i].sender, cbs[i].recipient, cbs[i].gasLimit, cbs[i].payload);
            ++n;
            ++callbacksDelivered;
            if (!ok) ++callbacksFailed;
        }
    }

    // ---------------------------------------------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------------------------------------------

    /// @notice A third-party trader swaps on a pool (the "shock" that opens a gap).
    function shock(ParityPool pool, bool zeroForOne, uint256 amountIn) internal returns (uint256 out) {
        DemoToken tin = zeroForOne ? pool.token0() : pool.token1();
        tin.mint(address(this), amountIn);
        tin.approve(address(pool), amountIn);
        out = pool.swap(zeroForOne, amountIn, 0, address(this));
    }

    function gapNow() internal view returns (uint256) {
        uint256 pa = poolA.price();
        uint256 pb = poolB.price();
        (uint256 hi, uint256 lo) = pa > pb ? (pa, pb) : (pb, pa);
        return ((hi - lo) * 10_000) / lo;
    }

    /// @notice Executor inventory marked to `px` (pUSD per pETH, WAD).
    function inventoryValue(uint256 px) internal view returns (uint256) {
        return _value(ethA, usdA, address(exA), px) + _value(ethB, usdB, address(exB), px);
    }

    function _value(DemoToken e, DemoToken u, address who, uint256 px) internal view returns (uint256) {
        return (e.balanceOf(who) * px) / 1e18 + u.balanceOf(who);
    }

    function _deployVenue() internal returns (DemoToken eth, DemoToken usd, ParityPool pool) {
        eth = new DemoToken("Parity ETH", "pETH");
        usd = new DemoToken("Parity USD", "pUSD");
        pool = new ParityPool(eth, usd);
        eth.mint(address(this), SEED_ETH);
        usd.mint(address(this), SEED_USD);
        eth.approve(address(pool), SEED_ETH);
        usd.approve(address(pool), SEED_USD);
        pool.addLiquidity(SEED_ETH, SEED_USD);
    }

    function _fundExecutor(DemoToken eth, DemoToken usd, address ex) internal {
        eth.mint(ex, INV_ETH);
        usd.mint(ex, INV_USD);
    }

    function _toRecord(uint256 chainId, Vm.Log memory l) internal view returns (IReactive.LogRecord memory r) {
        r.chainId = chainId;
        r.contractAddress = l.emitter;
        uint256 nt = l.topics.length;
        if (nt > 0) r.topic0 = uint256(l.topics[0]);
        if (nt > 1) r.topic1 = uint256(l.topics[1]);
        if (nt > 2) r.topic2 = uint256(l.topics[2]);
        if (nt > 3) r.topic3 = uint256(l.topics[3]);
        r.data = l.data;
        r.blockNumber = block.number;
        r.opCode = nt;
    }
}
