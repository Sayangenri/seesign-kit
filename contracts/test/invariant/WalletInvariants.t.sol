// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CommonBase} from "forge-std/Base.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {SeeSignWallet} from "../../src/SeeSignWallet.sol";
import {Base} from "../utils/Base.sol";
import {MockERC20, MockSig} from "../utils/Mocks.sol";

/// Drives the wallet with random sequences: signed actions with correct, tampered
/// or forged signatures, classical calls by the owner, calls by strangers,
/// deposits, finalising and the passage of time. Ghost variables record what was
/// legitimately authorised, so the invariants can compare it with what happened.
contract WalletHandler is CommonBase, StdUtils {
    bytes internal constant PREFIX = "qorechain-msg-v1|qorechain-diana|";

    SeeSignWallet internal immutable wallet;
    MockERC20 internal immutable fusd;
    address internal immutable owner;
    bytes internal ownerKey;
    address[] internal candidates;
    string[] internal labels;

    // ---- ghosts ----
    uint256 public fusdIn;
    uint256 public fusdOut;
    uint256 public nativeIn;
    uint256 public nativeOut;
    uint64 public verifiedActions;
    bool public transferToNonPayee;
    bool public forgedSucceeded;
    bool public classicalMovedFunds;
    bool public nonceMisstep;
    mapping(address => uint64) public signedReadyAt;
    mapping(address => uint256) public finalizedAt;

    constructor(SeeSignWallet w, MockERC20 t, address o, bytes memory key) {
        wallet = w;
        fusd = t;
        owner = o;
        ownerKey = key;
        candidates.push(0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed); // alice
        candidates.push(0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359); // bob
        candidates.push(0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB); // carol
        candidates.push(0x5AaE1234567890ABCdEF1234567890abCDEfEaed); // lookalike of alice
        candidates.push(address(0xBEEF));
        candidates.push(o); // the owner itself
        labels.push("alice");
        labels.push("bob");
        labels.push("carol");
        labels.push("dave");
        labels.push("Bad Label"); // unrenderable
    }

    receive() external payable {}

    function _sign(bytes memory sentence) internal view returns (bytes memory) {
        return MockSig.sign(ownerKey, bytes.concat(PREFIX, sentence));
    }

    function _pick(uint256 i) internal view returns (address) {
        return candidates[i % candidates.length];
    }

    function _counted(uint64 before) internal {
        if (wallet.nonce() != before + 1) nonceMisstep = true;
        ++verifiedActions;
    }

    // ---- actions ----

    function signedTransfer(uint256 who, uint256 amount, bool native, bool tamper) external {
        address payee = _pick(who);
        address token = native ? address(0) : address(fusd);
        amount = bound(amount, 1, native ? 4 ether : 600e6);
        uint64 n = wallet.nonce();
        uint64 e = uint64(block.number + 50);
        bool wasPayee = bytes(wallet.labelOf(payee)).length > 0;
        bytes memory sig = new bytes(4627);
        if (wasPayee) {
            bytes memory s = wallet.previewTransfer(token, payee, amount, n, e);
            sig = _sign(tamper ? bytes.concat(s, "!") : s);
        }
        try wallet.transfer(token, payee, amount, n, e, sig) {
            if (!wasPayee) transferToNonPayee = true;
            if (tamper) forgedSucceeded = true;
            if (native) nativeOut += amount;
            else fusdOut += amount;
            _counted(n);
        } catch {}
    }

    function signedAddPayee(uint256 who, uint256 labelIndex) external {
        address payee = _pick(who);
        string memory label = labels[labelIndex % labels.length];
        uint64 n = wallet.nonce();
        uint64 e = uint64(block.number + 50);
        try wallet.previewAddPayee(payee, label, n, e) returns (bytes memory s) {
            try wallet.addPayee(payee, label, n, e, _sign(s)) {
                signedReadyAt[payee] = wallet.readyAt(payee);
                _counted(n);
            } catch {}
        } catch {}
    }

    function finalize(uint256 who) external {
        address payee = _pick(who);
        try wallet.finalizeAdd(payee) {
            finalizedAt[payee] = block.timestamp;
        } catch {}
    }

    function signedSetLimit(bool native, uint256 limit) external {
        address token = native ? address(0) : address(fusd);
        limit = bound(limit, 0, native ? 5 ether : 1_000e6);
        uint64 n = wallet.nonce();
        uint64 e = uint64(block.number + 50);
        bytes memory sig = _sign(wallet.previewSetLimit(token, limit, n, e));
        try wallet.setLimit(token, limit, n, e, sig) {
            _counted(n);
        } catch {}
    }

    function signedRemoveOrCancel(uint256 who, bool remove) external {
        address payee = _pick(who);
        uint64 n = wallet.nonce();
        uint64 e = uint64(block.number + 50);
        if (remove) {
            try wallet.previewRemovePayee(payee, n, e) returns (bytes memory s) {
                try wallet.removePayeeSigned(payee, n, e, _sign(s)) {
                    _forget(payee);
                    _counted(n);
                } catch {}
            } catch {}
        } else {
            try wallet.previewCancelAdd(payee, n, e) returns (bytes memory s) {
                try wallet.cancelAddSigned(payee, n, e, _sign(s)) {
                    _forget(payee);
                    _counted(n);
                } catch {}
            } catch {}
        }
    }

    /// What the owner's classical key can do. None of it may move funds or the nonce.
    function classical(uint256 which, uint256 who, uint256 limit) external {
        address payee = _pick(who);
        uint256 tokenBefore = fusd.balanceOf(address(wallet));
        uint256 nativeBefore = address(wallet).balance;
        uint64 nonceBefore = wallet.nonce();
        vm.startPrank(owner);
        uint256 w = which % 6;
        if (w == 0) {
            try wallet.removePayee(payee) {
                _forget(payee);
            } catch {}
        } else if (w == 1) {
            try wallet.cancelAdd(payee) {
                _forget(payee);
            } catch {}
        } else if (w == 2) {
            try wallet.setLimitClassical(address(fusd), bound(limit, 0, 2_000e6)) {} catch {}
        } else if (w == 3) {
            try wallet.setLimitClassical(address(0), bound(limit, 0, 10 ether)) {} catch {}
        } else if (w == 4) {
            wallet.pause();
        } else {
            wallet.unpause();
        }
        vm.stopPrank();
        if (fusd.balanceOf(address(wallet)) != tokenBefore || address(wallet).balance != nativeBefore) {
            classicalMovedFunds = true;
        }
        if (wallet.nonce() != nonceBefore) nonceMisstep = true;
    }

    /// A stranger (or the owner's classical key) with junk signatures.
    function forged(uint256 which, address caller, uint256 who, bytes32 junk) external {
        address payee = _pick(who);
        bytes memory sig = bytes.concat(junk, new bytes(4627 - 32));
        uint64 n = wallet.nonce();
        uint64 e = uint64(block.number + 50);
        vm.startPrank(caller);
        uint256 w = which % 4;
        bool ok;
        if (w == 0) {
            try wallet.transfer(address(fusd), payee, 1e6, n, e, sig) {
                ok = true;
            } catch {}
        } else if (w == 1) {
            try wallet.addPayee(payee, "mallory", n, e, sig) {
                ok = true;
            } catch {}
        } else if (w == 2) {
            try wallet.setLimit(address(fusd), type(uint256).max, n, e, sig) {
                ok = true;
            } catch {}
        } else {
            try wallet.upgrade(payee, n, e, sig) {
                ok = true;
            } catch {}
        }
        vm.stopPrank();
        if (ok) forgedSucceeded = true;
    }

    function deposit(uint256 amount, bool native) external {
        amount = bound(amount, 1, native ? 5 ether : 1_000e6);
        if (native) {
            vm.deal(address(this), amount);
            (bool ok,) = address(wallet).call{value: amount}("");
            if (ok) nativeIn += amount;
        } else {
            fusd.mint(address(wallet), amount);
            fusdIn += amount;
        }
    }

    function passTime(uint256 secs, uint256 blocks) external {
        vm.warp(block.timestamp + bound(secs, 1, 1 days));
        vm.roll(block.number + bound(blocks, 1, 100));
    }

    function _forget(address payee) internal {
        delete signedReadyAt[payee];
        delete finalizedAt[payee];
    }
}

