// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ClearSign} from "./ClearSign.sol";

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
