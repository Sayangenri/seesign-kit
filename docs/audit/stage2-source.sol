// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

// SeeSign Kit contracts, bundled for the QCAI Contract Auditor.
// Repository commit 4958094: contracts/src/ClearSign.sol, SeeSignWallet.sol,
// SeeSignFactory.sol and contracts/examples/MyEscrow.sol.
// Target: QoreChain qorechain-diana testnet (EVM chain id 9800). The precompiles at
// 0x...0a01 (pqcVerify) and 0x...0a02 (pqcKeyStatus) verify ML-DSA-87 signatures.

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

// ===================================================================== src/ClearSign.sol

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

// ===================================================================== src/SeeSignWallet.sol


/// What a wallet asks its factory before migrating to another wallet.
interface ISeeSignFactory {
    function isWallet(address wallet) external view returns (bool);
}

/// @title SeeSignWallet
/// @notice A wallet in which every action that moves funds or loosens a rule is a
///         QCS-1 sentence that the contract writes itself and the owner's
///         ML-DSA-87 key must sign. The sentence is rebuilt from the call's own
///         arguments, so a compromised interface that changes the amount, the
///         payee, the token or the action makes the signature fail.
///
///         Signed actions (anyone may submit them, for example the relayer):
///         transfer, addPayee, setLimit, upgrade, and signed forms of the safety
///         actions. Safety actions the owner's classical (secp256k1) address may
///         call directly: removePayee, cancelAdd, setLimitClassical (lower only),
///         pause, unpause. None of those can move funds.
/// @dev    Access control. Signed actions deliberately have no msg.sender check:
///         their access control is the owner's ML-DSA-87 signature over the
///         sentence the contract builds from the call's own arguments, verified in
///         `_consume` (pqcKeyStatus + pqcVerify) before any state change or
///         external call. A caller without that signature is refused with
///         BadPqcSignature; a signature for any other arguments, wallet, chain or
///         nonce is refused the same way. Classical calls are `onlyOwner`, and
///         `setLimitClassical` can only lower a limit (LimitRaiseNeedsPq).
///
///         Funds stay in this contract: native QOR and ERC-20s, no allowances.
///         Every loop is bounded: the Payee Book holds at most MAX_PAYEES entries
///         and at most MAX_TOKENS tokens carry a limit.
contract SeeSignWallet is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// Payee Book capacity: active plus pending payees.
    uint256 public constant MAX_PAYEES = 16;
    uint256 public constant MAX_PENDING = 4;
    /// Tokens that can carry a daily limit (and move in an upgrade).
    uint256 public constant MAX_TOKENS = 8;
    uint64 public constant MIN_TIMELOCK = 60;
    uint64 public constant MAX_TIMELOCK = 30 days;

    /// The account whose ML-DSA-87 key (from pqcKeyStatus) authorises signed actions.
    address public immutable owner;
    /// The factory that created this wallet; it vouches for upgrade targets.
    address public immutable factory;
    /// Seconds between a signed ADD_PAYEE and the payee becoming usable.
    uint64 public immutable timelock;

    /// The nonce the next signed action must carry. Never decreases, never repeats.
    uint64 public nonce;
    bool public paused;

    address[] private _payees;
    mapping(address payee => string) private _label;
    address[] private _pending;
    mapping(address payee => string) private _pendingLabel;
    /// When a pending payee can be finalised (0 when not pending).
    mapping(address payee => uint64) public readyAt;
    /// Which payee (active or pending) holds a label, by keccak256 of the label.
    mapping(bytes32 labelHash => address) public labelHolder;

    address[] private _tokens;
    mapping(address token => bool) private _tracked;
    /// Daily limit per token in base units (token 0 is native QOR). Default 0.
    mapping(address token => uint256) public dailyLimit;
    mapping(address token => uint256) private _spent;
    mapping(address token => uint64) private _spentDay;

    event Deposited(address indexed from, uint256 amount);
    /// Emitted for every signed action, with the hash of the sentence that was verified.
    event Signed(uint64 indexed nonce, bytes32 sentenceHash);
    event Transferred(address indexed token, address indexed payee, uint256 amount, uint64 nonce);
    event PayeeAddPending(address indexed payee, string label, uint64 readyAt);
    event PayeeAdded(address indexed payee, string label);
    event PayeeRemoved(address indexed payee, string label, bool signed);
    event AddCancelled(address indexed payee, string label, bool signed);
    event LimitSet(address indexed token, uint256 oldLimit, uint256 newLimit, bool signed);
    event Upgraded(address indexed newWallet, uint64 nonce);
    /// A token that would not report or send its balance during an upgrade; the rest still moved.
    event UpgradeTokenSkipped(address indexed token);
    event Paused(address indexed by);
    event Unpaused(address indexed by);

    error NotOwner();
    error WalletPaused();
    error BadTimelock();
    error BadNonce(uint64 expected, uint64 got);
    error PayeeNotAllowed(address payee);
    error NotPayee(address payee);
    error NotPending(address payee);
    error Timelocked(address payee, uint64 readyAt);
    error AlreadyPayee(address payee);
    error AlreadyPending(address payee);
    error LabelTaken(string label);
    error Lookalike(address payee, address similarTo);
    error BadPayee(address payee);
    error BookFull();
    error TooManyTokens();
    error ZeroAmount();
    error InsufficientBalance(address token, uint256 balance, uint256 amount);
    error OverDailyLimit(address token, uint256 amount, uint256 remaining);
    error LimitRaiseNeedsPq(uint256 oldLimit, uint256 newLimit);
    error BadUpgradeTarget(address newWallet);
    error TransferFailed();

    modifier onlyOwner() {
        _onlyOwner();
        _;
    }

    modifier whenNotPaused() {
        _whenNotPaused();
        _;
    }

    constructor(address owner_, uint64 timelock_) {
        if (owner_ == address(0)) revert ClearSign.ZeroAddress();
        if (timelock_ < MIN_TIMELOCK || timelock_ > MAX_TIMELOCK) revert BadTimelock();
        owner = owner_;
        factory = msg.sender;
        timelock = timelock_;
    }

    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    // ------------------------------------------------------------ signed actions

    /// TRANSFER: pay a Payee Book entry, within the token's daily limit.
    function transfer(address token, address payee, uint256 amount, uint64 nonce_, uint64 expiry, bytes calldata signature)
        external
        nonReentrant
        whenNotPaused
    {
        _begin(nonce_, expiry);
        if (amount == 0) revert ZeroAmount();
        bytes memory sentence = previewTransfer(token, payee, amount, nonce_, expiry);
        uint256 balance = _balanceOf(token);
        if (balance < amount) revert InsufficientBalance(token, balance, amount);
        uint256 left = remainingToday(token);
        if (amount > left) revert OverDailyLimit(token, amount, left);

        _consume(sentence, signature);
        _recordSpend(token, amount);
        emit Transferred(token, payee, amount, nonce_);
        _send(token, payee, amount);
    }

    /// ADD_PAYEE: queue a payee; it becomes usable `timelock` seconds later.
    function addPayee(address payee, string calldata label, uint64 nonce_, uint64 expiry, bytes calldata signature)
        external
        whenNotPaused
    {
        _begin(nonce_, expiry);
        bytes memory sentence = previewAddPayee(payee, label, nonce_, expiry);
        _checkNewPayee(payee, label);

        _consume(sentence, signature);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 at = uint64(block.timestamp) + timelock; // timestamps fit in uint64 for billions of years
        _pending.push(payee);
        _pendingLabel[payee] = label;
        readyAt[payee] = at;
        labelHolder[keccak256(bytes(label))] = payee;
        emit PayeeAddPending(payee, label, at);
    }

    /// SET_LIMIT: set a token's daily limit, up or down. Raising is refused while paused.
    /// @dev Authorised only by the owner's ML-DSA-87 signature over the SET_LIMIT
    ///      sentence (checked in `_consume`); the classical key can only lower a
    ///      limit, through `setLimitClassical`.
    function setLimit(address token, uint256 newLimit, uint64 nonce_, uint64 expiry, bytes calldata signature) external {
        _begin(nonce_, expiry);
        uint256 old = dailyLimit[token];
        if (newLimit > old && paused) revert WalletPaused();
        bytes memory sentence = previewSetLimit(token, newLimit, nonce_, expiry);
        _track(token);

        _consume(sentence, signature); // access control: reverts unless the owner's PQ key signed this sentence
        dailyLimit[token] = newLimit;
        emit LimitSet(token, old, newLimit, true);
    }

    /// UPGRADE: move native QOR and every tracked token to another SeeSign wallet
    /// that the same factory created for the same owner. No proxy, no delegatecall.
    function upgrade(address newWallet, uint64 nonce_, uint64 expiry, bytes calldata signature)
        external
        nonReentrant
        whenNotPaused
    {
        _begin(nonce_, expiry);
        bytes memory sentence = previewUpgrade(newWallet, nonce_, expiry);
        if (
            newWallet == address(this) || !ISeeSignFactory(factory).isWallet(newWallet)
                || SeeSignWallet(payable(newWallet)).owner() != owner
        ) revert BadUpgradeTarget(newWallet);

        _consume(sentence, signature);
        emit Upgraded(newWallet, nonce_);
        // A token that misbehaves must not trap the others: skip it and say so.
        uint256 n = _tokens.length;
        for (uint256 i = 0; i < n; ++i) {
            address t = _tokens[i];
            if (t == ClearSign.NATIVE) continue;
            try IERC20(t).balanceOf(address(this)) returns (uint256 bal) {
                if (bal > 0 && !IERC20(t).trySafeTransfer(newWallet, bal)) emit UpgradeTokenSkipped(t);
            } catch {
                emit UpgradeTokenSkipped(t);
            }
        }
        uint256 native = address(this).balance;
        if (native > 0) {
            (bool ok,) = newWallet.call{value: native}("");
            if (!ok) revert TransferFailed();
        }
    }

    /// REMOVE_PAYEE, signed form (for example through the relayer). Works while paused.
    function removePayeeSigned(address payee, uint64 nonce_, uint64 expiry, bytes calldata signature) external {
        _begin(nonce_, expiry);
        _consume(previewRemovePayee(payee, nonce_, expiry), signature);
        _removePayee(payee, true);
    }

    /// CANCEL_ADD, signed form. Works while paused.
    function cancelAddSigned(address payee, uint64 nonce_, uint64 expiry, bytes calldata signature) external {
        _begin(nonce_, expiry);
        _consume(previewCancelAdd(payee, nonce_, expiry), signature);
        _cancelAdd(payee, true);
    }

    /// Make a pending payee usable once its timelock has passed. Anyone may call it:
    /// the add was already signed by the owner's ML-DSA-87 key; this only ends the
    /// wait. Calling it first (front-running) changes nothing: before `readyAt` it
    /// reverts, after it the result is the same whoever calls, and the owner can
    /// cancel the add at any time before then.
    function finalizeAdd(address payee) external whenNotPaused {
        uint64 at = readyAt[payee];
        if (at == 0) revert NotPending(payee);
        if (block.timestamp < at) revert Timelocked(payee, at);
        string memory label = _pendingLabel[payee];
        _dropPending(payee);
        _payees.push(payee);
        _label[payee] = label;
        emit PayeeAdded(payee, label);
    }

    // ------------------------------------------- safety actions (classical key)

    /// Remove a payee. Cannot move funds.
    function removePayee(address payee) external onlyOwner {
        _removePayee(payee, false);
    }

    /// Cancel a pending add. Cannot move funds.
    function cancelAdd(address payee) external onlyOwner {
        _cancelAdd(payee, false);
    }

    /// Lower (never raise) a token's daily limit. Cannot move funds.
    function setLimitClassical(address token, uint256 newLimit) external onlyOwner {
        uint256 old = dailyLimit[token];
        if (newLimit > old) revert LimitRaiseNeedsPq(old, newLimit);
        dailyLimit[token] = newLimit;
        emit LimitSet(token, old, newLimit, false);
    }

    /// Freeze transfers, new payees, finalising, raising limits and upgrades.
    function pause() external onlyOwner {
        paused = true;
        emit Paused(msg.sender);
    }

    /// Lift the freeze. Every signed action still needs the ML-DSA-87 key.
    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused(msg.sender);
    }

    // --------------------------------------------------- the sentences (views)

    /// The exact QCS-1 sentence `transfer` will verify for these arguments.
    function previewTransfer(address token, address payee, uint256 amount, uint64 nonce_, uint64 expiry)
        public
        view
        returns (bytes memory)
    {
        string memory label = _label[payee];
        if (bytes(label).length == 0) revert PayeeNotAllowed(payee);
        return ClearSign.transfer(
            ClearSign.envelope(nonce_, expiry), ClearSign.tokenInfo(token), payee, label, amount
        );
    }

    function previewAddPayee(address payee, string memory label, uint64 nonce_, uint64 expiry)
        public
        view
        returns (bytes memory)
    {
        return ClearSign.addPayee(ClearSign.envelope(nonce_, expiry), payee, label);
    }

    function previewRemovePayee(address payee, uint64 nonce_, uint64 expiry) public view returns (bytes memory) {
        string memory label = _label[payee];
        if (bytes(label).length == 0) revert NotPayee(payee);
        return ClearSign.removePayee(ClearSign.envelope(nonce_, expiry), payee, label);
    }

    function previewCancelAdd(address payee, uint64 nonce_, uint64 expiry) public view returns (bytes memory) {
        if (readyAt[payee] == 0) revert NotPending(payee);
        return ClearSign.cancelAdd(ClearSign.envelope(nonce_, expiry), payee, _pendingLabel[payee]);
    }

    function previewSetLimit(address token, uint256 newLimit, uint64 nonce_, uint64 expiry)
        public
        view
        returns (bytes memory)
    {
        return ClearSign.setLimit(ClearSign.envelope(nonce_, expiry), ClearSign.tokenInfo(token), newLimit);
    }

    function previewUpgrade(address newWallet, uint64 nonce_, uint64 expiry) public view returns (bytes memory) {
        return ClearSign.upgrade(ClearSign.envelope(nonce_, expiry), newWallet);
    }

    // -------------------------------------------------------------------- views

    function payees() external view returns (address[] memory addrs, string[] memory labels) {
        addrs = _payees;
        labels = new string[](addrs.length);
        for (uint256 i = 0; i < addrs.length; ++i) {
            labels[i] = _label[addrs[i]];
        }
    }

    function pendingPayees() external view returns (address[] memory addrs, string[] memory labels, uint64[] memory ready) {
        addrs = _pending;
        labels = new string[](addrs.length);
        ready = new uint64[](addrs.length);
        for (uint256 i = 0; i < addrs.length; ++i) {
            labels[i] = _pendingLabel[addrs[i]];
            ready[i] = readyAt[addrs[i]];
        }
    }

    function tokens() external view returns (address[] memory) {
        return _tokens;
    }

    function labelOf(address payee) external view returns (string memory) {
        return _label[payee];
    }

    /// Spent today (UTC day) for a token, in base units.
    function spentToday(address token) public view returns (uint256) {
        return _spentDay[token] == _today() ? _spent[token] : 0;
    }

    /// What can still be sent today for a token, in base units.
    function remainingToday(address token) public view returns (uint256) {
        uint256 limit = dailyLimit[token];
        uint256 spent = spentToday(token);
        return spent >= limit ? 0 : limit - spent;
    }

    // ---------------------------------------------------------------- internals

    function _onlyOwner() private view {
        if (msg.sender != owner) revert NotOwner();
    }

    function _whenNotPaused() private view {
        if (paused) revert WalletPaused();
    }

    /// Checks shared by every signed action: still live, and the next nonce.
    function _begin(uint64 nonce_, uint64 expiry) private view {
        ClearSign.requireLive(expiry);
        if (nonce_ != nonce) revert BadNonce(nonce, nonce_);
    }

    /// Verifies the owner's ML-DSA-87 signature over the sentence, then uses up the
    /// nonce. Runs after every other check and before any external call.
    function _consume(bytes memory sentence, bytes calldata signature) private {
        ClearSign.requireSigned(owner, sentence, signature);
        uint64 n = nonce;
        nonce = n + 1;
        emit Signed(n, keccak256(sentence));
    }

    function _checkNewPayee(address payee, string calldata label) private view {
        if (payee == address(this)) revert BadPayee(payee);
        if (bytes(_label[payee]).length != 0) revert AlreadyPayee(payee);
        if (readyAt[payee] != 0) revert AlreadyPending(payee);
        if (labelHolder[keccak256(bytes(label))] != address(0)) revert LabelTaken(label);
        if (_payees.length + _pending.length >= MAX_PAYEES || _pending.length >= MAX_PENDING) revert BookFull();
        address similar = _findLookalike(payee);
        if (similar != address(0)) revert Lookalike(payee, similar);
    }

    /// The owner, payee or pending payee that `payee` imitates, or 0.
    function _findLookalike(address payee) private view returns (address) {
        if (ClearSign.isLookalike(payee, owner)) return owner;
        uint256 n = _payees.length;
        for (uint256 i = 0; i < n; ++i) {
            if (ClearSign.isLookalike(payee, _payees[i])) return _payees[i];
        }
        n = _pending.length;
        for (uint256 i = 0; i < n; ++i) {
            if (ClearSign.isLookalike(payee, _pending[i])) return _pending[i];
        }
        return address(0);
    }

    function _removePayee(address payee, bool signed) private {
        string memory label = _label[payee];
        if (bytes(label).length == 0) revert NotPayee(payee);
        _removeFrom(_payees, payee);
        delete _label[payee];
        delete labelHolder[keccak256(bytes(label))];
        emit PayeeRemoved(payee, label, signed);
    }

    function _cancelAdd(address payee, bool signed) private {
        if (readyAt[payee] == 0) revert NotPending(payee);
        string memory label = _pendingLabel[payee];
        _dropPending(payee);
        delete labelHolder[keccak256(bytes(label))];
        emit AddCancelled(payee, label, signed);
    }

    function _dropPending(address payee) private {
        _removeFrom(_pending, payee);
        delete _pendingLabel[payee];
        delete readyAt[payee];
    }

    /// Swap-and-pop removal. `list` is the Payee Book or the pending list, so it
    /// never holds more than MAX_PAYEES entries.
    function _removeFrom(address[] storage list, address item) private {
        uint256 n = list.length;
        for (uint256 i = 0; i < n; ++i) {
            if (list[i] == item) {
                list[i] = list[n - 1];
                list.pop();
                return;
            }
        }
    }

    function _track(address token) private {
        if (_tracked[token]) return;
        if (_tokens.length >= MAX_TOKENS) revert TooManyTokens();
        _tracked[token] = true;
        _tokens.push(token);
    }

    /// Called only after `amount <= remainingToday(token)` was checked, so the
    /// running total never exceeds the limit (and 0.8 arithmetic is checked anyway).
    function _recordSpend(address token, uint256 amount) private {
        uint64 day = _today();
        if (_spentDay[token] != day) {
            _spentDay[token] = day;
            _spent[token] = amount;
        } else {
            _spent[token] += amount;
        }
    }

    function _today() private view returns (uint64) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(block.timestamp / 1 days); // day numbers fit in uint64
    }

    function _balanceOf(address token) private view returns (uint256) {
        return token == ClearSign.NATIVE ? address(this).balance : IERC20(token).balanceOf(address(this));
    }

    function _send(address token, address to, uint256 amount) private {
        if (token == ClearSign.NATIVE) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }
}

