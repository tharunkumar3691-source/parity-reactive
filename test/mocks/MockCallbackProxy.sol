// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice Omni-style callback proxy mock: overwrites the payload's first argument with the requesting reactive
///         contract's address, then calls the recipient. One instance stands in for each destination chain.
contract MockCallbackProxy {
    event CallbackFailure(address indexed recipient, bytes reason);

    receive() external payable {}

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function deliver(address sender, address recipient, uint64 gasLimit, bytes memory payload)
        external
        returns (bool ok)
    {
        require(payload.length >= 36, "payload too short");
        assembly {
            // payload layout: [len][selector(4)][arg0(32)]... -> arg0 lives at payload + 32 + 4.
            mstore(add(payload, 36), sender)
        }
        bytes memory ret;
        (ok, ret) = recipient.call{ gas: gasLimit }(payload);
        if (!ok) emit CallbackFailure(recipient, ret);
    }
}
