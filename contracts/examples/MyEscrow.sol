// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ClearSign} from "../src/ClearSign.sol";

/// @title MyEscrow: protecting any action with one ClearSign check
/// @notice The buyer's ML-DSA-87 key must sign the QCS-1 sentence that pays the
///         escrowed QOR to the seller. The contract writes that sentence itself
///         from its own state, so the buyer signs exactly what will happen.
contract MyEscrow {
    address public immutable buyer;
    address payable public immutable seller;
    bool public released;

    error AlreadyReleased();
    error PayoutFailed();

    constructor(address buyer_, address payable seller_) payable {
        buyer = buyer_;
        seller = seller_;
    }

    /// What the buyer signs: a TRANSFER of the whole balance to the payee labelled
    /// "seller" (nonce 0: an escrow releases once).
    function releaseSentence(uint64 expiry) public view returns (bytes memory) {
        return ClearSign.transfer(
            ClearSign.envelope(0, expiry), ClearSign.tokenInfo(ClearSign.NATIVE), seller, "seller", address(this).balance
        );
    }

    function release(uint64 expiry, bytes calldata mldsaSignature) external {
        if (released) revert AlreadyReleased();
        ClearSign.requireLive(expiry);
        ClearSign.requireSigned(buyer, releaseSentence(expiry), mldsaSignature); // the one check
        released = true;
        (bool ok,) = seller.call{value: address(this).balance}("");
        if (!ok) revert PayoutFailed();
    }
}
