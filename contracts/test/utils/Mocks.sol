// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Layer A stand-ins. Foundry cannot run QoreChain's precompiles, so these are
/// etched at 0x…0a01 and 0x…0a02 with vm.etch. They test the logic around the
/// precompiles; the real ML-DSA-87 checks run in the FFI suite and on diana.

/// pqcKeyStatus (0x…0a02) with the v3.2.4 four-output shape. Its storage lives at
/// the precompile address, set by calling `set` there.
contract MockKeyStatus {
    struct Key {
        bool registered;
        uint8 algorithmId;
        bytes pubkey;
        bool possessionProven;
    }

    mapping(address => Key) internal _keys;

    function set(address account, bool registered, uint8 algorithmId, bytes calldata pubkey, bool possessionProven)
        external
    {
        _keys[account] = Key(registered, algorithmId, pubkey, possessionProven);
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        Key storage k = _keys[account];
        return (k.registered, k.algorithmId, k.pubkey, k.possessionProven);
    }
}

/// pqcVerify (0x…0a01): accepts exactly MockSig.sign(pubkey, message), nothing else.
contract MockVerify {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        pure
        returns (bool)
    {
        return keccak256(signature) == keccak256(MockSig.sign(pubkey, message));
    }
}

library MockSig {
    /// A deterministic 4,627-byte stand-in for an ML-DSA-87 signature, bound to (key, message).
    function sign(bytes memory pubkey, bytes memory message) internal pure returns (bytes memory) {
        return bytes.concat(keccak256(abi.encode(pubkey, message)), new bytes(4627 - 32));
    }
}

/// Answers pqcKeyStatus in the old, pre-v3.2.4 three-output shape.
contract ThreeFieldKeyStatus {
    function pqcKeyStatus(address) external pure returns (bool, uint8, bytes memory) {
        return (true, 1, new bytes(2592));
    }
}

/// Answers pqcVerify with a word that is not a bool.
contract DirtyVerify {
    function pqcVerify(bytes calldata, bytes calldata, bytes calldata) external pure returns (uint256) {
        return 2;
    }
}

contract MockERC20 is ERC20 {
    uint8 private immutable _decimals;

    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        _decimals = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// A token with no symbol() or decimals().
contract NoMetadataToken {
    function balanceOf(address) external pure returns (uint256) {
        return 0;
    }
}

/// A token whose balanceOf reverts: it must not trap other tokens in an upgrade.
contract BrokenToken is MockERC20 {
    constructor() MockERC20("Broken", "BRK", 18) {}

    function balanceOf(address) public pure override returns (uint256) {
        revert("broken");
    }
}

/// A token whose transfer returns false instead of reverting.
contract FalseTransferToken is MockERC20 {
    constructor() MockERC20("False", "FLS", 18) {}

    function transfer(address, uint256) public pure override returns (bool) {
        return false;
    }
}

/// A token that reports more decimals than fit in a uint8.
contract HugeDecimalsToken {
    function decimals() external pure returns (uint256) {
        return 256;
    }

    function symbol() external pure returns (string memory) {
        return "HUGE";
    }
}

/// A contract that refuses native QOR.
contract RejectsNative {
    receive() external payable {
        revert("no");
    }
}