/// Layer A invariants (Phase 3 of the brief):
///   1. the wallet's balance only decreases through a PQ-verified transfer to a book payee;
///   2. the nonce never decreases or repeats: it moves by exactly one per verified action;
///   3. a payee is only in the book after a verified add and its timelock.
contract WalletInvariantsTest is StdInvariant, Base {
    WalletHandler internal handler;
    uint256 internal fusdStart;
    uint256 internal nativeStart;
    uint64 internal nonceStart;

    function setUp() public override {
        super.setUp();
        _setLimit(address(fusd), 500e6);
        _setLimit(address(0), 3 ether);
        nonceStart = wallet.nonce();
        fusdStart = fusd.balanceOf(address(wallet));
        nativeStart = address(wallet).balance;

        handler = new WalletHandler(wallet, fusd, owner, ownerKey);
        bytes4[] memory selectors = new bytes4[](9);
        selectors[0] = WalletHandler.signedTransfer.selector;
        selectors[1] = WalletHandler.signedAddPayee.selector;
        selectors[2] = WalletHandler.finalize.selector;
        selectors[3] = WalletHandler.signedSetLimit.selector;
        selectors[4] = WalletHandler.signedRemoveOrCancel.selector;
        selectors[5] = WalletHandler.classical.selector;
        selectors[6] = WalletHandler.forged.selector;
        selectors[7] = WalletHandler.deposit.selector;
        selectors[8] = WalletHandler.passTime.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
        targetContract(address(handler));
    }

    function invariant_fundsOnlyLeaveThroughVerifiedTransfersToBookPayees() public view {
        assertEq(fusd.balanceOf(address(wallet)), fusdStart + handler.fusdIn() - handler.fusdOut(), "fUSD balance");
        assertEq(address(wallet).balance, nativeStart + handler.nativeIn() - handler.nativeOut(), "QOR balance");
        assertFalse(handler.transferToNonPayee(), "paid an address that was not in the book");
        assertFalse(handler.forgedSucceeded(), "a forged or tampered signature was accepted");
        assertFalse(handler.classicalMovedFunds(), "a classical call moved funds");
    }

    function invariant_nonceMovesByExactlyOnePerVerifiedAction() public view {
        assertEq(wallet.nonce(), nonceStart + handler.verifiedActions(), "nonce");
        assertFalse(handler.nonceMisstep(), "the nonce moved by other than one");
    }

    function invariant_payeesOnlyAfterVerifiedAddAndTimelock() public view {
        (address[] memory book,) = wallet.payees();
        for (uint256 i = 0; i < book.length; ++i) {
            uint64 ready = handler.signedReadyAt(book[i]);
            assertTrue(ready != 0, "payee without a verified add");
            assertGe(handler.finalizedAt(book[i]), ready, "payee finalised before its timelock");
        }
    }

    /// The handler really reaches the paths the invariants are about (a run of
    /// only failed calls would pass every invariant and prove nothing).
    function test_handlerReachesTheInterestingPaths() public {
        handler.signedAddPayee(0, 0); // alice
        handler.passTime(301, 1);
        handler.finalize(0);
        handler.signedTransfer(0, 5e6, false, false); // verified transfer
        handler.signedTransfer(0, 5e6, false, true); // tampered: refused
        handler.forged(0, makeAddr("mallory"), 0, bytes32(uint256(1))); // refused
        handler.classical(0, 0, 0); // owner removes alice
        assertEq(handler.verifiedActions(), 2);
        assertEq(handler.fusdOut(), 5e6);
        assertFalse(handler.forgedSucceeded());
        assertFalse(handler.classicalMovedFunds());
        assertEq(wallet.labelOf(0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed), "");
    }

    function invariant_remainingNeverExceedsTheLimit() public view {
        assertLe(wallet.remainingToday(address(fusd)), wallet.dailyLimit(address(fusd)));
        assertLe(wallet.remainingToday(address(0)), wallet.dailyLimit(address(0)));
    }
}
