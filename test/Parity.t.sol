// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { AbstractPayer } from "@reactive/src/base/AbstractPayer.sol";
import { AbstractCallback } from "@reactive/src/base/AbstractCallback.sol";

import { ParityHarness } from "./ParityHarness.sol";
import { ParityReactive } from "../src/reactive/ParityReactive.sol";
import { ParityExecutor } from "../src/destination/ParityExecutor.sol";
import { ParityMath } from "../src/lib/ParityMath.sol";
import { MockSystemContract } from "./mocks/MockSystemContract.sol";

contract ParityTest is ParityHarness {
    // ---------------------------------------------------------------------------------------------------------
    // Wiring
    // ---------------------------------------------------------------------------------------------------------

    function test_subscriptionsRegistered() public view {
        // 2 pool PriceUpdate subscriptions + (Rebalanced, Skipped) x 2 executors.
        assertEq(sys.subscriptionCount(), 6);
    }

    function test_seedPricesObserved() public view {
        (uint256 pa, uint256 pb, uint256 gap) = rc.prices();
        assertEq(pa, 3000e18);
        assertEq(pb, 3000e18);
        assertEq(gap, 0);
        assertEq(rc.venue(0).seq, 2); // seed (never delivered) + sync
        assertEq(rc.venue(1).seq, 2);
        assertEq(rc.epoch(), 0);
    }

    /// @notice Regression for the local rehearsal: pools seeded before the reactive contract subscribes are
    ///         invisible to it, so a first shock is ignored until the other venue's price is (re)published.
    function test_unknownVenueBlocksTriggerUntilSynced() public {
        ParityReactive rc2 =
            new ParityReactive(BASE_SEPOLIA, address(poolA), UNICHAIN_SEPOLIA, address(poolB), defaultConfig());
        rc2.setExecutors(address(exA), address(exB));
        vm.getRecordedLogs(); // nothing earlier reaches rc2

        shock(poolA, true, 5 ether);
        reactPending();
        assertEq(rc2.venue(1).seq, 0, "B never observed");
        assertEq(rc2.epoch(), 0, "no trigger with one price unknown");

        poolB.sync();
        reactPending();
        assertEq(rc2.epoch(), 1, "sync made B known and the gap fired");
    }

    function test_setExecutorsTwiceKeepsSubscriptionCount() public {
        rc.setExecutors(address(exA), address(exB));
        assertEq(sys.subscriptionCount(), 6);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Happy path: the full loop
    // ---------------------------------------------------------------------------------------------------------

    function test_smallMoveDoesNotTrigger() public {
        shock(poolA, true, 0.2 ether); // ~0.4% move, under the 1% threshold
        pump();
        assertEq(rc.epoch(), 0);
        assertEq(callbacksDelivered, 0);
    }

    function test_gapTriggersBothLegsAndCloses() public {
        shock(poolA, true, 5 ether); // dump pETH on Base Sepolia: price A ~ -9.3%
        assertGt(gapNow(), 900);

        pump();

        assertEq(rc.epoch(), 1, "one rebalance");
        assertEq(rc.closedCount(), 1, "loop closed");
        assertEq(rc.inFlightEpoch(), 0, "lock released");
        assertEq(exA.executedCount(), 1);
        assertEq(exB.executedCount(), 1);
        assertEq(callbacksFailed, 0);
        assertLt(gapNow(), 100, "gap closed below threshold");
        // Leg directions: A was cheap -> buy pETH with pUSD; B was rich -> sell pETH.
        assertGt(ethA.balanceOf(address(exA)), INV_ETH);
        assertLt(ethB.balanceOf(address(exB)), INV_ETH);
    }

    function test_reactiveViewMatchesChainsAfterLoop() public {
        shock(poolB, false, 40_000 ether); // pump pETH price on Unichain
        pump();
        assertEq(rc.venue(0).reserve0, poolA.reserve0());
        assertEq(rc.venue(1).reserve1, poolB.reserve1());
        assertEq(rc.venue(0).seq, poolA.seq());
        assertEq(rc.venue(1).seq, poolB.seq());
    }

    function test_rebalanceIsProfitableAtMidPrice() public {
        shock(poolA, true, 8 ether);
        pump();
        uint256 px = (poolA.price() + poolB.price()) / 2;
        uint256 before = 2 * ((INV_ETH * px) / 1e18 + INV_USD);
        assertGt(inventoryValue(px), before, "executors bought low and sold high");
    }

    function test_latencyThreadedThroughCallback() public {
        vm.warp(block.timestamp + 10);
        shock(poolA, true, 5 ether);
        uint256 originTs = block.timestamp;
        reactPending(); // Lasna reacts
        vm.warp(originTs + 3); // network takes 3s to land the callbacks
        deliverCallbacks();
        assertEq(exA.lastLatency(), 3);
        assertEq(exB.lastLatency(), 3);
        assertEq(exA.lastEpoch(), 1);
        pump();
        assertEq(rc.closedCount(), 1);
    }

    function test_cappedLegsChainEpochsUntilClosed() public {
        ParityReactive.Config memory c = defaultConfig();
        c.maxIn0 = 1 ether;
        c.maxIn1 = 3_000 ether;
        rc.setConfig(c);

        shock(poolA, true, 10 ether);
        pump();

        assertGt(rc.epoch(), 1, "needed several capped rounds");
        assertEq(rc.closedCount(), rc.epoch());
        assertLt(gapNow(), 100);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Safety
    // ---------------------------------------------------------------------------------------------------------

    function test_reactOnlyFromSystem() public {
        IReactive.LogRecord memory rec;
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM_ADDR));
        rc.react(rec);
    }

    function _order(uint256 epoch_, bool zeroForOne, uint256 amountIn, uint256 target)
        internal
        view
        returns (ParityExecutor.Order memory)
    {
        return ParityExecutor.Order({
            epoch: epoch_,
            zeroForOne: zeroForOne,
            amountIn: amountIn,
            minOut: 0,
            targetPrice: target,
            triggerChainId: BASE_SEPOLIA,
            triggerSeq: 1,
            triggerTimestamp: block.timestamp
        });
    }

    function test_executorRejectsDirectCall() public {
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), address(proxyA)));
        exA.rebalance(address(rc), _order(99, true, 1 ether, 2900e18));
    }

    function test_executorRejectsForeignReactiveContract() public {
        address impostor = address(0xBAD);
        vm.prank(address(proxyA));
        vm.expectRevert(abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, impostor, address(rc)));
        exA.rebalance(impostor, _order(99, true, 1 ether, 2900e18));
    }

    function test_foreignReactiveViaProxyFails() public {
        bytes memory payload = abi.encodeCall(ParityExecutor.rebalance, (address(0), _order(7, true, 1 ether, 2900e18)));
        bool ok = proxyA.deliver(address(0xBAD), address(exA), 500_000, payload);
        assertFalse(ok);
        assertEq(exA.executedCount(), 0);
    }

    function test_staleSequenceIgnored() public {
        IReactive.LogRecord memory rec;
        rec.chainId = BASE_SEPOLIA;
        rec.contractAddress = address(poolA);
        rec.topic0 = rc.PRICE_UPDATE_TOPIC0();
        rec.topic1 = 1; // same seq as the seed update
        rec.opCode = 2;
        rec.data = abi.encode(uint256(1 ether), uint256(1 ether), block.timestamp);
        vm.prank(SYSTEM_ADDR);
        rc.react(rec);
        assertEq(rc.venue(0).reserve0, SEED_ETH);
    }

    function test_spoofedEmitterIgnored() public {
        IReactive.LogRecord memory rec;
        rec.chainId = BASE_SEPOLIA;
        rec.contractAddress = address(0xBEEF); // not our pool
        rec.topic0 = rc.PRICE_UPDATE_TOPIC0();
        rec.topic1 = 50;
        rec.opCode = 2;
        rec.data = abi.encode(uint256(1 ether), uint256(1 ether), block.timestamp);
        vm.prank(SYSTEM_ADDR);
        rc.react(rec);
        assertEq(rc.venue(0).seq, 2);
        assertEq(sys.pendingCount(), 0);
    }

    function test_ackFromWrongChainIgnored() public {
        shock(poolA, true, 5 ether);
        reactPending();
        sys.takeCallbacks(); // drop the real callbacks
        IReactive.LogRecord memory rec;
        rec.chainId = UNICHAIN_SEPOLIA; // exA lives on Base Sepolia
        rec.contractAddress = address(exA);
        rec.topic0 = rc.REBALANCED_TOPIC0();
        rec.topic1 = 1;
        rec.opCode = 2;
        vm.prank(SYSTEM_ADDR);
        rc.react(rec);
        assertEq(rc.ackMask(), 0);
        assertEq(rc.inFlightEpoch(), 1);
    }

    function test_onlyOwnerAdmin() public {
        vm.startPrank(address(0xA11CE));
        vm.expectRevert(ParityReactive.NotOwner.selector);
        rc.setConfig(defaultConfig());
        vm.expectRevert(ParityReactive.NotOwner.selector);
        rc.setExecutors(address(1), address(2));
        vm.expectRevert(ParityReactive.NotOwner.selector);
        rc.setPaused(true);
        vm.expectRevert(ParityExecutor.NotOwner.selector);
        exA.withdrawToken(ethA, address(0xA11CE), 1);
        vm.stopPrank();
    }

    function test_invalidConfigRejected() public {
        ParityReactive.Config memory c = defaultConfig();
        c.thresholdBps = 0;
        vm.expectRevert(ParityReactive.InvalidConfig.selector);
        rc.setConfig(c);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Failure handling: the loop always closes
    // ---------------------------------------------------------------------------------------------------------

    function test_slippageSkipsLegButLoopCloses() public {
        shock(poolA, true, 5 ether); // A cheap
        reactPending(); // epoch 1 requested: exA buys pETH on A, exB sells pETH on B
        // Before the callback lands on A, someone else buys pETH there and moves the price against exA
        // (still below target, so the leg is re-sized but its fill is >0.5% worse than quoted).
        shock(poolA, false, 6_000 ether);
        deliverCallbacks();
        pump();

        assertEq(exA.skippedCount(), 1, "leg A skipped on slippage");
        assertEq(exB.executedCount(), 1, "leg B executed");
        assertEq(rc.closedCount(), 1);
        assertEq(rc.inFlightEpoch(), 0);
        assertGt(rc.cooldownUntil(), block.timestamp, "cooldown armed");
        assertEq(rc.epoch(), 1, "no hot retry during cooldown");
    }

    function test_staleViewSkipsAtTargetWithoutCooldown() public {
        shock(poolA, true, 5 ether);
        reactPending(); // legs sized from Lasna's view: A ~2721, B 3000, target ~2860
        (uint256 pa, uint256 pb,) = rc.prices();
        uint256 target = (pa + pb) / 2;
        // Someone else arbitrages pool A to the target before our callback lands.
        (bool z, uint256 amt) = ParityMath.amountToReachPrice(poolA.reserve0(), poolA.reserve1(), target, 30);
        shock(poolA, z, amt);
        deliverCallbacks();
        pump();

        assertEq(exA.skippedCount(), 1, "leg A had nothing left to do");
        assertEq(exA.executedCount(), 0);
        assertEq(exB.executedCount(), 1);
        assertEq(rc.closedCount(), 1);
        assertEq(rc.cooldownUntil(), 0, "an at-target skip is benign: no cooldown");
        assertLt(gapNow(), 100);
    }

    function test_resizedLegNeverOvershootsTarget() public {
        ParityReactive.Config memory c = defaultConfig();
        c.slippageBps = 300; // loose enough that the re-sized leg still fills
        rc.setConfig(c);

        shock(poolA, true, 5 ether);
        reactPending();
        (uint256 pa, uint256 pb,) = rc.prices();
        uint256 target = (pa + pb) / 2;
        shock(poolA, false, 3_000 ether); // a third party closes part of A's gap first
        deliverCallbacks();

        assertEq(exA.executedCount(), 1);
        uint256 after_ = poolA.price();
        assertLe(after_, target + target / 1000, "did not push A past the target");
        assertGe(after_, target - target / 1000, "still reached the target");
    }

    function test_missingInventoryBacksOffThenRetries() public {
        exA.withdrawToken(usdA, address(this), INV_USD); // exA can't buy pETH any more
        shock(poolA, true, 5 ether);
        pump();

        assertEq(exA.skippedCount(), 1);
        assertEq(rc.epoch(), 1, "cooldown prevents a callback storm");

        // Restock, wait out the cooldown, and let the next price tick re-trigger.
        usdA.mint(address(exA), INV_USD);
        vm.warp(block.timestamp + 61);
        shock(poolB, true, 0.01 ether);
        pump();

        assertEq(rc.epoch(), 2);
        assertLt(gapNow(), 100);
    }

    function test_inFlightSuppressesSecondTrigger() public {
        shock(poolA, true, 5 ether);
        reactPending();
        assertEq(rc.inFlightEpoch(), 1);
        shock(poolB, false, 20_000 ether); // widen the gap while epoch 1 is in flight
        reactPending();
        assertEq(rc.epoch(), 1, "no second epoch while in flight");
        assertEq(sys.pendingCount(), 2, "still only the two original legs");
        pump(); // epoch 1 lands, loop closes, re-evaluation picks up the remaining gap
        assertEq(rc.inFlightEpoch(), 0);
        assertLt(gapNow(), 100);
    }

    function test_lostCallbacksExpireAfterTimeout() public {
        shock(poolA, true, 5 ether);
        reactPending();
        sys.takeCallbacks(); // callbacks never arrive
        assertEq(rc.inFlightEpoch(), 1);

        vm.warp(block.timestamp + 121);
        shock(poolB, true, 0.01 ether); // any new tick checks the timeout
        reactPending();

        assertEq(rc.expiredCount(), 1);
        assertEq(rc.epoch(), 2, "a fresh epoch replaces the expired one");
    }

    function test_pausedDoesNotTrigger() public {
        rc.setPaused(true);
        shock(poolA, true, 5 ether);
        pump();
        assertEq(rc.epoch(), 0);
    }

    function test_duplicateEpochSkipped() public {
        shock(poolA, true, 5 ether);
        reactPending();
        // Re-deliver each queued callback twice (e.g. a network retry).
        MockSystemContract.CallbackRequest[] memory cbs = sys.takeCallbacks();
        for (uint256 r; r < 2; ++r) {
            for (uint256 i; i < cbs.length; ++i) {
                proxyFor[cbs[i].chainId].deliver(cbs[i].sender, cbs[i].recipient, cbs[i].gasLimit, cbs[i].payload);
            }
        }
        assertEq(exA.executedCount(), 1);
        assertEq(exA.skippedCount(), 1);
        pump();
        assertEq(rc.closedCount(), 1);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Fuzz
    // ---------------------------------------------------------------------------------------------------------

    function testFuzz_anyShockConverges(uint256 size, bool onA, bool sellEth) public {
        uint256 amountIn = sellEth ? bound(size, 1 ether, 15 ether) : bound(size, 3_000 ether, 45_000 ether);
        shock(onA ? poolA : poolB, sellEth, amountIn);
        pump();

        assertEq(rc.inFlightEpoch(), 0);
        assertEq(callbacksFailed, 0);
        assertEq(exA.skippedCount() + exB.skippedCount(), 0);
        assertLt(gapNow(), 100);
    }

    function testFuzz_amountToReachPriceHitsTarget(uint256 r0, uint256 r1, uint256 t) public pure {
        r0 = bound(r0, 1 ether, 1_000_000 ether);
        r1 = bound(r1, 1 ether, 1_000_000_000 ether);
        uint256 p = ParityMath.price(r0, r1);
        vm.assume(p > 1e9);
        t = bound(t, p / 2, p * 2);
        (bool z, uint256 amountIn) = ParityMath.amountToReachPrice(r0, r1, t, 30);
        vm.assume(amountIn > 0);
        uint256 out = z ? ParityMath.getAmountOut(amountIn, r0, r1, 30) : ParityMath.getAmountOut(amountIn, r1, r0, 30);
        (uint256 n0, uint256 n1) = z ? (r0 + amountIn, r1 - out) : (r0 - out, r1 + amountIn);
        uint256 np = ParityMath.price(n0, n1);
        // Lands within 0.1% of the target.
        assertLe(ParityMath.gapBps(np, t), 10);
    }
}