// ===================================================================== src/SeeSignFactory.sol


/// @title SeeSignFactory
/// @notice Creates SeeSign wallets and is the single relay entry point. A
///         relayer's scoped EVM window can list at most 16 targets, so it lists
///         only this factory; `relay` forwards signed actions to any wallet the
///         factory created. Forwarding adds no authority: every relayable wallet
///         function checks the owner's ML-DSA-87 signature itself (or, for
///         finalizeAdd, only ends a timelock the owner already signed).
contract SeeSignFactory is ISeeSignFactory {
    /// Timelock for wallets created here, in seconds.
    uint64 public immutable timelock;

    mapping(address wallet => bool) public isWallet;
    mapping(address owner => address[]) private _walletsOf;

    event WalletCreated(address indexed owner, address indexed wallet, uint256 index);
    event Relayed(address indexed wallet, bytes4 indexed selector, address indexed sender);

    error KeyNotReady(address owner);
    error UnknownWallet(address wallet);
    error NotRelayable(bytes4 selector);

    constructor(uint64 timelock_) {
        timelock = timelock_;
    }

    /// Create a wallet for `owner`. Anyone may call it (the relayer onboards users
    /// this way); a wallet does nothing without the owner's signatures. The owner
    /// needs a registered, possession-proven ML-DSA-87 key, or the wallet could
    /// never act.
    function createWallet(address owner) external returns (address wallet) {
        (bool registered, uint8 algorithmId,, bool proven) = ClearSign.keyStatus(owner);
        if (!registered || algorithmId != ClearSign.ML_DSA_87 || !proven) revert KeyNotReady(owner);
        wallet = address(new SeeSignWallet(owner, timelock));
        isWallet[wallet] = true;
        _walletsOf[owner].push(wallet);
        emit WalletCreated(owner, wallet, _walletsOf[owner].length - 1);
    }

    function walletsOf(address owner) external view returns (address[] memory) {
        return _walletsOf[owner];
    }

    /// Forward a signed action to one of this factory's wallets and bubble up its
    /// result or revert. Only functions that do not depend on msg.sender are relayable.
    function relay(address wallet, bytes calldata data) external returns (bytes memory result) {
        if (!isWallet[wallet]) revert UnknownWallet(wallet);
        bytes4 selector = data.length >= 4 ? bytes4(data[:4]) : bytes4(0);
        if (!isRelayable(selector)) revert NotRelayable(selector);
        emit Relayed(wallet, selector, msg.sender);
        (bool ok, bytes memory ret) = wallet.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        return ret;
    }

    function isRelayable(bytes4 selector) public pure returns (bool) {
        return selector == SeeSignWallet.transfer.selector || selector == SeeSignWallet.addPayee.selector
            || selector == SeeSignWallet.setLimit.selector || selector == SeeSignWallet.upgrade.selector
            || selector == SeeSignWallet.removePayeeSigned.selector || selector == SeeSignWallet.cancelAddSigned.selector
            || selector == SeeSignWallet.finalizeAdd.selector;
    }
}

