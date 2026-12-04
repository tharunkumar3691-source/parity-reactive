// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script } from "forge-std/Script.sol";

/// @notice Shared deployment helpers. Addresses are written to ./deployments/*.json so later stages, the
///         probe script and the dashboard can find them.
abstract contract ParityScript is Script {
    uint256 internal constant LASNA = 5318007;
    uint256 internal constant BASE_SEPOLIA = 84532;
    uint256 internal constant UNICHAIN_SEPOLIA = 1301;

    function _key() internal view returns (uint256) {
        return vm.envUint("PRIVATE_KEY");
    }

    /// @dev DEPLOYMENTS_DIR=deployments-local keeps local end-to-end runs apart from the testnet addresses.
    function _dir() internal view returns (string memory) {
        return string.concat(vm.projectRoot(), "/", vm.envOr("DEPLOYMENTS_DIR", string("deployments")), "/");
    }

    function _venuePath(uint256 chainId) internal view returns (string memory) {
        return string.concat(_dir(), "venue-", vm.toString(chainId), ".json");
    }

    function _executorPath(uint256 chainId) internal view returns (string memory) {
        return string.concat(_dir(), "executor-", vm.toString(chainId), ".json");
    }

    function _reactivePath() internal view returns (string memory) {
        return string.concat(_dir(), "reactive-", vm.toString(LASNA), ".json");
    }

    function _readAddress(string memory path, string memory key) internal view returns (address) {
        return vm.parseJsonAddress(vm.readFile(path), key);
    }

    /// @notice Callback proxy per destination chain (Reactive docs, Origins & Destinations, testnet table).
    function _callbackProxy(uint256 chainId) internal pure returns (address) {
        if (chainId == BASE_SEPOLIA) return 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
        if (chainId == UNICHAIN_SEPOLIA) return 0x775c9B990ADe401060B78D0e98684eEf8d2466C1;
        if (chainId == 11155111) return 0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4;
        revert("unsupported destination chain");
    }
}
