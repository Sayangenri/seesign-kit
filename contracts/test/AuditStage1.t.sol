// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ClearSign} from "../src/ClearSign.sol";
import {SeeSignWallet} from "../src/SeeSignWallet.sol";
import {Base} from "./utils/Base.sol";
import {FalseTransferToken, RejectsNative} from "./utils/Mocks.sol";

/// Regression tests for the QCAI Stage 1 findings (docs/AUDIT.md). One group per
/// finding, named test_auditN_*.
contract AuditStage1Test is Base {
    function setUp() public override {
        super.setUp();
        _addPayee(ALICE, "alice");
        _setLimit(address(fusd), 100e6);
    }

    // ---- Finding 1 (High): "missing access control", newLimit must not exceed the limit ----

    function test_audit1_raisingALimitNeedsTheOwnersPqSignature() public {
        address stranger = makeAddr("stranger");
        uint64 n = wallet.nonce();
        uint64 e = _exp();

        // A stranger with a signature from some other ML-DSA-87 key: refused.
        bytes memory forged = _signWith(_key(0x99), wallet.previewSetLimit(address(fusd), 1_000_000e6, n, e));
        vm.prank(stranger);
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.setLimit(address(fusd), 1_000_000e6, n, e, forged);

        // The owner's classical key cannot raise it either.
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.LimitRaiseNeedsPq.selector, 100e6, 1_000_000e6));
        wallet.setLimitClassical(address(fusd), 1_000_000e6);
        assertEq(wallet.dailyLimit(address(fusd)), 100e6);

        // With the owner's ML-DSA-87 signature, anyone may submit it (the relayer does).
        bytes memory sig = _sign(wallet.previewSetLimit(address(fusd), 1_000_000e6, n, e));
        vm.prank(stranger);
        wallet.setLimit(address(fusd), 1_000_000e6, n, e, sig);
        assertEq(wallet.dailyLimit(address(fusd)), 1_000_000e6);
    }

    function testFuzz_audit1_noRaiseWithoutTheOwnersSignature(address caller, uint256 newLimit, bytes32 seed) public {
        newLimit = bound(newLimit, 100e6 + 1, type(uint256).max);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory junk = bytes.concat(seed, new bytes(4627 - 32));
        vm.prank(caller);
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.setLimit(address(fusd), newLimit, n, e, junk);
    }

    function testFuzz_audit1_classicalKeyCanOnlyLower(uint256 newLimit) public {
        vm.prank(owner);
        if (newLimit > 100e6) {
            vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.LimitRaiseNeedsPq.selector, 100e6, newLimit));
            wallet.setLimitClassical(address(fusd), newLimit);
            assertEq(wallet.dailyLimit(address(fusd)), 100e6);
        } else {
            wallet.setLimitClassical(address(fusd), newLimit);
            assertEq(wallet.dailyLimit(address(fusd)), newLimit);
        }
    }

    // ---- Finding 2 (Medium): "potential overflow in daily spending" ----

    function test_audit2_spentReachesTheLargestLimitWithoutOverflow() public {
        _setLimit(address(fusd), type(uint256).max);
        fusd.mint(address(wallet), type(uint256).max - fusd.totalSupply());
        uint256 balance = fusd.balanceOf(address(wallet));
        assertEq(balance, type(uint256).max);
        _transfer(address(fusd), ALICE, balance - 1);
        _transfer(address(fusd), ALICE, 1);
        assertEq(wallet.spentToday(address(fusd)), type(uint256).max);
        assertEq(wallet.remainingToday(address(fusd)), 0);
    }

    function testFuzz_audit2_spendingIsCheckedAgainstTheLimitFirst(uint256 limit, uint256 a, uint256 b) public {
        fusd.mint(address(wallet), 1e30);
        limit = bound(limit, 1, 1e24);
        _setLimit(address(fusd), limit);
        a = bound(a, 1, limit);
        _transfer(address(fusd), ALICE, a);
        assertLe(wallet.spentToday(address(fusd)), limit);

        uint256 left = limit - a;
        // Within the balance, so the limit is what refuses it.
        b = bound(b, left + 1, fusd.balanceOf(address(wallet)));
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, b, n, e));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.OverDailyLimit.selector, address(fusd), b, left));
        wallet.transfer(address(fusd), ALICE, b, n, e, sig);
        assertLe(wallet.spentToday(address(fusd)), limit);
    }

    // ---- Finding 3 (Medium): "unchecked return values from external calls" ----

    function test_audit3_erc20TransferResultIsChecked() public {
        FalseTransferToken t = new FalseTransferToken();
        t.mint(address(wallet), 1e18);
        _setLimit(address(t), 1e18);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(t), ALICE, 1, n, e));
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(t)));
        wallet.transfer(address(t), ALICE, 1, n, e, sig);
        assertEq(wallet.nonce(), n); // nothing was used up
    }

    function test_audit3_nativeSendResultIsChecked() public {
        address rejector = address(new RejectsNative());
        _addPayee(rejector, "rejector");
        _setLimit(address(0), 1 ether);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(0), rejector, 1 ether, n, e));
        vm.expectRevert(SeeSignWallet.TransferFailed.selector);
        wallet.transfer(address(0), rejector, 1 ether, n, e, sig);
        assertEq(address(wallet).balance, 10 ether);
    }

    function test_audit3_upgradeReportsATokenItCouldNotMove() public {
        FalseTransferToken t = new FalseTransferToken();
        t.mint(address(wallet), 1e18);
        _setLimit(address(t), 1);
        SeeSignWallet next = SeeSignWallet(payable(factory.createWallet(owner)));
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewUpgrade(address(next), n, e));
        vm.expectEmit(address(wallet));
        emit SeeSignWallet.UpgradeTokenSkipped(address(t));
        wallet.upgrade(address(next), n, e, sig);
        // The token stays in the old wallet, still under the owner's control.
        assertEq(t.balanceOf(address(wallet)), 1e18);
        assertEq(fusd.balanceOf(address(next)), 1_000e6);
    }

    // ---- Finding 4 (Low): "unbounded loop in _removeFrom" ----

    function test_audit4_bookIsCappedAndRemovalGasIsBounded() public {
        // ALICE is entry 1; add 15 more for a full book of 16.
        address last;
        for (uint256 i = 0; i < 15; ++i) {
            last = _payeeAddress(i);
            _addPayee(last, string.concat("p", vm.toString(i)));
        }
        (address[] memory book,) = wallet.payees();
        assertEq(book.length, wallet.MAX_PAYEES());

        // The 17th entry is refused.
        address extra = _payeeAddress(99);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewAddPayee(extra, "extra", n, e));
        vm.expectRevert(SeeSignWallet.BookFull.selector);
        wallet.addPayee(extra, "extra", n, e, sig);

        // Removing the entry found last in the scan stays cheap.
        vm.prank(owner);
        uint256 before = gasleft();
        wallet.removePayee(last);
        assertLt(before - gasleft(), 120_000);
    }

    function _payeeAddress(uint256 i) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encode("seesign-payee", i)))));
    }

    // ---- Finding 5 (Info): "front-running finalizeAdd" ----

    function test_audit5_finalizeAddByAnyoneIsHarmless() public {
        _queuePayee(BOB, "bob");
        uint64 ready = wallet.readyAt(BOB);
        address stranger = makeAddr("stranger");

        // Before the timelock: refused, whoever calls.
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.Timelocked.selector, BOB, ready));
        wallet.finalizeAdd(BOB);

        // After it: a stranger's call produces exactly what the owner signed for.
        vm.warp(ready);
        vm.prank(stranger);
        wallet.finalizeAdd(BOB);
        assertEq(wallet.labelOf(BOB), "bob");
        assertEq(wallet.readyAt(BOB), 0);

        // And it cannot be repeated.
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.NotPending.selector, BOB));
        wallet.finalizeAdd(BOB);
    }

    function test_audit5_aCancelledAddCannotBeFinalized() public {
        _queuePayee(BOB, "bob");
        vm.prank(owner);
        wallet.cancelAdd(BOB);
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(abi.encodeWithSelector(SeeSignWallet.NotPending.selector, BOB));
        wallet.finalizeAdd(BOB);
    }
}
