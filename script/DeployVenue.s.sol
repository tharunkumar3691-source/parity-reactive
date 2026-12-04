// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ParityScript } from "./Base.s.sol";
import { DemoToken } from "../src/tokens/DemoToken.sol";
import { ParityPool } from "../src/origin/ParityPool.sol";

/// @notice Stage 1 (run on Base Sepolia and on Unichain Sepolia): demo tokens + pool, seeded at 3000 pUSD/pETH.
/// forge script script/DeployVenue.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast
contract DeployVenue is ParityScript {
    function run() external {
        uint256 seedEth = vm.envOr("SEED_ETH", uint256(100 ether));
        uint256 seedUsd = vm.envOr("SEED_USD", uint256(300_000 ether));

        uint256 key = _key();
        address deployer = vm.addr(key); // in scripts msg.sender is not the broadcaster
        vm.startBroadcast(key);
        DemoToken eth = new DemoToken("Parity ETH", "pETH");
        DemoToken usd = new DemoToken("Parity USD", "pUSD");
        ParityPool pool = new ParityPool(eth, usd);
        eth.mint(deployer, seedEth);
        usd.mint(deployer, seedUsd);
        eth.approve(address(pool), seedEth);
        usd.approve(address(pool), seedUsd);
        pool.addLiquidity(seedEth, seedUsd);
        vm.stopBroadcast();

        string memory o = "venue";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "token0", address(eth));
        vm.serializeAddress(o, "token1", address(usd));
        string memory json = vm.serializeAddress(o, "pool", address(pool));
        vm.writeJson(json, _venuePath(block.chainid));
    }
}
