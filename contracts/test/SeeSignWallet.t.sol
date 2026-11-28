// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ClearSign} from "../src/ClearSign.sol";
import {SeeSignWallet} from "../src/SeeSignWallet.sol";
import {Base} from "./utils/Base.sol";
import {
    BrokenToken,
    FalseTransferToken,
    MockERC20,
    MockKeyStatus,
    MockSig,
    NoMetadataToken,
    RejectsNative
} from "./utils/Mocks.sol";

contract SeeSignWalletTest is Base {
    /// Same first 4 and last 4 hex digits as ALICE (the lookalike vector).
    address internal constant ALICE_LOOKALIKE = 0x5AaE1234567890ABCdEF1234567890abCDEfEaed;

    function setUp() public override {
        super.setUp();
        _addPayee(ALICE, "alice");
        // 1,000 fUSD a day: above Drill 1's tampered 500, so that call reaches the signature check.
        _setLimit(address(fusd), 1_000e6);
        _setLimit(address(0), 5 ether);
    }

    // =============================================================== TRANSFER

    function test_transfer_erc20() public {
        uint64 n = wallet.nonce();
        _transfer(address(fusd), ALICE, 5e6);
        assertEq(fusd.balanceOf(ALICE), 5e6);
        assertEq(fusd.balanceOf(address(wallet)), 995e6);
        assertEq(wallet.nonce(), n + 1);
        assertEq(wallet.spentToday(address(fusd)), 5e6);
        assertEq(wallet.remainingToday(address(fusd)), 995e6);
    }

    function test_transfer_native() public {
        uint256 before = ALICE.balance;
        _transfer(address(0), ALICE, 1 ether);
        assertEq(ALICE.balance, before + 1 ether);
    }

    function test_transfer_emitsSentenceHashAndTransferred() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory s = wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e);
        bytes memory sig = _sign(s);
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.Signed(n, keccak256(s));
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.Transferred(address(fusd), ALICE, 5e6, n);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
    }

    function test_transfer_previewIsTheQcs1Sentence() public view {
        bytes memory s = wallet.previewTransfer(address(fusd), ALICE, 5e6, 7, 10_930_000);
        bytes memory expected = bytes.concat(
            "SeeSign v1 | qorechain-diana\nwallet\n",
            ClearSign.checksum(address(wallet)),
            "\nTRANSFER 5.00 fUSD\ntoken\n",
            ClearSign.checksum(address(fusd)),
            "\nto @alice\n0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed\nnonce 7 | expires block 10930000"
        );
        assertEq(s, expected);
    }

    // Drill 1: the screen showed "TRANSFER 5.00 fUSD to alice" and the user signed
    // that; a compromised frontend submits 500 fUSD to bob with the same signature.
    function test_drill1_hackedScreen_BadPqcSignature() public {
        _addPayee(BOB, "bob");
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.transfer(address(fusd), BOB, 500e6, n, e, sig);
        assertEq(fusd.balanceOf(BOB), 0);
        assertEq(wallet.nonce(), n);
    }

    function test_transfer_tamperedAmountOnly_BadPqcSignature() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.transfer(address(fusd), ALICE, 50e6, n, e, sig);
    }

    function test_transfer_tamperedTokenOnly_BadPqcSignature() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 1e6, n, e));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.transfer(address(0), ALICE, 1e6, n, e, sig); // same number, native QOR instead
    }

    function test_transfer_tamperedExpiry_BadPqcSignature() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e + 1, sig);
    }

    function test_transfer_signatureForAnotherWallet_BadPqcSignature() public {
        // A second wallet of the same owner in the same state, at the same nonce.
        SeeSignWallet other = SeeSignWallet(payable(factory.createWallet(owner)));
        _addPayeeTo(other, ALICE, "alice");
        _setLimitTo(other, address(fusd), 1_000e6);
        _setLimitTo(other, address(0), 5 ether);
        fusd.mint(address(other), 1_000e6);
        uint64 n = wallet.nonce();
        assertEq(other.nonce(), n);
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        // Same owner, same arguments, different wallet: only the wallet line differs.
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        other.transfer(address(fusd), ALICE, 5e6, n, e, sig);
    }

    function test_transfer_unknownPayee_PayeeNotAllowed() public {
        uint64 n = wallet.nonce();
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.PayeeNotAllowed.selector, BOB));
        wallet.transfer(address(fusd), BOB, 5e6, n, _exp(), new bytes(4627));
    }

    function test_transfer_pendingPayee_PayeeNotAllowed() public {
        _queuePayee(BOB, "bob");
        uint64 n = wallet.nonce();
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.PayeeNotAllowed.selector, BOB));
        wallet.transfer(address(fusd), BOB, 5e6, n, _exp(), new bytes(4627));
    }

    function test_transfer_forgedMldsaKey_BadPqcSignature() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory forged = _signWith(_key(0x66), wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, forged);
    }

    function test_transfer_KeyNotRegistered() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        MockKeyStatus(PQC_KEY_STATUS).set(owner, false, 0, "", false);
        vm.expectRevert(ClearSign.KeyNotRegistered.selector);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
    }

    function test_transfer_KeyNotProven() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        MockKeyStatus(PQC_KEY_STATUS).set(owner, true, 1, ownerKey, false);
        vm.expectRevert(ClearSign.KeyNotProven.selector);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
    }

    function test_transfer_WrongAlgorithm() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        MockKeyStatus(PQC_KEY_STATUS).set(owner, true, 3, ownerKey, true);
        vm.expectRevert(abi.encodeWithSelector(ClearSign.WrongAlgorithm.selector, uint8(3)));
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
    }

    function test_transfer_precompileInactive_PrecompileUnavailable() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        vm.etch(PQC_VERIFY, hex"00");
        vm.expectRevert(ClearSign.PrecompileUnavailable.selector);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
    }

    function test_transfer_Expired() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        vm.roll(uint256(e) + 1);
        vm.expectRevert(abi.encodeWithSelector(ClearSign.Expired.selector, e, uint256(e) + 1));
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
    }

    function test_transfer_atExpiryBlock_succeeds() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        vm.roll(e);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
        assertEq(fusd.balanceOf(ALICE), 5e6);
    }

    function test_transfer_replayedNonce_BadNonce() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.BadNonce.selector, n + 1, n));
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
        assertEq(fusd.balanceOf(ALICE), 5e6);
    }

    function test_transfer_futureNonce_BadNonce() public {
        uint64 n = wallet.nonce();
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.BadNonce.selector, n, n + 5));
        wallet.transfer(address(fusd), ALICE, 5e6, n + 5, _exp(), new bytes(4627));
    }

    function test_transfer_OverDailyLimit() public {
        fusd.mint(address(wallet), 1_000e6); // enough balance, so the limit is what refuses
        _transfer(address(fusd), ALICE, 600e6);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 500e6, n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.OverDailyLimit.selector, address(fusd), 500e6, 400e6));
        wallet.transfer(address(fusd), ALICE, 500e6, n, e, sig);
    }

    function test_transfer_twiceInOneDay_accumulates() public {
        _transfer(address(fusd), ALICE, 100e6);
        _transfer(address(fusd), ALICE, 250e6);
        assertEq(wallet.spentToday(address(fusd)), 350e6);
        assertEq(wallet.remainingToday(address(fusd)), 650e6);
    }

    function test_transfer_limitResetsNextDay() public {
        _transfer(address(fusd), ALICE, 900e6);
        vm.warp(block.timestamp + 1 days);
        assertEq(wallet.spentToday(address(fusd)), 0);
        _transfer(address(fusd), ALICE, 90e6);
        assertEq(fusd.balanceOf(ALICE), 990e6);
    }

    function test_transfer_tokenWithoutLimit_OverDailyLimit() public {
        MockERC20 other = new MockERC20("Fest ETH", "fETH", 18);
        other.mint(address(wallet), 1e18);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(other), ALICE, 1, n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.OverDailyLimit.selector, address(other), 1, 0));
        wallet.transfer(address(other), ALICE, 1, n, e, sig);
    }

    function test_transfer_paused_WalletPaused() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        vm.prank(owner);
        wallet.pause();
        vm.expectRevert(SeeSignWallet.WalletPaused.selector);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
    }

    function test_transfer_ZeroAmount() public {
        uint64 n = wallet.nonce();
        vm.expectRevert(SeeSignWallet.ZeroAmount.selector);
        wallet.transfer(address(fusd), ALICE, 0, n, _exp(), new bytes(4627));
    }

    function test_transfer_InsufficientBalance() public {
        _setLimit(address(fusd), 5_000e6);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 2_000e6, n, e));
        vm.expectRevert(
            abi.encodeWithSelector(SeeSignWallet.InsufficientBalance.selector, address(fusd), 1_000e6, 2_000e6)
        );
        wallet.transfer(address(fusd), ALICE, 2_000e6, n, e, sig);
    }

    function test_transfer_unrenderableToken_TokenMetadataUnavailable() public {
        address t = address(new NoMetadataToken());
        uint64 n = wallet.nonce();
        vm.expectRevert(abi.encodeWithSelector(ClearSign.TokenMetadataUnavailable.selector, t));
        wallet.transfer(t, ALICE, 1, n, _exp(), new bytes(4627));
    }

    function test_transfer_nativeToRejectingPayee_TransferFailed() public {
        address rejector = address(new RejectsNative());
        _addPayee(rejector, "rejector");
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(0), rejector, 1 ether, n, e));
        vm.expectRevert(SeeSignWallet.TransferFailed.selector);
        wallet.transfer(address(0), rejector, 1 ether, n, e, sig);
    }

    // ================================================== Drill 2: stolen classical key

    /// The owner's secp256k1 key leaked while an EVM window was open. Everything that
    /// moves funds or loosens a rule needs the ML-DSA-87 key; what the classical key
    /// can do moves nothing.
    function test_drill2_stolenClassicalKey_cannotMoveFundsOrAddPayees() public {
        address attacker = makeAddr("attacker");
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        // An ECDSA signature by the owner's own classical key over the real sentence.
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xA11CE, keccak256(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e)));
        bytes memory ecdsaSig = abi.encodePacked(r, s, v);

        vm.startPrank(owner);
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, ecdsaSig);
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.addPayee(attacker, "attacker", n, e, new bytes(4627));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.LimitRaiseNeedsPq.selector, 1_000e6, 1_000_000e6));
        wallet.setLimitClassical(address(fusd), 1_000_000e6);
        vm.stopPrank();

        assertEq(fusd.balanceOf(address(wallet)), 1_000e6);
        assertEq(address(wallet).balance, 10 ether);
        assertEq(wallet.readyAt(attacker), 0);
        assertEq(wallet.nonce(), n);
    }

    function test_classicalSafetyFunctions_neverMoveFunds() public {
        _queuePayee(BOB, "bob");
        uint256 tokenBefore = fusd.balanceOf(address(wallet));
        uint256 nativeBefore = address(wallet).balance;
        uint64 nonceBefore = wallet.nonce();

        vm.startPrank(owner);
        wallet.pause();
        wallet.unpause();
        wallet.removePayee(ALICE);
        wallet.cancelAdd(BOB);
        wallet.setLimitClassical(address(fusd), 0);
        wallet.setLimitClassical(address(0), 0);
        vm.stopPrank();

        assertEq(fusd.balanceOf(address(wallet)), tokenBefore);
        assertEq(address(wallet).balance, nativeBefore);
        assertEq(wallet.nonce(), nonceBefore);
        assertEq(fusd.balanceOf(owner), 0);
    }

    function test_classicalFunctions_onlyOwner() public {
        address stranger = makeAddr("stranger");
        vm.startPrank(stranger);
        vm.expectRevert(SeeSignWallet.NotOwner.selector);
        wallet.removePayee(ALICE);
        vm.expectRevert(SeeSignWallet.NotOwner.selector);
        wallet.cancelAdd(BOB);
        vm.expectRevert(SeeSignWallet.NotOwner.selector);
        wallet.setLimitClassical(address(fusd), 0);
        vm.expectRevert(SeeSignWallet.NotOwner.selector);
        wallet.pause();
        vm.expectRevert(SeeSignWallet.NotOwner.selector);
        wallet.unpause();
        vm.stopPrank();
    }

    // ===================================================== ADD_PAYEE and timelock

    function test_addPayee_pendingThenFinalizedAfterTimelock() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewAddPayee(BOB, "bob", n, e));
        uint64 ready = uint64(block.timestamp) + TIMELOCK;
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.PayeeAddPending(BOB, "bob", ready);
        wallet.addPayee(BOB, "bob", n, e, sig);
        assertEq(wallet.readyAt(BOB), ready);
        assertEq(wallet.labelOf(BOB), "");

        vm.warp(ready);
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.PayeeAdded(BOB, "bob");
        wallet.finalizeAdd(BOB);
        assertEq(wallet.labelOf(BOB), "bob");
        assertEq(wallet.readyAt(BOB), 0);
        _transfer(address(fusd), BOB, 1e6);
        assertEq(fusd.balanceOf(BOB), 1e6);
    }

    function test_finalizeAdd_beforeTimelock_Timelocked() public {
        _queuePayee(BOB, "bob");
        uint64 ready = wallet.readyAt(BOB);
        vm.warp(ready - 1);
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.Timelocked.selector, BOB, ready));
        wallet.finalizeAdd(BOB);
    }

    function test_finalizeAdd_notPending_NotPending() public {
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.NotPending.selector, BOB));
        wallet.finalizeAdd(BOB);
    }

    function test_finalizeAdd_paused_WalletPaused() public {
        _queuePayee(BOB, "bob");
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(owner);
        wallet.pause();
        vm.expectRevert(SeeSignWallet.WalletPaused.selector);
        wallet.finalizeAdd(BOB);
    }

    // Drill 3: an address with the same first 4 and last 4 hex digits as alice.
    // Refused on chain even with a valid signature.
    function test_drill3_lookalikeOfPayee_Lookalike() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewAddPayee(ALICE_LOOKALIKE, "alice2", n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.Lookalike.selector, ALICE_LOOKALIKE, ALICE));
        wallet.addPayee(ALICE_LOOKALIKE, "alice2", n, e, sig);
    }

    function test_addPayee_lookalikeOfPendingPayee_Lookalike() public {
        _queuePayee(BOB, "bob");
        address bobLookalike = address(uint160(BOB) ^ (uint160(1) << 80));
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewAddPayee(bobLookalike, "bob2", n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.Lookalike.selector, bobLookalike, BOB));
        wallet.addPayee(bobLookalike, "bob2", n, e, sig);
    }

    function test_addPayee_lookalikeOfOwner_Lookalike() public {
        address ownerLookalike = address(uint160(owner) ^ (uint160(0xff) << 72));
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewAddPayee(ownerLookalike, "me", n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.Lookalike.selector, ownerLookalike, owner));
        wallet.addPayee(ownerLookalike, "me", n, e, sig);
    }

    function test_addPayee_ownerItselfIsNotALookalike() public {
        _addPayee(owner, "me");
        assertEq(wallet.labelOf(owner), "me");
    }

    function test_addPayee_AlreadyPayee() public {
        uint64 n = wallet.nonce();
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.AlreadyPayee.selector, ALICE));
        wallet.addPayee(ALICE, "alice9", n, _exp(), new bytes(4627));
    }

    function test_addPayee_AlreadyPending() public {
        _queuePayee(BOB, "bob");
        uint64 n = wallet.nonce();
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.AlreadyPending.selector, BOB));
        wallet.addPayee(BOB, "bob9", n, _exp(), new bytes(4627));
    }

    function test_addPayee_LabelTaken() public {
        uint64 n = wallet.nonce();
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.LabelTaken.selector, "alice"));
        wallet.addPayee(BOB, "alice", n, _exp(), new bytes(4627));
    }

    function test_addPayee_unrenderableLabels() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        vm.expectRevert(ClearSign.BadLabel.selector);
        wallet.addPayee(BOB, "Bob", n, e, new bytes(4627));
        vm.expectRevert(ClearSign.BadLabel.selector);
        wallet.addPayee(BOB, unicode"bøb", n, e, new bytes(4627));
        vm.expectRevert(ClearSign.BadLabel.selector);
        wallet.addPayee(BOB, "bob\n0x5aAeb6053F3E94C9", n, e, new bytes(4627));
        vm.expectRevert(ClearSign.LabelTooLong.selector);
        wallet.addPayee(BOB, "abcdefghijklmnopqrstuvwxyz0123456", n, e, new bytes(4627));
        vm.expectRevert(ClearSign.BadLabel.selector);
        wallet.addPayee(BOB, "", n, e, new bytes(4627));
    }

    function test_addPayee_zeroAddress_ZeroAddress() public {
        uint64 n = wallet.nonce();
        vm.expectRevert(ClearSign.ZeroAddress.selector);
        wallet.addPayee(address(0), "nobody", n, _exp(), new bytes(4627));
    }

    function test_addPayee_walletItself_BadPayee() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewAddPayee(address(wallet), "self", n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.BadPayee.selector, address(wallet)));
        wallet.addPayee(address(wallet), "self", n, e, sig);
    }

    function test_addPayee_tooManyPending_BookFull() public {
        for (uint256 i = 0; i < 4; ++i) {
            _queuePayee(address(uint160(0x1000 + i * 0x10001)), string.concat("p", vm.toString(i)));
        }
        address fifth = address(uint160(0x9999999));
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewAddPayee(fifth, "p4", n, e));
        vm.expectRevert(SeeSignWallet.BookFull.selector);
        wallet.addPayee(fifth, "p4", n, e, sig);
    }

    function test_addPayee_paused_WalletPaused() public {
        vm.prank(owner);
        wallet.pause();
        uint64 n = wallet.nonce();
        vm.expectRevert(SeeSignWallet.WalletPaused.selector);
        wallet.addPayee(BOB, "bob", n, _exp(), new bytes(4627));
    }

    // ============================================== REMOVE_PAYEE and CANCEL_ADD

    function test_removePayee_classical() public {
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.PayeeRemoved(ALICE, "alice", false);
        vm.prank(owner);
        wallet.removePayee(ALICE);
        assertEq(wallet.labelOf(ALICE), "");
        assertEq(wallet.labelHolder(keccak256("alice")), address(0));
    }

    function test_removePayee_signedThroughRelayer() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewRemovePayee(ALICE, n, e));
        vm.prank(relayer);
        wallet.removePayeeSigned(ALICE, n, e, sig);
        assertEq(wallet.labelOf(ALICE), "");
        assertEq(wallet.nonce(), n + 1);
    }

    function test_removePayeeSigned_notPayee_NotPayee() public {
        uint64 n = wallet.nonce();
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.NotPayee.selector, BOB));
        wallet.removePayeeSigned(BOB, n, _exp(), new bytes(4627));
    }

    function test_cancelAddSigned_notPending_NotPending() public {
        uint64 n = wallet.nonce();
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.NotPending.selector, BOB));
        wallet.cancelAddSigned(BOB, n, _exp(), new bytes(4627));
    }

    function test_removePayee_notPayee_NotPayee() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.NotPayee.selector, BOB));
        wallet.removePayee(BOB);
    }

    function test_removePayee_freesTheLabel() public {
        vm.prank(owner);
        wallet.removePayee(ALICE);
        _addPayee(CAROL, "alice");
        assertEq(wallet.labelOf(CAROL), "alice");
    }

    function test_cancelAdd_classical() public {
        _queuePayee(BOB, "bob");
        vm.prank(owner);
        wallet.cancelAdd(BOB);
        assertEq(wallet.readyAt(BOB), 0);
        vm.warp(block.timestamp + TIMELOCK);
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.NotPending.selector, BOB));
        wallet.finalizeAdd(BOB);
    }

    function test_cancelAdd_signedWorksWhilePaused() public {
        _queuePayee(BOB, "bob");
        vm.prank(owner);
        wallet.pause();
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewCancelAdd(BOB, n, e));
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.AddCancelled(BOB, "bob", true);
        wallet.cancelAddSigned(BOB, n, e, sig);
        assertEq(wallet.readyAt(BOB), 0);
        assertEq(wallet.labelHolder(keccak256("bob")), address(0));
    }

    function test_cancelAdd_notPending_NotPending() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.NotPending.selector, BOB));
        wallet.cancelAdd(BOB);
    }

    // ================================================================ SET_LIMIT

    function test_setLimit_signedRaise() public {
        _setLimit(address(fusd), 2_000e6);
        assertEq(wallet.dailyLimit(address(fusd)), 2_000e6);
    }

    function test_setLimitClassical_lowers() public {
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.LimitSet(address(fusd), 1_000e6, 10e6, false);
        vm.prank(owner);
        wallet.setLimitClassical(address(fusd), 10e6);
        assertEq(wallet.dailyLimit(address(fusd)), 10e6);
    }

    function test_setLimitClassical_raise_LimitRaiseNeedsPq() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.LimitRaiseNeedsPq.selector, 1_000e6, 1_001e6));
        wallet.setLimitClassical(address(fusd), 1_001e6);
    }

    function test_setLimit_raiseWhilePaused_WalletPaused() public {
        vm.prank(owner);
        wallet.pause();
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewSetLimit(address(fusd), 2_000e6, n, e));
        vm.expectRevert(SeeSignWallet.WalletPaused.selector);
        wallet.setLimit(address(fusd), 2_000e6, n, e, sig);
    }

    function test_setLimit_signedLowerWhilePaused_succeeds() public {
        vm.prank(owner);
        wallet.pause();
        _setLimit(address(fusd), 1e6);
        assertEq(wallet.dailyLimit(address(fusd)), 1e6);
    }

    function test_setLimit_tooManyTokens_TooManyTokens() public {
        for (uint256 i = 0; i < 6; ++i) {
            // two tokens are already tracked (fUSD, native QOR)
            _setLimit(address(new MockERC20("T", string.concat("T", vm.toString(i)), 6)), 1);
        }
        address ninth = address(new MockERC20("T", "T9", 6));
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewSetLimit(ninth, 1, n, e));
        vm.expectRevert(SeeSignWallet.TooManyTokens.selector);
        wallet.setLimit(ninth, 1, n, e, sig);
    }

    function test_setLimit_forgedSignature_BadPqcSignature() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory forged = _signWith(_key(0x66), wallet.previewSetLimit(address(fusd), 1_000_000e6, n, e));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.setLimit(address(fusd), 1_000_000e6, n, e, forged);
    }

    // ================================================================== UPGRADE

    function test_upgrade_movesAllFunds() public {
        SeeSignWallet next = SeeSignWallet(payable(factory.createWallet(owner)));
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewUpgrade(address(next), n, e));
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.Upgraded(address(next), n);
        vm.prank(relayer);
        wallet.upgrade(address(next), n, e, sig);
        assertEq(fusd.balanceOf(address(next)), 1_000e6);
        assertEq(address(next).balance, 10 ether);
        assertEq(fusd.balanceOf(address(wallet)), 0);
        assertEq(address(wallet).balance, 0);
    }

    function test_upgrade_skipsBrokenTokenAndMovesTheRest() public {
        BrokenToken broken = new BrokenToken();
        // Track it with a signed limit, as an owner might for any token.
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewSetLimit(address(broken), 1, n, e));
        wallet.setLimit(address(broken), 1, n, e, sig);

        SeeSignWallet next = SeeSignWallet(payable(factory.createWallet(owner)));
        n = wallet.nonce();
        sig = _sign(wallet.previewUpgrade(address(next), n, e));
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.UpgradeTokenSkipped(address(broken));
        wallet.upgrade(address(next), n, e, sig);
        assertEq(fusd.balanceOf(address(next)), 1_000e6);
        assertEq(address(next).balance, 10 ether);
    }

    function test_upgrade_skipsTokenWhoseTransferReturnsFalse() public {
        FalseTransferToken stuck = new FalseTransferToken();
        stuck.mint(address(wallet), 1e18);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewSetLimit(address(stuck), 1, n, e));
        wallet.setLimit(address(stuck), 1, n, e, sig);

        SeeSignWallet next = SeeSignWallet(payable(factory.createWallet(owner)));
        n = wallet.nonce();
        sig = _sign(wallet.previewUpgrade(address(next), n, e));
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.UpgradeTokenSkipped(address(stuck));
        wallet.upgrade(address(next), n, e, sig);
        assertEq(fusd.balanceOf(address(next)), 1_000e6);
    }

    function test_upgrade_walletOfAnotherOwner_BadUpgradeTarget() public {
        address mallory = makeAddr("mallory");
        _registerKey(mallory, _key(0x33));
        address theirs = factory.createWallet(mallory);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewUpgrade(theirs, n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.BadUpgradeTarget.selector, theirs));
        wallet.upgrade(theirs, n, e, sig);
    }

    function test_upgrade_notAFactoryWallet_BadUpgradeTarget() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewUpgrade(BOB, n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.BadUpgradeTarget.selector, BOB));
        wallet.upgrade(BOB, n, e, sig);
    }

    function test_upgrade_toItself_BadUpgradeTarget() public {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewUpgrade(address(wallet), n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.BadUpgradeTarget.selector, address(wallet)));
        wallet.upgrade(address(wallet), n, e, sig);
    }

    function test_upgrade_paused_WalletPaused() public {
        vm.prank(owner);
        wallet.pause();
        uint64 n = wallet.nonce();
        vm.expectRevert(SeeSignWallet.WalletPaused.selector);
        wallet.upgrade(BOB, n, _exp(), new bytes(4627));
    }

    // ==================================================================== misc

    function test_receive_emitsDeposited() public {
        vm.deal(address(this), 1 ether);
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.Deposited(address(this), 1 ether);
        (bool ok,) = address(wallet).call{value: 1 ether}("");
        assertTrue(ok);
    }

    function test_constructor_rejectsBadArguments() public {
        vm.expectRevert(ClearSign.ZeroAddress.selector);
        new SeeSignWallet(address(0), TIMELOCK);
        vm.expectRevert(SeeSignWallet.BadTimelock.selector);
        new SeeSignWallet(owner, 59);
        vm.expectRevert(SeeSignWallet.BadTimelock.selector);
        new SeeSignWallet(owner, 31 days);
    }

    function test_views() public {
        _queuePayee(BOB, "bob");
        (address[] memory addrs, string[] memory labels) = wallet.payees();
        assertEq(addrs.length, 1);
        assertEq(addrs[0], ALICE);
        assertEq(labels[0], "alice");
        (address[] memory pending, string[] memory pendingLabels, uint64[] memory ready) = wallet.pendingPayees();
        assertEq(pending[0], BOB);
        assertEq(pendingLabels[0], "bob");
        assertEq(ready[0], uint64(block.timestamp) + TIMELOCK);
        address[] memory toks = wallet.tokens();
        assertEq(toks.length, 2);
        assertEq(wallet.owner(), owner);
        assertEq(wallet.factory(), address(factory));
        assertEq(wallet.timelock(), TIMELOCK);
    }

    function test_signedActionsAreSubmittableByAnyone() public {
        // What authorises an action is the signature, not the sender.
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 1e6, n, e));
        vm.prank(makeAddr("anyone"));
        wallet.transfer(address(fusd), ALICE, 1e6, n, e, sig);
        assertEq(fusd.balanceOf(ALICE), 1e6);
    }

    function test_mockSignatureIsBoundToKeyAndMessage() public view {
        // Sanity check of the Layer A stand-in itself.
        assertTrue(keccak256(MockSig.sign(ownerKey, "a")) != keccak256(MockSig.sign(ownerKey, "b")));
        assertTrue(keccak256(MockSig.sign(ownerKey, "a")) != keccak256(MockSig.sign(_key(0x22), "a")));
    }
}
