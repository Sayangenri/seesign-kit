// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {ClearSign} from "../src/ClearSign.sol";

/// Differential test: for random inputs, the Solidity renderer and the TypeScript
/// reference renderer (sdk/src/qcs1.ts) must give byte-identical sentences, or
/// refuse with the same QCS-1 error. Most cases are valid; the rest are near
/// misses (a label one byte too long, a stray space, 37 decimals, the zero
/// address, the wrong chain) so the error paths are compared too.
///
/// Run with: FOUNDRY_PROFILE=ffi forge test --match-contract Differential
/// DIFF_SEED and DIFF_CASES (default 2,000) can be set in the environment.
contract DifferentialTest is Test {
    struct Case {
        string action;
        uint256 chainId;
        address wallet;
        address token;
        bytes symbol;
        uint8 decimals;
        address payee;
        bytes label;
        uint256 amount;
        uint64 nonce;
        uint64 expiry;
        address newWallet;
    }

    function test_differential_typescriptAndSolidityRenderTheSameBytes() public {
        uint256 seed = vm.envOr("DIFF_SEED", uint256(0x5ee5));
        uint256 n = vm.envOr("DIFF_CASES", uint256(2000));
        string memory dir = string.concat(vm.projectRoot(), "/cache/ffi");
        string memory path = string.concat(dir, "/differential.txt");
        vm.createDir(dir, true);
        vm.writeFile(path, "");
        for (uint256 i = 0; i < n; ++i) {
            this.writeCase(path, seed, i); // one call per case: fresh memory each time
        }

        string[] memory cmd = new string[](3);
        cmd[0] = "../sdk/node_modules/.bin/tsx";
        cmd[1] = "../sdk/scripts/differential.ts";
        cmd[2] = path;
        (bool allMatch, uint256 checked, uint256 rendered, string memory firstMismatch) =
            abi.decode(vm.ffi(cmd), (bool, uint256, uint256, string));

        console.log("seed", seed);
        console.log("cases compared", checked);
        console.log("of which rendered", rendered);
        assertEq(checked, n, "every case compared");
        assertGe(rendered, n * 3 / 5, "most cases are valid");
        assertTrue(allMatch, firstMismatch);
    }

    function writeCase(string memory path, uint256 seed, uint256 i) external {
        Case memory c = _case(seed, i);
        string memory result;
        try this.render(c) returns (bytes memory sentence) {
            result = string.concat("ok:", vm.toString(sentence));
        } catch (bytes memory err) {
            result = string.concat("err:", _errorName(bytes4(err)));
        }
        string memory head = string.concat(
            c.action, " ", vm.toString(c.chainId), " ", vm.toString(c.wallet), " ", vm.toString(c.token), " "
        );
        string memory mid = string.concat(
            vm.toString(c.symbol), " ", vm.toString(c.decimals), " ", vm.toString(c.payee), " ", vm.toString(c.label), " "
        );
        string memory tail = string.concat(
            vm.toString(c.amount), " ", vm.toString(c.nonce), " ", vm.toString(c.expiry), " ", vm.toString(c.newWallet), " ", result
        );
        vm.writeLine(path, string.concat(head, mid, tail));
    }

    function render(Case memory c) external pure returns (bytes memory) {
        ClearSign.Envelope memory env = ClearSign.Envelope(c.chainId, c.wallet, c.nonce, c.expiry);
        ClearSign.Token memory token = ClearSign.Token(c.token, string(c.symbol), c.decimals);
        bytes32 a = keccak256(bytes(c.action));
        string memory label = string(c.label);
        if (a == keccak256("TRANSFER")) return ClearSign.transfer(env, token, c.payee, label, c.amount);
        if (a == keccak256("ADD_PAYEE")) return ClearSign.addPayee(env, c.payee, label);
        if (a == keccak256("REMOVE_PAYEE")) return ClearSign.removePayee(env, c.payee, label);
        if (a == keccak256("CANCEL_ADD")) return ClearSign.cancelAdd(env, c.payee, label);
        if (a == keccak256("SET_LIMIT")) return ClearSign.setLimit(env, token, c.amount);
        return ClearSign.upgrade(env, c.newWallet);
    }

    // ---------------------------------------------------------- case generation

    function _r(uint256 seed, uint256 i, uint256 k) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(seed, i, k)));
    }

    function _case(uint256 seed, uint256 i) internal pure returns (Case memory c) {
        string[6] memory actions = ["TRANSFER", "ADD_PAYEE", "REMOVE_PAYEE", "CANCEL_ADD", "SET_LIMIT", "UPGRADE"];
        c.action = actions[_r(seed, i, 0) % 6];
        c.chainId = _r(seed, i, 1) % 50 == 0 ? 9801 : 9800;
        c.wallet = _r(seed, i, 2) % 100 == 0 ? address(0) : address(uint160(_r(seed, i, 3)));
        c.token = _r(seed, i, 4) % 4 == 0 ? address(0) : address(uint160(_r(seed, i, 5)));
        c.decimals = _r(seed, i, 6) % 25 == 0 ? uint8(37 + (_r(seed, i, 7) % 219)) : uint8(_r(seed, i, 7) % 37);
        c.symbol = _symbol(_r(seed, i, 8), _r(seed, i, 9) % 25 == 0);
        c.payee = _r(seed, i, 10) % 100 == 0 ? address(0) : address(uint160(_r(seed, i, 11)));
        c.label = _label(_r(seed, i, 12), _r(seed, i, 13) % 20 == 0);
        c.amount = _r(seed, i, 14) >> (_r(seed, i, 15) % 257);
        c.nonce = _r(seed, i, 16) % 3 == 0 ? uint64(_r(seed, i, 17) % 1000) : uint64(_r(seed, i, 17));
        c.expiry = _r(seed, i, 18) % 3 == 0 ? uint64(10_000_000 + _r(seed, i, 19) % 1_000_000) : uint64(_r(seed, i, 19));
        c.newWallet = _r(seed, i, 20) % 100 == 0 ? address(0) : address(uint160(_r(seed, i, 21)));
    }

    /// A valid symbol (1 to 11 of [A-Za-z0-9]), or a near miss.
    function _symbol(uint256 r, bool invalid) internal pure returns (bytes memory s) {
        bytes memory set = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
        uint256 n = 1 + (r % 11);
        if (invalid) {
            uint256 kind = (r >> 8) % 5;
            if (kind == 0) return "";
            if (kind == 1) n = 12;
            s = _from(set, r, n);
            if (kind == 2) s[0] = " ";
            if (kind == 3) s[n - 1] = "|";
            if (kind == 4) s = bytes.concat(s, unicode"ø"); // valid UTF-8, not ASCII
            return s;
        }
        return _from(set, r, n);
    }

    /// A valid label (1 to 32 of [a-z0-9._-], first [a-z0-9], not "0x..."), or a near miss.
    function _label(uint256 r, bool invalid) internal pure returns (bytes memory s) {
        bytes memory first = "abcdefghijklmnopqrstuvwxyz0123456789";
        bytes memory rest = "abcdefghijklmnopqrstuvwxyz0123456789._-";
        uint256 n = 1 + (r % 32);
        s = bytes.concat(_from(first, r, 1), _from(rest, r >> 16, n - 1));
        if (n >= 2 && s[0] == "0" && s[1] == "x") s[1] = "y";
        if (!invalid) return s;
        uint256 kind = (r >> 40) % 8;
        if (kind == 0) return "";
        if (kind == 1) return bytes.concat(s, _from(rest, r >> 80, 33 - n)); // 33 bytes
        if (kind == 2) s[0] = "B"; // upper case
        if (kind == 3) s = bytes.concat("0x", s);
        if (kind == 4) s[0] = ".";
        if (kind == 5) s = bytes.concat(s, " x");
        if (kind == 6) s = bytes.concat(s, "\nx");
        if (kind == 7) s = bytes.concat(s, unicode"ø");
    }

    function _from(bytes memory set, uint256 r, uint256 n) internal pure returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i = 0; i < n; ++i) {
            out[i] = set[uint256(keccak256(abi.encode(r, i))) % set.length];
        }
    }

    function _errorName(bytes4 sel) internal pure returns (string memory) {
        if (sel == ClearSign.UnsupportedChain.selector) return "UnsupportedChain";
        if (sel == ClearSign.ZeroAddress.selector) return "ZeroAddress";
        if (sel == ClearSign.BadLabel.selector) return "BadLabel";
        if (sel == ClearSign.LabelTooLong.selector) return "LabelTooLong";
        if (sel == ClearSign.BadSymbol.selector) return "BadSymbol";
        if (sel == ClearSign.BadDecimals.selector) return "BadDecimals";
        if (sel == ClearSign.SentenceTooLong.selector) return "SentenceTooLong";
        return vm.toString(abi.encodePacked(sel));
    }
}
