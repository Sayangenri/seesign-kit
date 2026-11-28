// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {SpikeProbe} from "../src/SpikeProbe.sol";

/// Stand-in for pqcKeyStatus (0x…0a02). Etched at the precompile address, so its
/// storage lives there and is set by calling `set` on that address.
contract KeyStatusStub {
    bool public registered;
    uint8 public algorithmId;
    bytes public pubkey;
    bool public possessionProven;

    function set(bool r, uint8 a, bytes calldata k, bool p) external {
        (registered, algorithmId, pubkey, possessionProven) = (r, a, k, p);
    }

    function pqcKeyStatus(address) external view returns (bool, uint8, bytes memory, bool) {
        return (registered, algorithmId, pubkey, possessionProven);
    }
}

/// Stand-in for pqcVerify (0x…0a01): true only for the exact message it was told to expect.
contract VerifyStub {
    bytes32 public expected;

    function expect(bytes calldata message) external {
        expected = keccak256(message);
    }

    function pqcVerify(bytes calldata, bytes calldata, bytes calldata message) external view returns (bool) {
        return keccak256(message) == expected;
    }
}

contract SpikeProbeTest is Test {
    address constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    address constant SIGNER = address(0xA11CE);
    bytes constant SENTENCE = "SeeSign v1 | qorechain-diana\nTRANSFER 5.00 fUSD";
    bytes constant SIG = hex"01";

    SpikeProbe probe;

    function setUp() public {
        probe = new SpikeProbe();
        vm.etch(PQC_KEY_STATUS, address(new KeyStatusStub()).code);
        vm.etch(PQC_VERIFY, address(new VerifyStub()).code);
        KeyStatusStub(PQC_KEY_STATUS).set(true, 1, new bytes(2592), true);
        VerifyStub(PQC_VERIFY).expect(bytes.concat("qorechain-msg-v1|qorechain-diana|", SENTENCE));
    }

    function test_verifiesPrefixedSentence() public {
        probe.verifyAndBump(SIGNER, SENTENCE, SIG);
        assertEq(probe.verified(), 1);
    }

    function test_bareSentenceIsNotWhatGetsVerified() public {
        VerifyStub(PQC_VERIFY).expect(SENTENCE); // a verifier expecting the unprefixed bytes
        vm.expectRevert(SpikeProbe.BadPqcSignature.selector);
        probe.verifyAndBump(SIGNER, SENTENCE, SIG);
    }

    function test_emptyKeyStatusAnswerFailsClosed() public {
        vm.etch(PQC_KEY_STATUS, hex"00"); // STOP: success with empty return data, like an inactive precompile
        vm.expectRevert(SpikeProbe.PrecompileUnavailable.selector);
        probe.verifyAndBump(SIGNER, SENTENCE, SIG);
    }

    function test_emptyVerifyAnswerFailsClosed() public {
        vm.etch(PQC_VERIFY, hex"00");
        vm.expectRevert(SpikeProbe.PrecompileUnavailable.selector);
        probe.verifyAndBump(SIGNER, SENTENCE, SIG);
    }

    function test_threeFieldKeyStatusAnswerFailsClosed() public {
        // The pre-v3.2.4 shape (bool, uint8, bytes) for an empty key is 128 bytes: refused.
        vm.etch(PQC_KEY_STATUS, address(new ThreeFieldStub()).code);
        vm.expectRevert(SpikeProbe.PrecompileUnavailable.selector);
        probe.verifyAndBump(SIGNER, SENTENCE, SIG);
    }

    function test_unregisteredKeyReverts() public {
        KeyStatusStub(PQC_KEY_STATUS).set(false, 0, "", false);
        vm.expectRevert(SpikeProbe.KeyNotRegistered.selector);
        probe.verifyAndBump(SIGNER, SENTENCE, SIG);
    }

    function test_wrongAlgorithmReverts() public {
        KeyStatusStub(PQC_KEY_STATUS).set(true, 2, new bytes(2592), true);
        vm.expectRevert(abi.encodeWithSelector(SpikeProbe.WrongAlgorithm.selector, uint8(2)));
        probe.verifyAndBump(SIGNER, SENTENCE, SIG);
    }

    function test_unprovenKeyReverts() public {
        KeyStatusStub(PQC_KEY_STATUS).set(true, 1, new bytes(2592), false);
        vm.expectRevert(SpikeProbe.KeyNotProven.selector);
        probe.verifyAndBump(SIGNER, SENTENCE, SIG);
    }

    function test_keyStatusAtInactiveAddressReverts() public {
        vm.expectRevert(SpikeProbe.PrecompileUnavailable.selector);
        probe.keyStatusAt(address(0x0b01), SIGNER); // no code: success, empty data
    }
}

/// Answers in the old three-output shape with an empty key.
contract ThreeFieldStub {
    function pqcKeyStatus(address) external pure returns (bool, uint8, bytes memory) {
        return (false, 0, "");
    }
}
