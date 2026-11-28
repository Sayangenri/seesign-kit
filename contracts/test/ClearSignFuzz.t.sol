// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ClearSign} from "../src/ClearSign.sol";

/// External entry points so the fuzzer can observe reverts from the inlined library.
contract RenderHarness {
    function transfer(ClearSign.Envelope memory e, ClearSign.Token memory t, address payee, string memory label, uint256 amount)
        external
        pure
        returns (bytes memory)
    {
        return ClearSign.transfer(e, t, payee, label, amount);
    }

    function addPayee(ClearSign.Envelope memory e, address payee, string memory label) external pure returns (bytes memory) {
        return ClearSign.addPayee(e, payee, label);
    }

    function removePayee(ClearSign.Envelope memory e, address payee, string memory label)
        external
        pure
        returns (bytes memory)
    {
        return ClearSign.removePayee(e, payee, label);
    }

    function cancelAdd(ClearSign.Envelope memory e, address payee, string memory label) external pure returns (bytes memory) {
        return ClearSign.cancelAdd(e, payee, label);
    }

    function setLimit(ClearSign.Envelope memory e, ClearSign.Token memory t, uint256 limit) external pure returns (bytes memory) {
        return ClearSign.setLimit(e, t, limit);
    }

    function upgrade(ClearSign.Envelope memory e, address newWallet) external pure returns (bytes memory) {
        return ClearSign.upgrade(e, newWallet);
    }
}

