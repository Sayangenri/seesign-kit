// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ClearSign} from "../src/ClearSign.sol";
import {Base} from "./utils/Base.sol";
import {
    DirtyVerify,
    HugeDecimalsToken,
    MockERC20,
    MockKeyStatus,
    MockSig,
    NoMetadataToken,
    ThreeFieldKeyStatus
} from "./utils/Mocks.sol";

/// External wrappers, so reverts inside the inlined library can be expected.
contract ClearSignHarness {
    function requireSigned(address signer, bytes memory sentence, bytes memory signature) external view {
        ClearSign.requireSigned(signer, sentence, signature);
    }

    function keyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        return ClearSign.keyStatus(account);
    }

    function tokenInfo(address token) external view returns (ClearSign.Token memory) {
        return ClearSign.tokenInfo(token);
    }

    function requireLive(uint64 expiry) external view {
        ClearSign.requireLive(expiry);
    }

    function formatAmount(uint256 value, uint8 decimals) external pure returns (bytes memory) {
        return ClearSign.formatAmount(value, decimals);
    }
}

/// A token whose symbol() is not an ABI string.
contract Bytes32SymbolToken {
    function decimals() external pure returns (uint8) {
        return 18;
    }

    function symbol() external pure returns (bytes32) {
        return "MKR";
    }
}

/// A token that answers symbol() with a huge value, to check the bounded copy.
contract HugeSymbolToken {
    function decimals() external pure returns (uint8) {
        return 6;
    }

    function symbol() external pure returns (string memory) {
        return string(new bytes(5000));
    }
}

