// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";

/// @notice Omni-style system contract mock. Etched at 0x8888...8888 by the test harness.
///         Records subscriptions and callback requests; never charges.
contract MockSystemContract {
    uint256 internal constant REACTIVE_IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;

    struct Subscription {
        address subscriber;
        uint256 chainId;
        address contractAddress;
        uint256 topic0;
        uint256 topic1;
        uint256 topic2;
        uint256 topic3;
    }

    struct CallbackRequest {
        address sender;
        uint256 chainId;
        address recipient;
        uint64 gasLimit;
        bytes payload;
    }

    Subscription[] internal _subs;
    CallbackRequest[] internal _pending;

    event CallbackRequest_(uint256 indexed chainId, address indexed sender, address indexed recipient);

    receive() external payable {}

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function subscribe(uint256 chainId, address c, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        _subs.push(Subscription(msg.sender, chainId, c, t0, t1, t2, t3));
    }

    function unsubscribe(uint256 chainId, address c, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        for (uint256 i; i < _subs.length; ++i) {
            Subscription storage s = _subs[i];
            if (
                s.subscriber == msg.sender && s.chainId == chainId && s.contractAddress == c && s.topic0 == t0
                    && s.topic1 == t1 && s.topic2 == t2 && s.topic3 == t3
            ) {
                _subs[i] = _subs[_subs.length - 1];
                _subs.pop();
                return;
            }
        }
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        _pending.push(CallbackRequest(msg.sender, c.chainId, c.recipient, c.gasLimit, c.payload));
        emit CallbackRequest_(c.chainId, msg.sender, c.recipient);
    }

    function requestCallback(ISystemContract.CallbackVersion, bytes memory config) external {
        ISystemContract.CallbackConfiguration_V_1_0 memory c =
            abi.decode(config, (ISystemContract.CallbackConfiguration_V_1_0));
        _pending.push(CallbackRequest(msg.sender, c.chainId, c.recipient, c.gasLimit, c.payload));
    }

    // ----- harness helpers -----

    function subscriptionCount() external view returns (uint256) {
        return _subs.length;
    }

    function subscribersFor(uint256 chainId, address c, uint256 t0, uint256 t1, uint256 t2, uint256 t3)
        external
        view
        returns (address[] memory out)
    {
        address[] memory tmp = new address[](_subs.length);
        uint256 n;
        for (uint256 i; i < _subs.length; ++i) {
            Subscription storage s = _subs[i];
            if (
                (s.chainId == 0 || s.chainId == chainId) && (s.contractAddress == address(0) || s.contractAddress == c)
                    && (s.topic0 == REACTIVE_IGNORE || s.topic0 == t0) && (s.topic1 == REACTIVE_IGNORE || s.topic1 == t1)
                    && (s.topic2 == REACTIVE_IGNORE || s.topic2 == t2) && (s.topic3 == REACTIVE_IGNORE || s.topic3 == t3)
            ) {
                // De-duplicate identical subscriptions from the same subscriber.
                bool seen;
                for (uint256 j; j < n; ++j) {
                    if (tmp[j] == s.subscriber) seen = true;
                }
                if (!seen) tmp[n++] = s.subscriber;
            }
        }
        out = new address[](n);
        for (uint256 i; i < n; ++i) {
            out[i] = tmp[i];
        }
    }

    function takeCallbacks() external returns (CallbackRequest[] memory out) {
        out = _pending;
        delete _pending;
    }

    function pendingCount() external view returns (uint256) {
        return _pending.length;
    }
}
