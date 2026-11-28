// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";

/// Layer B stand-in for pqcVerify (0x…0a01). Instead of a boolean stub it asks a
/// real FIPS 204 ML-DSA-87 verifier (the noble post-quantum library, through
/// vm.ffi), so the wallet's signature checks run on real cryptography in Foundry.
contract FfiVerify {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external returns (bool) {
        string[] memory cmd = new string[](6);
        cmd[0] = "node";
        cmd[1] = "../sdk/scripts/ffi-mldsa.mjs";
        cmd[2] = "verify";
        cmd[3] = VM.toString(pubkey);
        cmd[4] = VM.toString(signature);
        cmd[5] = VM.toString(message);
        return abi.decode(VM.ffi(cmd), (bool));
    }
}

/// Real ML-DSA-87 keys and signatures from a test seed (never a real key).
library RealMlDsa {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function pubkey(bytes32 seed) internal returns (bytes memory) {
        string[] memory cmd = new string[](4);
        cmd[0] = "node";
        cmd[1] = "../sdk/scripts/ffi-mldsa.mjs";
        cmd[2] = "pubkey";
        cmd[3] = VM.toString(seed);
        return VM.ffi(cmd);
    }

    function sign(bytes32 seed, bytes memory message) internal returns (bytes memory) {
        string[] memory cmd = new string[](5);
        cmd[0] = "node";
        cmd[1] = "../sdk/scripts/ffi-mldsa.mjs";
        cmd[2] = "sign";
        cmd[3] = VM.toString(seed);
        cmd[4] = VM.toString(message);
        return VM.ffi(cmd);
    }
}
