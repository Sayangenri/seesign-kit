// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ClearSign} from "../../src/ClearSign.sol";
import {SeeSignFactory} from "../../src/SeeSignFactory.sol";
import {SeeSignWallet} from "../../src/SeeSignWallet.sol";
import {MockERC20, MockKeyStatus, MockSig, MockVerify} from "./Mocks.sol";

/// Shared setup: diana's chain id, etched precompile stand-ins, a factory with a
/// 5-minute timelock, a wallet for `owner`, fUSD and native QOR in it.
abstract contract Base is Test {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    bytes internal constant PREFIX = "qorechain-msg-v1|qorechain-diana|";
    uint64 internal constant TIMELOCK = 300;

    // EIP-55 test-case addresses, as in the QCS-1 vectors.
    address internal constant ALICE = 0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed;
    address internal constant BOB = 0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359;
    address internal constant CAROL = 0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB;

    address internal owner = makeAddr("owner");
    address internal relayer = makeAddr("relayer");
    bytes internal ownerKey;

    SeeSignFactory internal factory;
    SeeSignWallet internal wallet;
    MockERC20 internal fusd;

    function setUp() public virtual {
        vm.chainId(9800);
        vm.roll(1_000_000);
        vm.warp(1_800_000_000);
        vm.etch(PQC_KEY_STATUS, type(MockKeyStatus).runtimeCode);
        vm.etch(PQC_VERIFY, type(MockVerify).runtimeCode);
        ownerKey = _key(0x11);
        _registerKey(owner, ownerKey);

        factory = new SeeSignFactory(TIMELOCK);
        wallet = SeeSignWallet(payable(factory.createWallet(owner)));
        fusd = new MockERC20("Fest USD", "fUSD", 6);
        fusd.mint(address(wallet), 1_000e6);
        vm.deal(address(wallet), 10 ether);
    }

    // ---- keys and signatures ----

    function _key(uint8 fill) internal pure returns (bytes memory k) {
        k = new bytes(2592);
        for (uint256 i = 0; i < k.length; ++i) {
            k[i] = bytes1(fill);
        }
    }

    function _registerKey(address account, bytes memory pubkey) internal {
        MockKeyStatus(PQC_KEY_STATUS).set(account, true, 1, pubkey, true);
    }

    /// The owner's signature over a sentence, exactly as QoreX signs it (prefix +
    /// sentence). Layer A: the stand-in signature. The FFI suite overrides this
    /// with a real ML-DSA-87 signature.
    function _sign(bytes memory sentence) internal virtual returns (bytes memory) {
        return MockSig.sign(ownerKey, bytes.concat(PREFIX, sentence));
    }

    function _signWith(bytes memory pubkey, bytes memory sentence) internal pure returns (bytes memory) {
        return MockSig.sign(pubkey, bytes.concat(PREFIX, sentence));
    }

    function _exp() internal view returns (uint64) {
        return uint64(block.number + 100);
    }

    // ---- end-to-end helpers (signed by the owner, submitted by the relayer) ----

    function _addPayee(address payee, string memory label) internal {
        _addPayeeTo(wallet, payee, label);
    }

    function _addPayeeTo(SeeSignWallet w, address payee, string memory label) internal {
        _queuePayeeTo(w, payee, label);
        vm.warp(block.timestamp + TIMELOCK);
        w.finalizeAdd(payee);
    }

    function _queuePayee(address payee, string memory label) internal {
        _queuePayeeTo(wallet, payee, label);
    }

    function _queuePayeeTo(SeeSignWallet w, address payee, string memory label) internal {
        uint64 n = w.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(w.previewAddPayee(payee, label, n, e));
        vm.prank(relayer);
        w.addPayee(payee, label, n, e, sig);
    }

    function _setLimit(address token, uint256 limit) internal {
        _setLimitTo(wallet, token, limit);
    }

    function _setLimitTo(SeeSignWallet w, address token, uint256 limit) internal {
        uint64 n = w.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(w.previewSetLimit(token, limit, n, e));
        vm.prank(relayer);
        w.setLimit(token, limit, n, e, sig);
    }

    function _transfer(address token, address payee, uint256 amount) internal {
        uint64 n = wallet.nonce();
        uint64 e = _exp();
        bytes memory sig = _sign(wallet.previewTransfer(token, payee, amount, n, e));
        vm.prank(relayer);
        wallet.transfer(token, payee, amount, n, e, sig);
    }
}
