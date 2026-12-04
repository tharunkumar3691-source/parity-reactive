// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { ParityScript } from "./Base.s.sol";
import { DemoToken } from "../src/tokens/DemoToken.sol";
import { ParityPool } from "../src/origin/ParityPool.sol";
import { ParityExecutor } from "../src/destination/ParityExecutor.sol";

/// @notice Stage 3 (run on Base Sepolia and on Unichain Sepolia): the callback executor, authenticated to the
///         Lasna reactive contract, funded with native gas for callbacks and with token inventory.
/// forge script script/DeployExecutor.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast
contract DeployExecutor is ParityScript {
    function run() external {
        ParityPool pool = ParityPool(_readAddress(_venuePath(block.chainid), ".pool"));
        address rc = _readAddress(_reactivePath(), ".reactive");
        uint256 gasFund = vm.envOr("EXECUTOR_GAS_FUND", uint256(0.01 ether));
        uint256 invEth = vm.envOr("INVENTORY_ETH", uint256(50 ether));
        uint256 invUsd = vm.envOr("INVENTORY_USD", uint256(150_000 ether));

        vm.startBroadcast(_key());
        ParityExecutor ex =
            new ParityExecutor{ value: gasFund }(IPayable(payable(_callbackProxy(block.chainid))), rc, pool);
        DemoToken(address(pool.token0())).mint(address(ex), invEth);
        DemoToken(address(pool.token1())).mint(address(ex), invUsd);
        vm.stopBroadcast();

        string memory o = "executor";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "callbackProxy", _callbackProxy(block.chainid));
        string memory json = vm.serializeAddress(o, "executor", address(ex));
        vm.writeJson(json, _executorPath(block.chainid));
    }
}
