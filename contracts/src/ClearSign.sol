// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ClearSign
/// @notice QCS-1 clear signing for QoreChain (see SPEC.md). Renders the one
///         canonical, human-readable sentence for a wallet action from the
///         action's own arguments, and checks an ML-DSA-87 signature over
///         "qorechain-msg-v1|qorechain-diana|" + sentence with QoreChain's
///         pqcVerify precompile, against the key pqcKeyStatus reports.
/// @dev    The renderers are pure and must stay byte-identical to the TypeScript
///         reference renderer (sdk/src/qcs1.ts). test-vectors/qcs1.json and a
///         differential fuzz test hold both to that. Everything here is
///         `internal`, so it is inlined into the contract that uses it.
library ClearSign {
    // ------------------------------------------------------------------ constants

    /// QoreChain precompiles, in lower case: their EIP-55 form is all lower case
    /// and solc rejects the mixed-case spelling.
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    /// pqcKeyStatus algorithm id of ML-DSA-87 (FIPS 204).
    uint8 internal constant ML_DSA_87 = 1;
    uint256 internal constant ML_DSA_87_SIGNATURE_BYTES = 4627;

    /// The only EVM chain id QCS-1 v1 renders: qorechain-diana.
    uint256 internal constant DIANA = 9800;

    uint256 internal constant MAX_SENTENCE_BYTES = 512;
    uint256 internal constant MAX_LABEL_BYTES = 32;
    uint256 internal constant MAX_SYMBOL_BYTES = 11;
    uint8 internal constant MAX_DECIMALS = 36;

    /// Token address 0 means native QOR (symbol QOR, 18 decimals).
    address internal constant NATIVE = address(0);

    /// Gas given to a token's symbol() / decimals() call, so a hostile token
    /// cannot burn the caller's gas.
    uint256 private constant METADATA_GAS = 50_000;

    bytes16 private constant HEX = "0123456789abcdef";

    // ---------------------------------------------------------------------- types

    /// The fields every sentence carries besides the action.
    struct Envelope {
        uint256 chainId;
        address wallet;
        uint64 nonce;
        uint64 expiry;
    }

    /// A token as rendered. `addr` 0 is native QOR; then symbol and decimals are ignored.
    struct Token {
        address addr;
        string symbol;
        uint8 decimals;
    }

    // --------------------------------------------------------------------- errors

    // Rendering refusals (SPEC.md §6). A call that cannot be rendered is refused.
    error UnsupportedChain(uint256 chainId);
    /// For dispatchers that take an action name: ClearSign itself has one renderer
    /// per action and no generic entry point.
    // forge-lint: disable-next-line(unused-error)
    error UnknownAction();
    error ZeroAddress();
    error BadLabel();
    error LabelTooLong();
    error BadSymbol();
    error BadDecimals();
    error SentenceTooLong();
    error TokenMetadataUnavailable(address token);

    // Verification (SPEC.md §7.2 and §7.4). All fail closed.
    error PrecompileUnavailable();
    error KeyNotRegistered();
    error WrongAlgorithm(uint8 algorithmId);
    error KeyNotProven();
    error BadPqcSignature();
    error Expired(uint64 expiry, uint256 blockNumber);

    // ----------------------------------------------------------------- renderers

    /// TRANSFER: pay `amount` base units of `token` to `payee`, stored as `label`.
    function transfer(Envelope memory env, Token memory token, address payee, string memory label, uint256 amount)
        internal
        pure
        returns (bytes memory)
    {
        bytes memory head = _header(env);
        (bytes memory tokenLines, bytes memory symbol, uint8 decimals) = _tokenBlock(token);
        bytes memory text = bytes.concat(head, "TRANSFER ", formatAmount(amount, decimals), " ", symbol, "\n", tokenLines);
        _checkLabel(label);
        text = bytes.concat(text, "\nto @", bytes(label), "\n", _nonZero(payee));
        return _finish(text, env);
    }

    /// ADD_PAYEE: start the timelock for `payee` under `label`.
    function addPayee(Envelope memory env, address payee, string memory label) internal pure returns (bytes memory) {
        return _payeeAction(env, "ADD_PAYEE @", payee, label);
    }

    /// REMOVE_PAYEE: remove `payee` (stored as `label`) from the Payee Book.
    function removePayee(Envelope memory env, address payee, string memory label) internal pure returns (bytes memory) {
        return _payeeAction(env, "REMOVE_PAYEE @", payee, label);
    }

    /// CANCEL_ADD: cancel the pending add of `payee` (pending as `label`).
    function cancelAdd(Envelope memory env, address payee, string memory label) internal pure returns (bytes memory) {
        return _payeeAction(env, "CANCEL_ADD @", payee, label);
    }

    /// SET_LIMIT: set the daily limit for `token` to `limit` base units.
    function setLimit(Envelope memory env, Token memory token, uint256 limit) internal pure returns (bytes memory) {
        bytes memory head = _header(env);
        (bytes memory tokenLines, bytes memory symbol, uint8 decimals) = _tokenBlock(token);
        return _finish(
            bytes.concat(head, "SET_LIMIT ", formatAmount(limit, decimals), " ", symbol, " per day\n", tokenLines), env
        );
    }

    /// UPGRADE: move all funds to `newWallet`.
    function upgrade(Envelope memory env, address newWallet) internal pure returns (bytes memory) {
        bytes memory head = _header(env);
        return _finish(bytes.concat(head, "UPGRADE move all funds to new wallet\n", _nonZero(newWallet)), env);
    }

    // -------------------------------------------------------------- verification

    /// The envelope for the calling contract on the current chain.
    function envelope(uint64 nonce, uint64 expiry) internal view returns (Envelope memory) {
        return Envelope(block.chainid, address(this), nonce, expiry);
    }

    /// The bytes QoreX `signArbitrary` puts before the data on this chain.
    function signingPrefix(uint256 chainId) internal pure returns (bytes memory) {
        return bytes.concat("qorechain-msg-v1|", chainName(chainId), "|");
    }

    /// Reverts unless `signer`'s registered, possession-proven ML-DSA-87 key signed
    /// signingPrefix(block.chainid) + `sentence`. Fails closed on any unexpected
    /// precompile answer, including the empty answer of an inactive precompile.
    function requireSigned(address signer, bytes memory sentence, bytes memory signature) internal view {
        (bool registered, uint8 algorithmId, bytes memory pubkey, bool proven) = keyStatus(signer);
        if (!registered || pubkey.length == 0) revert KeyNotRegistered();
        if (algorithmId != ML_DSA_87) revert WrongAlgorithm(algorithmId);
        if (!proven) revert KeyNotProven();
        if (signature.length != ML_DSA_87_SIGNATURE_BYTES) revert BadPqcSignature();

        bytes memory message = bytes.concat(signingPrefix(block.chainid), sentence);
        (bool ok, bytes memory ret) = PQC_VERIFY.staticcall(
            abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pubkey, signature, message)
        );
        if (!ok || ret.length != 32) revert PrecompileUnavailable();
        uint256 valid = abi.decode(ret, (uint256));
        if (valid > 1) revert PrecompileUnavailable();
        if (valid == 0) revert BadPqcSignature();
    }

    /// pqcKeyStatus with the live v3.2.4 shape (bool, uint8, bytes, bool). Anything
    /// shorter, or laid out differently (for example the old three-output shape),
    /// reverts PrecompileUnavailable.
    function keyStatus(address account)
        internal
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven)
    {
        (bool ok, bytes memory ret) =
            PQC_KEY_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        // Four head words plus the bytes length word.
        if (!ok || ret.length < 160) revert PrecompileUnavailable();
        uint256 offset = 0;
        assembly {
            offset := mload(add(ret, 0x60)) // third head word: where the key bytes start
        }
        if (offset != 0x80) revert PrecompileUnavailable();
        (registered, algorithmId, pubkey, possessionProven) = abi.decode(ret, (bool, uint8, bytes, bool));
    }

    /// Reverts Expired once the current block is past `expiry`.
    function requireLive(uint64 expiry) internal view {
        if (!isLive(expiry, block.number)) revert Expired(expiry, block.number);
    }

    /// An action is live while the current block is at or before its expiry block.
    function isLive(uint64 expiry, uint256 blockNumber) internal pure returns (bool) {
        return blockNumber <= expiry;
    }

    /// Two different addresses whose first 4 and last 4 hex digits match. The same
    /// address twice is not a lookalike.
    function isLookalike(address a, address b) internal pure returns (bool) {
        if (a == b) return false;
        uint160 x = uint160(a);
        uint160 y = uint160(b);
        return (x >> 144) == (y >> 144) && (x & 0xffff) == (y & 0xffff);
    }

    /// Symbol and decimals of an ERC-20, read from the token itself; native QOR for 0.
    /// Reverts TokenMetadataUnavailable when the token does not answer symbol() as
    /// an ABI string or decimals() as one word below 256.
    function tokenInfo(address token) internal view returns (Token memory) {
        if (token == NATIVE) return Token(NATIVE, "QOR", 18);

        (bool ok, uint256 size, bytes memory ret) = _metadataCall(token, abi.encodeWithSignature("decimals()"), 32);
        if (!ok || size != 32) revert TokenMetadataUnavailable(token);
        uint256 decimals = abi.decode(ret, (uint256));
        if (decimals > type(uint8).max) revert TokenMetadataUnavailable(token);

        // An ABI string: offset 0x20, length, then the bytes. Symbols longer than
        // 256 bytes are not tokens anyone needs to render.
        (ok, size, ret) = _metadataCall(token, abi.encodeWithSignature("symbol()"), 0x40 + 256);
        if (!ok || size < 64) revert TokenMetadataUnavailable(token);
        uint256 offset = 0;
        uint256 len = 0;
        assembly {
            offset := mload(add(ret, 0x20))
            len := mload(add(ret, 0x40))
        }
        if (offset != 0x20 || len > 256 || size < 0x40 + len) revert TokenMetadataUnavailable(token);
        bytes memory symbol = new bytes(len);
        for (uint256 i = 0; i < len; ++i) {
            symbol[i] = ret[0x40 + i];
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        return Token(token, string(symbol), uint8(decimals)); // checked <= 255 above
    }

    /// staticcall with a gas cap that copies at most `maxBytes` of the answer, so a
    /// hostile token can neither burn the caller's gas nor make it copy a huge
    /// return value. `size` is the full size of the answer.
    function _metadataCall(address target, bytes memory data, uint256 maxBytes)
        private
        view
        returns (bool ok, uint256 size, bytes memory ret)
    {
        assembly {
            ok := staticcall(METADATA_GAS, target, add(data, 0x20), mload(data), 0, 0)
            size := returndatasize()
            let n := size
            if gt(n, maxBytes) { n := maxBytes }
            ret := mload(0x40)
            mstore(ret, n)
            returndatacopy(add(ret, 0x20), 0, n)
            mstore(0x40, add(add(ret, 0x20), and(add(n, 31), not(31))))
        }
    }

    // --------------------------------------------------------------- field rules

    /// QCS-1 chain name for an EVM chain id (SPEC.md §4.1).
    function chainName(uint256 chainId) internal pure returns (bytes memory) {
        if (chainId == DIANA) return "qorechain-diana";
        revert UnsupportedChain(chainId);
    }

    /// Base units as QCS-1 amount text (SPEC.md §4.4): "," every three integer
    /// digits, trailing fraction zeros removed but at least min(2, decimals) kept.
    function formatAmount(uint256 value, uint8 decimals) internal pure returns (bytes memory out) {
        if (decimals > MAX_DECIMALS) revert BadDecimals();
        bytes memory digits = toDecimal(value);
        uint256 d = decimals;
        uint256 total = digits.length > d ? digits.length : d + 1; // digits after left-padding with zeros
        uint256 pad = total - digits.length;
        uint256 intLen = total - d;

        uint256 fracLen = d;
        while (fracLen > 0 && _digitAt(digits, pad, intLen + fracLen - 1) == "0") {
            --fracLen;
        }
        uint256 minFrac = d < 2 ? d : 2;
        if (fracLen < minFrac) fracLen = minFrac;

        out = new bytes(intLen + (intLen - 1) / 3 + (fracLen > 0 ? fracLen + 1 : 0));
        uint256 o = 0;
        for (uint256 i = 0; i < intLen; ++i) {
            if (i > 0 && (intLen - i) % 3 == 0) out[o++] = ",";
            out[o++] = _digitAt(digits, pad, i);
        }
        if (fracLen > 0) {
            out[o++] = ".";
            for (uint256 i = 0; i < fracLen; ++i) {
                out[o++] = _digitAt(digits, pad, intLen + i);
            }
        }
    }

    /// Decimal digits, no separators, no leading zeros.
    function toDecimal(uint256 value) internal pure returns (bytes memory out) {
        if (value == 0) return "0";
        uint256 n = 0;
        for (uint256 t = value; t != 0; t /= 10) {
            ++n;
        }
        out = new bytes(n);
        for (; value != 0; value /= 10) {
            // forge-lint: disable-next-line(unsafe-typecast)
            out[--n] = bytes1(uint8(48 + (value % 10))); // a digit, 48 to 57
        }
    }

    /// "0x" and the EIP-55 mixed-case checksum form of `a` (SPEC.md §4.2).
    function checksum(address a) internal pure returns (bytes memory out) {
        bytes memory lower = new bytes(40);
        uint160 v = uint160(a);
        for (uint256 i = 40; i > 0;) {
            --i;
            lower[i] = HEX[uint256(v & 0xf)];
            v >>= 4;
        }
        bytes32 h = keccak256(lower);
        out = new bytes(42);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i = 0; i < 40; ++i) {
            uint8 c = uint8(lower[i]);
            uint8 nibble = (uint8(h[i >> 1]) >> ((i & 1) == 0 ? 4 : 0)) & 0xf;
            if (c >= 0x61 && nibble >= 8) c -= 32; // a-f to A-F
            out[i + 2] = bytes1(c);
        }
    }

    // ----------------------------------------------------------------- internals

    function _header(Envelope memory env) private pure returns (bytes memory) {
        bytes memory chain = chainName(env.chainId);
        return bytes.concat("SeeSign v1 | ", chain, "\nwallet\n", _nonZero(env.wallet), "\n");
    }

    function _finish(bytes memory text, Envelope memory env) private pure returns (bytes memory sentence) {
        sentence = bytes.concat(text, "\nnonce ", toDecimal(env.nonce), " | expires block ", toDecimal(env.expiry));
        if (sentence.length > MAX_SENTENCE_BYTES) revert SentenceTooLong();
    }

    function _payeeAction(Envelope memory env, bytes memory verb, address payee, string memory label)
        private
        pure
        returns (bytes memory)
    {
        bytes memory head = _header(env);
        _checkLabel(label);
        return _finish(bytes.concat(head, verb, bytes(label), "\n", _nonZero(payee)), env);
    }

    /// The token lines and the symbol and decimals the amount uses (SPEC.md §4.5).
    function _tokenBlock(Token memory t)
        private
        pure
        returns (bytes memory lines, bytes memory symbol, uint8 decimals)
    {
        if (t.addr == NATIVE) return ("token QOR (native)", "QOR", 18);
        if (t.decimals > MAX_DECIMALS) revert BadDecimals();
        _checkSymbol(t.symbol);
        return (bytes.concat("token\n", checksum(t.addr)), bytes(t.symbol), t.decimals);
    }

    function _nonZero(address a) private pure returns (bytes memory) {
        if (a == address(0)) revert ZeroAddress();
        return checksum(a);
    }

    /// 1 to 32 bytes of [a-z0-9._-], first byte [a-z0-9], not starting with "0x" (SPEC.md §4.3).
    function _checkLabel(string memory label) private pure {
        bytes memory b = bytes(label);
        uint256 n = b.length;
        if (n == 0) revert BadLabel();
        if (n > MAX_LABEL_BYTES) revert LabelTooLong();
        bool ok = !(n >= 2 && b[0] == "0" && b[1] == "x");
        for (uint256 i = 0; i < n; ++i) {
            uint8 c = uint8(b[i]);
            bool alnum = (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39);
            bool punct = c == 0x2e || c == 0x5f || c == 0x2d; // . _ -
            ok = ok && (alnum || (i > 0 && punct));
        }
        if (!ok) revert BadLabel();
    }

    /// 1 to 11 bytes of [A-Za-z0-9] (SPEC.md §4.5).
    function _checkSymbol(string memory symbol) private pure {
        bytes memory b = bytes(symbol);
        uint256 n = b.length;
        bool ok = n > 0 && n <= MAX_SYMBOL_BYTES;
        for (uint256 i = 0; i < n; ++i) {
            uint8 c = uint8(b[i]);
            ok = ok && ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39));
        }
        if (!ok) revert BadSymbol();
    }

    /// Digit `i` of `digits` left-padded with `pad` zeros.
    function _digitAt(bytes memory digits, uint256 pad, uint256 i) private pure returns (bytes1) {
        return i < pad ? bytes1(0x30) : digits[i - pad]; // 0x30 is "0"
    }
}
