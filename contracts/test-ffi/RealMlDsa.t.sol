// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {stdJson} from "forge-std/StdJson.sol";
import {ClearSign} from "../src/ClearSign.sol";
import {SeeSignWallet} from "../src/SeeSignWallet.sol";
import {MyEscrow} from "../examples/MyEscrow.sol";
import {Base} from "../test/utils/Base.sol";
import {MockKeyStatus} from "../test/utils/Mocks.sol";
import {FfiVerify, RealMlDsa} from "./utils/FfiVerify.sol";

contract RequireSignedHarness {
    function requireSigned(address signer, bytes memory sentence, bytes memory signature) external view {
        ClearSign.requireSigned(signer, sentence, signature);
    }
}

/// Layer B: the same wallet flows as Layer A, but every signature is a real
/// ML-DSA-87 signature (FIPS 204) and every check goes to a real verifier.
/// Run with: FOUNDRY_PROFILE=ffi forge test
contract RealMlDsaTest is Base {
    using stdJson for string;

    bytes32 internal constant OWNER_SEED = keccak256("seesign-ffi-owner");
    bytes32 internal constant OTHER_SEED = keccak256("seesign-ffi-attacker");

    function setUp() public override {
        super.setUp();
        vm.etch(PQC_VERIFY, type(FfiVerify).runtimeCode);
        ownerKey = RealMlDsa.pubkey(OWNER_SEED);
        assertEq(ownerKey.length, 2592);
        _registerKey(owner, ownerKey);
    }

    /// Real ML-DSA-87 over prefix + sentence, as QoreX signArbitrary signs it.
    function _sign(bytes memory sentence) internal override returns (bytes memory sig) {
        sig = RealMlDsa.sign(OWNER_SEED, bytes.concat(PREFIX, sentence));
        assertEq(sig.length, 4627);
    }

    function test_real_fullFlow_addPayeeSetLimitTransfer() public {
        _addPayee(ALICE, "alice");
        _setLimit(address(fusd), 100e6);
        _transfer(address(fusd), ALICE, 5e6);
        assertEq(fusd.balanceOf(ALICE), 5e6);
        assertEq(wallet.nonce(), 3);
    }

    function test_real_drill1_hackedScreen_BadPqcSignature() public {
        _addPayee(ALICE, "alice");
        _addPayee(BOB, "bob");
        _setLimit(address(fusd), 1_000e6);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.transfer(address(fusd), BOB, 500e6, n, e, sig);
        // The honest call with the same signature still works.
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, sig);
        assertEq(fusd.balanceOf(ALICE), 5e6);
    }

    function test_real_anotherKeysSignature_BadPqcSignature() public {
        _addPayee(ALICE, "alice");
        _setLimit(address(fusd), 100e6);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sentence = wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e);
        bytes memory forged = RealMlDsa.sign(OTHER_SEED, bytes.concat(PREFIX, sentence));
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, forged);
    }

    function test_real_signatureWithoutThePrefix_BadPqcSignature() public {
        _addPayee(ALICE, "alice");
        _setLimit(address(fusd), 100e6);
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sentence = wallet.previewTransfer(address(fusd), ALICE, 5e6, n, e);
        bytes memory bare = RealMlDsa.sign(OWNER_SEED, sentence); // no "qorechain-msg-v1|qorechain-diana|"
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        wallet.transfer(address(fusd), ALICE, 5e6, n, e, bare);
    }

    function test_real_signedSafetyActionsAndUpgrade() public {
        _addPayee(ALICE, "alice");
        _queuePayee(BOB, "bob");

        uint64 n = wallet.nonce();
        uint64 e = _exp();
        wallet.cancelAddSigned(BOB, n, e, _sign(wallet.previewCancelAdd(BOB, n, e)));
        n = wallet.nonce();
        wallet.removePayeeSigned(ALICE, n, e, _sign(wallet.previewRemovePayee(ALICE, n, e)));
        assertEq(wallet.readyAt(BOB), 0);
        assertEq(wallet.labelOf(ALICE), "");

        _setLimit(address(fusd), 1); // an upgrade moves the tokens that carry a limit
        SeeSignWallet next = SeeSignWallet(payable(factory.createWallet(owner)));
        n = wallet.nonce();
        wallet.upgrade(address(next), n, e, _sign(wallet.previewUpgrade(address(next), n, e)));
        assertEq(address(next).balance, 10 ether);
        assertEq(fusd.balanceOf(address(next)), 1_000e6);
    }

    function test_real_escrowRelease() public {
        vm.deal(address(this), 1 ether);
        MyEscrow escrow = new MyEscrow{value: 1 ether}(owner, payable(CAROL));
        uint64 e = _exp();
        escrow.release(e, _sign(escrow.releaseSentence(e)));
        assertEq(CAROL.balance, 1 ether);
    }

    /// The real QoreX 0.4.5 signature from the Phase 0 spike, with the owner's
    /// real on-chain key: our message construction matches what QoreX signs.
    function test_qorexSignature_passesTheSameCheck() public {
        string memory f = vm.readFile(string.concat(vm.projectRoot(), "/test-ffi/fixtures/qorex-s1.json"));
        address signer = f.readAddress(".signer");
        bytes memory pubkey = f.readBytes(".pubkey");
        bytes memory sig = f.readBytes(".signature");
        bytes memory text = bytes(f.readString(".text"));
        MockKeyStatus(PQC_KEY_STATUS).set(signer, true, 1, pubkey, true);
        RequireSignedHarness h = new RequireSignedHarness();

        h.requireSigned(signer, text, sig);

        bytes memory changed = bytes.concat(text);
        changed[0] = "Z";
        vm.expectRevert(ClearSign.BadPqcSignature.selector);
        h.requireSigned(signer, changed, sig);
    }
}
