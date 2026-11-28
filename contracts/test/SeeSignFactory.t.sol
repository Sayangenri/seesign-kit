// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ClearSign} from "../src/ClearSign.sol";
import {SeeSignFactory} from "../src/SeeSignFactory.sol";
import {SeeSignWallet} from "../src/SeeSignWallet.sol";
import {Base} from "./utils/Base.sol";
import {MockKeyStatus} from "./utils/Mocks.sol";

contract SeeSignFactoryTest is Base {
    function test_createWallet_recordsAndEmits() public {
        address second = factory.createWallet(owner);
        assertTrue(factory.isWallet(second));
        address[] memory ws = factory.walletsOf(owner);
        assertEq(ws.length, 2);
        assertEq(ws[1], second);
        assertEq(SeeSignWallet(payable(second)).owner(), owner);
        assertEq(SeeSignWallet(payable(second)).timelock(), TIMELOCK);
    }

    function test_createWallet_ownerWithoutKey_KeyNotReady() public {
        address nobody = makeAddr("nobody");
        vm.expectRevert(abi.encodeWithSelector(SeeSignFactory.KeyNotReady.selector, nobody));
        factory.createWallet(nobody);
    }

    function test_createWallet_unprovenKey_KeyNotReady() public {
        address someone = makeAddr("someone");
        MockKeyStatus(PQC_KEY_STATUS).set(someone, true, 1, _key(0x44), false);
        vm.expectRevert(abi.encodeWithSelector(SeeSignFactory.KeyNotReady.selector, someone));
        factory.createWallet(someone);
    }

    function test_createWallet_inactivePrecompile_PrecompileUnavailable() public {
        vm.etch(PQC_KEY_STATUS, hex"00");
        vm.expectRevert(ClearSign.PrecompileUnavailable.selector);
        factory.createWallet(owner);
    }

    function test_relay_forwardsASignedTransfer() public {
        _addPayee(ALICE, "alice");
        _setLimit(address(fusd), 100e6);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        bytes memory call = abi.encodeCall(SeeSignWallet.transfer, (address(fusd), ALICE, 5e6, n, e, sig));
        vm.expectEmit(address(factory));
        emit SeeSignFactory.Relayed(address(wallet), SeeSignWallet.transfer.selector, relayer);
        vm.prank(relayer);
        factory.relay(address(wallet), call);
        assertEq(fusd.balanceOf(ALICE), 5e6);
    }

    function test_relay_bubblesTheWalletsError() public {
        _addPayee(ALICE, "alice");
        _setLimit(address(fusd), 100e6);
        uint64 n = wallet.nonce();
        bytes memory call =
            abi.encodeCall(SeeSignWallet.transfer, (address(fusd), ALICE, 5e6, n, _exp(), new bytes(4627)));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        factory.relay(address(wallet), call);
    }

    function test_relay_unknownWallet_UnknownWallet() public {
        vm.expectRevert(abi.encodeWithSelector(SeeSignFactory.UnknownWallet.selector, BOB));
        factory.relay(BOB, abi.encodeCall(SeeSignWallet.finalizeAdd, (ALICE)));
    }

    function test_relay_ownerOnlyFunction_NotRelayable() public {
        bytes memory call = abi.encodeCall(SeeSignWallet.removePayee, (ALICE));
        vm.expectRevert(abi.encodeWithSelector(SeeSignFactory.NotRelayable.selector, SeeSignWallet.removePayee.selector));
        factory.relay(address(wallet), call);
    }

    function test_relay_shortCalldata_NotRelayable() public {
        vm.expectRevert(abi.encodeWithSelector(SeeSignFactory.NotRelayable.selector, bytes4(0)));
        factory.relay(address(wallet), hex"1234");
    }

    function test_isRelayable() public view {
        assertTrue(factory.isRelayable(SeeSignWallet.transfer.selector));
        assertTrue(factory.isRelayable(SeeSignWallet.addPayee.selector));
        assertTrue(factory.isRelayable(SeeSignWallet.finalizeAdd.selector));
        assertTrue(factory.isRelayable(SeeSignWallet.setLimit.selector));
        assertTrue(factory.isRelayable(SeeSignWallet.upgrade.selector));
        assertTrue(factory.isRelayable(SeeSignWallet.removePayeeSigned.selector));
        assertTrue(factory.isRelayable(SeeSignWallet.cancelAddSigned.selector));
        assertFalse(factory.isRelayable(SeeSignWallet.removePayee.selector));
        assertFalse(factory.isRelayable(SeeSignWallet.cancelAdd.selector));
        assertFalse(factory.isRelayable(SeeSignWallet.setLimitClassical.selector));
        assertFalse(factory.isRelayable(SeeSignWallet.pause.selector));
        assertFalse(factory.isRelayable(SeeSignWallet.unpause.selector));
    }
}
