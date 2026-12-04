// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ParityScript } from "./Base.s.sol";
import { ParityPool } from "../src/origin/ParityPool.sol";

/// @notice Stage 7 (run on Base Sepolia and on Unichain Sepolia, after wiring): re-publish each pool's price so
///         the reactive contract, which only sees events emitted after it subscribed, learns both starting prices.
/// forge script script/SyncPools.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast
contract SyncPools is ParityScript {
    function run() external {
        ParityPool pool = ParityPool(_readAddress(_venuePath(block.chainid), ".pool"));
        vm.startBroadcast(_key());
        pool.sync();
        vm.stopBroadcast();
    }
}