/// Layer A fuzz: for any input the renderer either returns a well-formed QCS-1
/// sentence with the action's fixed line count, or refuses with one of the QCS-1
/// errors. It never panics and never reverts with anything else.
contract ClearSignFuzzTest is Test {
    RenderHarness internal h;

    function setUp() public {
        h = new RenderHarness();
    }

    // ---------------------------------------------- arbitrary (mostly invalid) input

    function testFuzz_transfer_anyInput(
        uint256 chainId,
        address wallet,
        uint64 nonce,
        uint64 expiry,
        address token,
        string memory symbol,
        uint8 decimals,
        address payee,
        string memory label,
        uint256 amount
    ) public view {
        ClearSign.Envelope memory e = ClearSign.Envelope(_mostlyDiana(chainId), wallet, nonce, expiry);
        try h.transfer(e, ClearSign.Token(token, symbol, decimals), payee, label, amount) returns (bytes memory s) {
            _assertWellFormed(s, token == address(0) ? 8 : 9);
        } catch (bytes memory err) {
            _assertKnownRefusal(err);
        }
    }

    function testFuzz_payeeActions_anyInput(uint256 chainId, address wallet, uint64 nonce, uint64 expiry, address payee, string memory label)
        public
        view
    {
        ClearSign.Envelope memory e = ClearSign.Envelope(_mostlyDiana(chainId), wallet, nonce, expiry);
        _check(abi.encodeCall(h.addPayee, (e, payee, label)), 6);
        _check(abi.encodeCall(h.removePayee, (e, payee, label)), 6);
        _check(abi.encodeCall(h.cancelAdd, (e, payee, label)), 6);
    }

    function testFuzz_setLimitAndUpgrade_anyInput(
        uint256 chainId,
        address wallet,
        uint64 nonce,
        uint64 expiry,
        address token,
        string memory symbol,
        uint8 decimals,
        uint256 limit,
        address newWallet
    ) public view {
        ClearSign.Envelope memory e = ClearSign.Envelope(_mostlyDiana(chainId), wallet, nonce, expiry);
        _check(abi.encodeCall(h.setLimit, (e, ClearSign.Token(token, symbol, decimals), limit)), token == address(0) ? 6 : 7);
        _check(abi.encodeCall(h.upgrade, (e, newWallet)), 6);
    }

    // ------------------------------------------------ valid input always renders

    function testFuzz_transfer_validInputAlwaysRenders(
        address wallet,
        uint64 nonce,
        uint64 expiry,
        address token,
        bytes32 symbolSeed,
        uint8 decimals,
        address payee,
        bytes32 labelSeed,
        uint256 amount
    ) public view {
        vm.assume(wallet != address(0) && payee != address(0));
        ClearSign.Envelope memory e = ClearSign.Envelope(9800, wallet, nonce, expiry);
        ClearSign.Token memory t = ClearSign.Token(token, _validSymbol(symbolSeed), uint8(bound(decimals, 0, 36)));
        bytes memory s = h.transfer(e, t, payee, _validLabel(labelSeed), amount);
        _assertWellFormed(s, token == address(0) ? 8 : 9);
    }

    function testFuzz_amountTextRoundTrips(uint256 value, uint8 decimals) public pure {
        decimals = uint8(bound(decimals, 0, 36));
        bytes memory text = ClearSign.formatAmount(value, decimals);
        assertEq(_parseAmount(text, decimals), value, "amount text does not read back as the same value");
    }

    // ------------------------------------------------------------------- helpers

    function _check(bytes memory call, uint256 lines) internal view {
        (bool ok, bytes memory ret) = address(h).staticcall(call);
        if (ok) _assertWellFormed(abi.decode(ret, (bytes)), lines);
        else _assertKnownRefusal(ret);
    }

    function _mostlyDiana(uint256 chainId) internal pure returns (uint256) {
        return chainId % 8 == 0 ? chainId : 9800;
    }

    function _assertWellFormed(bytes memory s, uint256 expectedLines) internal pure {
        assertLe(s.length, 512, "sentence too long");
        uint256 lines = 1;
        for (uint256 i = 0; i < s.length; ++i) {
            uint8 c = uint8(s[i]);
            assertTrue(c == 0x0a || (c >= 0x20 && c <= 0x7e), "byte outside printable ASCII + LF");
            if (c == 0x0a) {
                ++lines;
                assertTrue(i > 0 && i + 1 < s.length && s[i - 1] != 0x0a, "empty line");
            }
            if (c == 0x20) assertTrue(i > 0 && s[i - 1] != 0x20 && s[i - 1] != 0x0a, "double or leading space");
        }
        // A fixed line count per action: no field can add or remove a line.
        assertEq(lines, expectedLines, "line count");
        bytes memory head = "SeeSign v1 | qorechain-diana\nwallet\n0x";
        for (uint256 i = 0; i < head.length; ++i) {
            assertEq(s[i], head[i], "header");
        }
    }

    function _assertKnownRefusal(bytes memory err) internal pure {
        bytes4 sel = bytes4(err);
        assertTrue(
            sel == ClearSign.UnsupportedChain.selector || sel == ClearSign.ZeroAddress.selector
                || sel == ClearSign.BadLabel.selector || sel == ClearSign.LabelTooLong.selector
                || sel == ClearSign.BadSymbol.selector || sel == ClearSign.BadDecimals.selector
                || sel == ClearSign.SentenceTooLong.selector,
            "refused with something other than a QCS-1 error"
        );
    }

    /// 1 to 11 characters of [A-Za-z0-9].
    function _validSymbol(bytes32 seed) internal pure returns (string memory) {
        bytes memory set = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
        uint256 n = 1 + (uint256(seed) % 11);
        bytes memory out = new bytes(n);
        for (uint256 i = 0; i < n; ++i) {
            out[i] = set[uint8(seed[i + 1]) % set.length];
        }
        return string(out);
    }

    /// 1 to 32 bytes of [a-z0-9._-], first [a-z0-9], never starting with "0x".
    function _validLabel(bytes32 seed) internal pure returns (string memory) {
        bytes memory first = "abcdefghijklmnopqrstuvwxyz0123456789";
        bytes memory rest = "abcdefghijklmnopqrstuvwxyz0123456789._-";
        uint256 n = 1 + (uint256(seed) % 32);
        bytes memory out = new bytes(n);
        out[0] = first[uint8(seed[1]) % first.length];
        for (uint256 i = 1; i < n; ++i) {
            out[i] = rest[uint8(keccak256(abi.encode(seed, i))[0]) % rest.length];
        }
        if (n >= 2 && out[0] == "0" && out[1] == "x") out[1] = "y";
        return string(out);
    }

    /// Reads QCS-1 amount text back into base units.
    function _parseAmount(bytes memory text, uint256 decimals) internal pure returns (uint256 value) {
        uint256 fracDigits = 0;
        bool inFraction = false;
        for (uint256 i = 0; i < text.length; ++i) {
            bytes1 c = text[i];
            if (c == ",") continue;
            if (c == ".") {
                inFraction = true;
                continue;
            }
            value = value * 10 + (uint8(c) - 48);
            if (inFraction) ++fracDigits;
        }
        for (uint256 i = fracDigits; i < decimals; ++i) {
            value *= 10;
        }
    }
}
