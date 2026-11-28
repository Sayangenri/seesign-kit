// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ClearSign} from "../src/ClearSign.sol";
import {MyEscrow} from "../examples/MyEscrow.sol";
import {Base} from "./utils/Base.sol";

contract Refuses {
    receive() external payable {
        revert("no");
    }
}

contract MyEscrowTest is Base {
    MyEscrow internal escrow;

    function setUp() public override {
        super.setUp();
        vm.deal(address(this), 2 ether);
        escrow = new MyEscrow{value: 2 ether}(owner, payable(CAROL));
    }

    function test_releaseSentenceIsATransferToTheSeller() public view {
        bytes memory expected = bytes.concat(
            "SeeSign v1 | qorechain-diana\nwallet\n",
            ClearSign.checksum(address(escrow)),
            "\nTRANSFER 2.00 QOR\ntoken QOR (native)\nto @seller\n0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB\nnonce 0 | expires block 1000100"
        );
        assertEq(escrow.releaseSentence(1_000_100), expected);
    }

    function test_release_withTheBuyersSignature() public {
        uint64 e = _exp();
        bytes memory sig = _sign(escrow.releaseSentence(e));
        vm.prank(relayer); // anyone may submit it
        escrow.release(e, sig);
        assertTrue(escrow.released());
        assertEq(CAROL.balance, 2 ether);
    }

    function test_release_anotherKey_BadPqcSignature() public {
        uint64 e = _exp();
        bytes memory sig = _signWith(_key(0x77), escrow.releaseSentence(e));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        escrow.release(e, sig);
    }

    function test_release_twice_AlreadyReleased() public {
        uint64 e = _exp();
        bytes memory sig = _sign(escrow.releaseSentence(e));
        escrow.release(e, sig);
        vm.expectRevert(MyEscrow.AlreadyReleased.selector);
        escrow.release(e, sig);
    }

    function test_release_expired_Expired() public {
        uint64 e = _exp();
        bytes memory sig = _sign(escrow.releaseSentence(e));
        vm.roll(uint256(e) + 1);
        vm.expectRevert(abi.encodeWithSelector(ClearSign.Expired.selector, e, uint256(e) + 1));
        escrow.release(e, sig);
    }

    function test_release_sellerRefusesQor_PayoutFailed() public {
        MyEscrow stubborn = new MyEscrow{value: 0}(owner, payable(address(new Refuses())));
        vm.deal(address(stubborn), 1 ether);
        uint64 e = _exp();
        bytes memory sig = _sign(stubborn.releaseSentence(e));
        vm.expectRevert(MyEscrow.PayoutFailed.selector);
        stubborn.release(e, sig);
    }

    function test_release_balanceChangedAfterSigning_BadPqcSignature() public {
        uint64 e = _exp();
        bytes memory sig = _sign(escrow.releaseSentence(e)); // signed for 2.00 QOR
        vm.deal(address(escrow), 3 ether); // now the sentence would say 3.00 QOR
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        escrow.release(e, sig);
    }
}
