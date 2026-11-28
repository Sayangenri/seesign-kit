// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ClearSign} from "./ClearSign.sol";
import {ISeeSignFactory, SeeSignWallet} from "./SeeSignWallet.sol";

/// @title SeeSignFactory
/// @notice Creates SeeSign wallets and is the single relay entry point. A
///         relayer's scoped EVM window can list at most 16 targets, so it lists
///         only this factory; `relay` forwards signed actions to any wallet the
///         factory created. Forwarding adds no authority: every relayable wallet
///         function checks the owner's ML-DSA-87 signature itself (or, for
///         finalizeAdd, only ends a timelock the owner already signed).
contract SeeSignFactory is ISeeSignFactory {
    /// Timelock for wallets created here, in seconds.
    uint64 public immutable timelock;

    mapping(address wallet => bool) public isWallet;
    mapping(address owner => address[]) private _walletsOf;

    event WalletCreated(address indexed owner, address indexed wallet, uint256 index);
    event Relayed(address indexed wallet, bytes4 indexed selector, address indexed sender);

    error KeyNotReady(address owner);
    error UnknownWallet(address wallet);
    error NotRelayable(bytes4 selector);

    constructor(uint64 timelock_) {
        timelock = timelock_;
    }

    /// Create a wallet for `owner`. Anyone may call it (the relayer onboards users
    /// this way); a wallet does nothing without the owner's signatures. The owner
    /// needs a registered, possession-proven ML-DSA-87 key, or the wallet could
    /// never act.
    function createWallet(address owner) external returns (address wallet) {
        (bool registered, uint8 algorithmId,, bool proven) = ClearSign.keyStatus(owner);
        if (!registered || algorithmId != ClearSign.ML_DSA_87 || !proven) revert KeyNotReady(owner);
        wallet = address(new SeeSignWallet(owner, timelock));
        isWallet[wallet] = true;
        _walletsOf[owner].push(wallet);
        emit WalletCreated(owner, wallet, _walletsOf[owner].length - 1);
    }

    function walletsOf(address owner) external view returns (address[] memory) {
        return _walletsOf[owner];
    }

    /// Forward a signed action to one of this factory's wallets and bubble up its
    /// result or revert. Only functions that do not depend on msg.sender are relayable.
    function relay(address wallet, bytes calldata data) external returns (bytes memory result) {
        if (!isWallet[wallet]) revert UnknownWallet(wallet);
        bytes4 selector = data.length >= 4 ? bytes4(data[:4]) : bytes4(0);
        if (!isRelayable(selector)) revert NotRelayable(selector);
        emit Relayed(wallet, selector, msg.sender);
        (bool ok, bytes memory ret) = wallet.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        return ret;
    }

    function isRelayable(bytes4 selector) public pure returns (bool) {
        return selector == SeeSignWallet.transfer.selector || selector == SeeSignWallet.addPayee.selector
            || selector == SeeSignWallet.setLimit.selector || selector == SeeSignWallet.upgrade.selector
            || selector == SeeSignWallet.removePayeeSigned.selector || selector == SeeSignWallet.cancelAddSigned.selector
            || selector == SeeSignWallet.finalizeAdd.selector;
    }
}
