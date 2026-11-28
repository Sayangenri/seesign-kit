// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {ClearSign} from "../src/ClearSign.sol";

/// Conformance (SPEC.md §9): every QCS-1 vector that applies to Solidity renders to
/// exactly the expected bytes, or is refused with exactly the expected error. The
/// same file is checked against the TypeScript renderer in sdk/test.
contract ClearSignVectorsTest is Test {
    using stdJson for string;

    struct Input {
        string action;
        uint256 amount;
        uint256 chainId;
        uint64 expiry;
        address newWallet;
        uint64 nonce;
        address payee;
        string label;
        address token;
        uint8 decimals;
        string symbol;
        address wallet;
    }

    function _json() internal view returns (string memory) {
        return vm.readFile(string.concat(vm.projectRoot(), "/../test-vectors/qcs1.json"));
    }

    function test_renderVectors() public view {
        uint256 count = abi.decode(vm.parseJson(_json(), ".vectors[*].id"), (string[])).length;
        uint256 checked = 0;
        // One external call per vector: each gets fresh memory, and every JSON read
        // copies the whole file.
        for (uint256 i = 0; i < count; ++i) {
            if (this.checkVector(i)) ++checked;
        }
        // 50 vectors, 3 of them TypeScript-only (text inputs a typed call cannot carry).
        assertEq(checked, 47, "number of Solidity vectors");
    }

    /// Checks vector `i`; returns false when it does not apply to Solidity.
    function checkVector(uint256 i) external view returns (bool) {
        string memory json = _json();
        string memory p = string.concat(".vectors[", vm.toString(i), "]");
        if (!_appliesToSolidity(json, p)) return false;
        string memory id = json.readString(string.concat(p, ".id"));
        Input memory v = _read(json, p);
        bool shouldRender = json.readBool(string.concat(p, ".expect.ok"));
        try this.render(v) returns (bytes memory sentence) {
            assertTrue(shouldRender, string.concat(id, ": rendered, but the vector expects a refusal"));
            assertEq(sentence, json.readBytes(string.concat(p, ".expect.sentenceHex")), id);
            assertEq(
                bytes.concat(ClearSign.signingPrefix(v.chainId), sentence),
                json.readBytes(string.concat(p, ".expect.signedHex")),
                string.concat(id, " (signed bytes)")
            );
            if (vm.keyExistsJson(json, string.concat(p, ".context"))) {
                uint256 currentBlock = json.readUint(string.concat(p, ".context.currentBlock"));
                assertEq(
                    ClearSign.isLive(v.expiry, currentBlock),
                    json.readBool(string.concat(p, ".expect.live")),
                    string.concat(id, " (expiry)")
                );
            }
        } catch (bytes memory err) {
            assertFalse(shouldRender, string.concat(id, ": refused, but the vector expects a sentence"));
            assertEq(bytes4(err), _selector(json.readString(string.concat(p, ".expect.error"))), id);
        }
        return true;
    }

    function test_lookalikeVectors() public view {
        string memory json = _json();
        string[] memory ids = abi.decode(vm.parseJson(json, ".lookalike[*].id"), (string[]));
        assertGt(ids.length, 0);
        for (uint256 i = 0; i < ids.length; ++i) {
            string memory p = string.concat(".lookalike[", vm.toString(i), "]");
            address a = json.readAddress(string.concat(p, ".a"));
            address b = json.readAddress(string.concat(p, ".b"));
            bool expected = json.readBool(string.concat(p, ".lookalike"));
            assertEq(ClearSign.isLookalike(a, b), expected, ids[i]);
            assertEq(ClearSign.isLookalike(b, a), expected, ids[i]);
        }
    }

    /// Dispatches a vector to the matching renderer. Solidity has no generic entry
    /// point, so a name that is not one of the six actions is refused here.
    function render(Input memory v) external pure returns (bytes memory) {
        ClearSign.Envelope memory env = ClearSign.Envelope(v.chainId, v.wallet, v.nonce, v.expiry);
        ClearSign.Token memory token = ClearSign.Token(v.token, v.symbol, v.decimals);
        bytes32 a = keccak256(bytes(v.action));
        if (a == keccak256("TRANSFER")) return ClearSign.transfer(env, token, v.payee, v.label, v.amount);
        if (a == keccak256("ADD_PAYEE")) return ClearSign.addPayee(env, v.payee, v.label);
        if (a == keccak256("REMOVE_PAYEE")) return ClearSign.removePayee(env, v.payee, v.label);
        if (a == keccak256("CANCEL_ADD")) return ClearSign.cancelAdd(env, v.payee, v.label);
        if (a == keccak256("SET_LIMIT")) return ClearSign.setLimit(env, token, v.amount);
        if (a == keccak256("UPGRADE")) return ClearSign.upgrade(env, v.newWallet);
        revert ClearSign.UnknownAction();
    }

    function _appliesToSolidity(string memory json, string memory p) internal pure returns (bool) {
        string[] memory layers = json.readStringArray(string.concat(p, ".appliesTo"));
        for (uint256 i = 0; i < layers.length; ++i) {
            if (keccak256(bytes(layers[i])) == keccak256("sol")) return true;
        }
        return false;
    }

    function _read(string memory json, string memory p) internal pure returns (Input memory v) {
        string memory q = string.concat(p, ".input.");
        v.action = json.readString(string.concat(q, "action"));
        v.amount = json.readUint(string.concat(q, "amount"));
        v.chainId = json.readUint(string.concat(q, "evmChainId"));
        v.expiry = uint64(json.readUint(string.concat(q, "expiry")));
        v.newWallet = json.readAddress(string.concat(q, "newWallet"));
        v.nonce = uint64(json.readUint(string.concat(q, "nonce")));
        v.payee = json.readAddress(string.concat(q, "payeeAddress"));
        v.label = json.readString(string.concat(q, "payeeLabel"));
        v.token = json.readAddress(string.concat(q, "tokenAddress"));
        v.decimals = uint8(json.readUint(string.concat(q, "tokenDecimals")));
        v.symbol = json.readString(string.concat(q, "tokenSymbol"));
        v.wallet = json.readAddress(string.concat(q, "wallet"));
    }

    function _selector(string memory code) internal pure returns (bytes4) {
        bytes32 c = keccak256(bytes(code));
        if (c == keccak256("UnsupportedChain")) return ClearSign.UnsupportedChain.selector;
        if (c == keccak256("UnknownAction")) return ClearSign.UnknownAction.selector;
        if (c == keccak256("ZeroAddress")) return ClearSign.ZeroAddress.selector;
        if (c == keccak256("BadLabel")) return ClearSign.BadLabel.selector;
        if (c == keccak256("LabelTooLong")) return ClearSign.LabelTooLong.selector;
        if (c == keccak256("BadSymbol")) return ClearSign.BadSymbol.selector;
        if (c == keccak256("BadDecimals")) return ClearSign.BadDecimals.selector;
        if (c == keccak256("SentenceTooLong")) return ClearSign.SentenceTooLong.selector;
        revert(string.concat("no Solidity error for ", code));
    }
}
