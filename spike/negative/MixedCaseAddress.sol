// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// Negative check for the spike: this file must NOT compile. The SDK writes the
/// precompile address as 0x…0A01, but its EIP-55 checksum form is all lowercase,
/// so solc rejects the mixed-case literal. Run: forge build negative/MixedCaseAddress.sol
contract MixedCaseAddress {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000A01;
}
