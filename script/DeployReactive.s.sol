// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ParityScript } from "./Base.s.sol";
import { ParityReactive } from "../src/reactive/ParityReactive.sol";

/// @notice Stage 2 (run on Reactive Lasna): the reactive contract watching both pools.
/// forge script script/DeployReactive.s.sol --rpc-url $LASNA_RPC --broadcast
contract DeployReactive is ParityScript {
    function run() external {
        require(block.chainid == LASNA, "run on Lasna");
        address poolA = _readAddress(_venuePath(BASE_SEPOLIA), ".pool");
        address poolB = _readAddress(_venuePath(UNICHAIN_SEPOLIA), ".pool");

        ParityReactive.Config memory cfg = ParityReactive.Config({
            thresholdBps: uint16(vm.envOr("THRESHOLD_BPS", uint256(100))),
            slippageBps: uint16(vm.envOr("SLIPPAGE_BPS", uint256(50))),
            timeout: uint32(vm.envOr("TIMEOUT_SECONDS", uint256(180))),
            cooldown: uint32(vm.envOr("COOLDOWN_SECONDS", uint256(60))),
            callbackGasLimit: uint64(vm.envOr("CALLBACK_GAS_LIMIT", uint256(400_000))),
            maxIn0: uint128(vm.envOr("MAX_IN_ETH", uint256(20 ether))),
            maxIn1: uint128(vm.envOr("MAX_IN_USD", uint256(60_000 ether)))
        });
        uint256 fund = vm.envOr("REACTIVE_FUND", uint256(2 ether)); // lREACT

        vm.startBroadcast(_key());
        ParityReactive rc = new ParityReactive{ value: fund }(BASE_SEPOLIA, poolA, UNICHAIN_SEPOLIA, poolB, cfg);
        vm.stopBroadcast();

        string memory o = "reactive";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        string memory json = vm.serializeAddress(o, "reactive", address(rc));
        vm.writeJson(json, _reactivePath());
    }
}