// ===================================================================== examples/MyEscrow.sol


/// @title MyEscrow: protecting any action with one ClearSign check
/// @notice The buyer's ML-DSA-87 key must sign the QCS-1 sentence that pays the
///         escrowed QOR to the seller. The contract writes that sentence itself
///         from its own state, so the buyer signs exactly what will happen.
contract MyEscrow {
    address public immutable buyer;
    address payable public immutable seller;
    bool public released;

    error AlreadyReleased();
    error PayoutFailed();

    constructor(address buyer_, address payable seller_) payable {
        buyer = buyer_;
        seller = seller_;
    }

    /// What the buyer signs: a TRANSFER of the whole balance to the payee labelled
    /// "seller" (nonce 0: an escrow releases once).
    function releaseSentence(uint64 expiry) public view returns (bytes memory) {
        return ClearSign.transfer(
            ClearSign.envelope(0, expiry), ClearSign.tokenInfo(ClearSign.NATIVE), seller, "seller", address(this).balance
        );
    }

    function release(uint64 expiry, bytes calldata mldsaSignature) external {
        if (released) revert AlreadyReleased();
        ClearSign.requireLive(expiry);
        ClearSign.requireSigned(buyer, releaseSentence(expiry), mldsaSignature); // the one check
        released = true;
        (bool ok,) = seller.call{value: address(this).balance}("");
        if (!ok) revert PayoutFailed();
    }
}