contract ClearSignTest is Base {
    ClearSignHarness internal h;
    bytes internal sentence = "SeeSign v1 | qorechain-diana\nTRANSFER 5.00 fUSD";

    function setUp() public override {
        super.setUp();
        h = new ClearSignHarness();
    }

    // ---- requireSigned ----

    function test_requireSigned_acceptsOwnerSignatureOverPrefixedSentence() public view {
        h.requireSigned(owner, sentence, _sign(sentence));
    }

    function test_requireSigned_rejectsSignatureOverBareSentence() public {
        bytes memory sig = MockSig.sign(ownerKey, sentence); // no prefix
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        h.requireSigned(owner, sentence, sig);
    }

    function test_requireSigned_rejectsAnotherKey() public {
        bytes memory sig = _signWith(_key(0x22), sentence);
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        h.requireSigned(owner, sentence, sig);
    }

    function test_requireSigned_rejectsWrongLength() public {
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        h.requireSigned(owner, sentence, new bytes(65)); // an ECDSA-sized signature
    }

    function test_requireSigned_KeyNotRegistered() public {
        vm.expectRevert(ClearSign.KeyNotRegistered.selector);
        h.requireSigned(makeAddr("nobody"), sentence, _sign(sentence));
    }

    function test_requireSigned_WrongAlgorithm() public {
        MockKeyStatus(PQC_KEY_STATUS).set(owner, true, 2, ownerKey, true);
        vm.expectRevert(abi.encodeWithSelector(ClearSign.WrongAlgorithm.selector, uint8(2)));
        h.requireSigned(owner, sentence, _sign(sentence));
    }

    function test_requireSigned_KeyNotProven() public {
        MockKeyStatus(PQC_KEY_STATUS).set(owner, true, 1, ownerKey, false);
        vm.expectRevert(ClearSign.KeyNotProven.selector);
        h.requireSigned(owner, sentence, _sign(sentence));
    }

    function test_requireSigned_emptyKeyStatusFailsClosed() public {
        vm.etch(PQC_KEY_STATUS, hex"00"); // success, empty data: an inactive precompile
        vm.expectRevert(ClearSign.PrecompileUnavailable.selector);
        h.requireSigned(owner, sentence, _sign(sentence));
    }

    function test_requireSigned_emptyVerifyFailsClosed() public {
        vm.etch(PQC_VERIFY, hex"00");
        vm.expectRevert(ClearSign.PrecompileUnavailable.selector);
        h.requireSigned(owner, sentence, _sign(sentence));
    }

    function test_requireSigned_dirtyVerifyAnswerFailsClosed() public {
        vm.etch(PQC_VERIFY, type(DirtyVerify).runtimeCode);
        vm.expectRevert(ClearSign.PrecompileUnavailable.selector);
        h.requireSigned(owner, sentence, _sign(sentence));
    }

    function test_keyStatus_oldThreeFieldShapeFailsClosed() public {
        vm.etch(PQC_KEY_STATUS, type(ThreeFieldKeyStatus).runtimeCode);
        vm.expectRevert(ClearSign.PrecompileUnavailable.selector);
        h.keyStatus(owner);
    }

    function test_keyStatus_unknownAccountIsUnregistered() public {
        (bool registered, uint8 alg, bytes memory key, bool proven) = h.keyStatus(makeAddr("nobody"));
        assertFalse(registered);
        assertEq(alg, 0);
        assertEq(key.length, 0);
        assertFalse(proven);
    }

    function test_requireSigned_wrongChainIdRefused() public {
        vm.chainId(9801);
        vm.expectRevert(abi.encodeWithSelector(ClearSign.UnsupportedChain.selector, uint256(9801)));
        h.requireSigned(owner, sentence, _sign(sentence));
    }

    // ---- tokenInfo ----

    function test_tokenInfo_readsErc20Metadata() public view {
        ClearSign.Token memory t = h.tokenInfo(address(fusd));
        assertEq(t.addr, address(fusd));
        assertEq(t.symbol, "fUSD");
        assertEq(t.decimals, 6);
    }

    function test_tokenInfo_native() public view {
        ClearSign.Token memory t = h.tokenInfo(address(0));
        assertEq(t.symbol, "QOR");
        assertEq(t.decimals, 18);
    }

    function test_tokenInfo_noMetadataRefused() public {
        address t = address(new NoMetadataToken());
        vm.expectRevert(abi.encodeWithSelector(ClearSign.TokenMetadataUnavailable.selector, t));
        h.tokenInfo(t);
    }

    function test_tokenInfo_eoaRefused() public {
        address eoa = makeAddr("eoa");
        vm.expectRevert(abi.encodeWithSelector(ClearSign.TokenMetadataUnavailable.selector, eoa));
        h.tokenInfo(eoa);
    }

    function test_tokenInfo_bytes32SymbolRefused() public {
        address t = address(new Bytes32SymbolToken());
        vm.expectRevert(abi.encodeWithSelector(ClearSign.TokenMetadataUnavailable.selector, t));
        h.tokenInfo(t);
    }

    function test_tokenInfo_hugeSymbolRefused() public {
        address t = address(new HugeSymbolToken());
        vm.expectRevert(abi.encodeWithSelector(ClearSign.TokenMetadataUnavailable.selector, t));
        h.tokenInfo(t);
    }

    function test_tokenInfo_decimalsAbove255Refused() public {
        address t = address(new HugeDecimalsToken());
        vm.expectRevert(abi.encodeWithSelector(ClearSign.TokenMetadataUnavailable.selector, t));
        h.tokenInfo(t);
    }

    function test_formatAmount_refusesMoreThan36Decimals() public {
        vm.expectRevert(ClearSign.BadDecimals.selector);
        h.formatAmount(1, 37);
    }

    function test_tokenInfo_longSymbolIsBadSymbolWhenRendered() public {
        MockERC20 t = new MockERC20("Long", "ABCDEFGHIJKL", 18);
        ClearSign.Token memory info = h.tokenInfo(address(t)); // reading is fine
        vm.expectRevert(ClearSign.BadSymbol.selector);
        this.renderSetLimit(info); // rendering refuses it
    }

    function renderSetLimit(ClearSign.Token memory t) external view returns (bytes memory) {
        return ClearSign.setLimit(ClearSign.envelope(0, 1), t, 1);
    }

    // ---- small helpers ----

    function test_requireLive() public {
        h.requireLive(uint64(block.number)); // at the expiry block: still live
        vm.expectRevert(abi.encodeWithSelector(ClearSign.Expired.selector, uint64(block.number - 1), block.number));
        h.requireLive(uint64(block.number - 1));
    }

    function test_checksumMatchesEip55TestCases() public pure {
        assertEq(ClearSign.checksum(0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed), bytes("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"));
        assertEq(ClearSign.checksum(0x52908400098527886E0F7030069857D2E4169EE7), bytes("0x52908400098527886E0F7030069857D2E4169EE7"));
        assertEq(ClearSign.checksum(0xde709f2102306220921060314715629080e2fb77), bytes("0xde709f2102306220921060314715629080e2fb77"));
        assertEq(ClearSign.checksum(address(0)), bytes("0x0000000000000000000000000000000000000000"));
    }

    function test_formatAmountPinnedValues() public pure {
        assertEq(ClearSign.formatAmount(5_000_000, 6), bytes("5.00"));
        assertEq(ClearSign.formatAmount(5_500_000, 6), bytes("5.50"));
        assertEq(ClearSign.formatAmount(0, 6), bytes("0.00"));
        assertEq(ClearSign.formatAmount(0, 0), bytes("0"));
        assertEq(ClearSign.formatAmount(1, 18), bytes("0.000000000000000001"));
        assertEq(ClearSign.formatAmount(1_234_567_891_234, 6), bytes("1,234,567.891234"));
        assertEq(ClearSign.formatAmount(2_500_000, 8), bytes("0.025"));
        assertEq(ClearSign.formatAmount(50, 1), bytes("5.0"));
        assertEq(ClearSign.formatAmount(999, 0), bytes("999"));
        assertEq(ClearSign.formatAmount(1000, 0), bytes("1,000"));
    }
}
