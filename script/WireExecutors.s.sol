// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ParityScript } from "./Base.s.sol";
import { ParityReactive } from "../src/reactive/ParityReactive.sol";

/// @notice Stage 4 (run on Reactive Lasna): point the reactive contract at both executors, which also
///         subscribes it to their Rebalanced / Skipped acknowledgements.
/// forge script script/WireExecutors.s.sol --rpc-url $LASNA_RPC --broadcast
contract WireExecutors is ParityScript {
    function run() external {
        require(block.chainid == LASNA, "run on Lasna");
        ParityReactive rc = ParityReactive(payable(_readAddress(_reactivePath(), ".reactive")));
        address exA = _readAddress(_executorPath(BASE_SEPOLIA), ".executor");
        address exB = _readAddress(_executorPath(UNICHAIN_SEPOLIA), ".executor");

        vm.startBroadcast(_key());
        rc.setExecutors(exA, exB);
        vm.stopBroadcast();
    }
}
