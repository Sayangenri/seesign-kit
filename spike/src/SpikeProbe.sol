// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title SpikeProbe
/// @notice Throwaway Phase 0 probe for qorechain-diana. NOT production code and
/// holds no funds. It answers three spike questions on the live chain:
///   S4  does a fail-closed wrapper revert on an empty precompile answer?
///   S5  how much gas does one key check + prefixed pqcVerify + state change cost?
///   S7  is this contract the only target a scoped EVM window admits?
contract SpikeProbe {
    /// Precompile addresses in lowercase: their EIP-55 checksum form is all lowercase,
    /// so the mixed-case spelling (0x…0A01) does not compile.
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    uint8 internal constant ML_DSA_87 = 1;
    /// What QoreX signArbitrary signs before the data (QoreSign message-signing-v1).
    bytes internal constant PREFIX = "qorechain-msg-v1|qorechain-diana|";

    uint256 public pings;
    uint256 public verified;

    event Pinged(address indexed from, uint256 count);
    event Verified(address indexed signer, uint256 count, bytes32 messageHash, uint256 messageBytes);

    error PrecompileUnavailable();
    error KeyNotRegistered();
    error WrongAlgorithm(uint8 algorithmId);
    error KeyNotProven();
    error BadPqcSignature();

    /// S7: a call the scoped window should admit.
    function ping() external {
        emit Pinged(msg.sender, ++pings);
    }

    /// S4: fail-closed key read from any address, so it can be pointed at an
    /// inactive precompile. The v3.2.4 answer is at least 4 head words plus the
    /// bytes length word (160 bytes); anything shorter, including empty, reverts.
    function keyStatusAt(address precompile, address account)
        public
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven)
    {
        (bool ok, bytes memory ret) =
            precompile.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        if (!ok || ret.length < 160) revert PrecompileUnavailable();
        (registered, algorithmId, pubkey, possessionProven) = abi.decode(ret, (bool, uint8, bytes, bool));
    }

    /// S4: fail-closed verify. Anything but exactly one ABI word reverts.
    function verifyAt(address precompile, bytes memory pubkey, bytes memory signature, bytes memory message)
        public
        view
        returns (bool)
    {
        (bool ok, bytes memory ret) = precompile.staticcall(
            abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pubkey, signature, message)
        );
        if (!ok || ret.length != 32) revert PrecompileUnavailable();
        return abi.decode(ret, (bool));
    }

    /// S5: the minimal "execute": read the signer's key, require it registered,
    /// ML-DSA-87 and possession-proven, verify the signature over PREFIX || sentence,
    /// then change state.
    function verifyAndBump(address signer, bytes calldata sentence, bytes calldata signature) external {
        (bool registered, uint8 algorithmId, bytes memory pubkey, bool proven) = keyStatusAt(PQC_KEY_STATUS, signer);
        if (!registered || pubkey.length == 0) revert KeyNotRegistered();
        if (algorithmId != ML_DSA_87) revert WrongAlgorithm(algorithmId);
        if (!proven) revert KeyNotProven();
        bytes memory message = bytes.concat(PREFIX, sentence);
        if (!verifyAt(PQC_VERIFY, pubkey, signature, message)) revert BadPqcSignature();
        emit Verified(signer, ++verified, keccak256(message), message.length);
    }
}
