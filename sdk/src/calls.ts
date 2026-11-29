/**
 * Calldata for every SeeSign wallet and factory function.
 *
 * Signed actions can be sent to the wallet directly or wrapped in
 * `encodeRelay` and sent to the factory, the single relay entry point. Classical
 * (safety) calls must be sent by the owner's own EVM address.
 */
import { encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { seeSignFactoryAbi, seeSignWalletAbi } from "./abi.ts";
import type { Intent } from "./qcs1.ts";

const a = (x: string) => getAddress(x);

/** The wallet's signed entry point for an intent, with its nonce, expiry and ML-DSA-87 signature. */
export function encodeSignedCall(intent: Intent, nonce: bigint, expiry: bigint, signature: Hex): Hex {
  switch (intent.action) {
    case "TRANSFER":
      return encodeFunctionData({
        abi: seeSignWalletAbi,
        functionName: "transfer",
        args: [a(intent.token.address), a(intent.payee.address), intent.amount, nonce, expiry, signature],
      });
    case "ADD_PAYEE":
      return encodeFunctionData({
        abi: seeSignWalletAbi,
        functionName: "addPayee",
        args: [a(intent.payee.address), intent.payee.label, nonce, expiry, signature],
      });
    case "REMOVE_PAYEE":
      return encodeFunctionData({
        abi: seeSignWalletAbi,
        functionName: "removePayeeSigned",
        args: [a(intent.payee.address), nonce, expiry, signature],
      });
    case "CANCEL_ADD":
      return encodeFunctionData({
        abi: seeSignWalletAbi,
        functionName: "cancelAddSigned",
        args: [a(intent.payee.address), nonce, expiry, signature],
      });
    case "SET_LIMIT":
      return encodeFunctionData({
        abi: seeSignWalletAbi,
        functionName: "setLimit",
        args: [a(intent.token.address), intent.limit, nonce, expiry, signature],
      });
    case "UPGRADE":
      return encodeFunctionData({
        abi: seeSignWalletAbi,
        functionName: "upgrade",
        args: [a(intent.newWallet), nonce, expiry, signature],
      });
  }
}

/** Wraps a wallet call for the factory's relay entry point. */
export const encodeRelay = (wallet: string, data: Hex): Hex =>
  encodeFunctionData({ abi: seeSignFactoryAbi, functionName: "relay", args: [a(wallet), data] });

/** Creates a wallet for `owner` (anyone may send it; the owner needs a proven ML-DSA-87 key). */
export const encodeCreateWallet = (owner: string): Hex =>
  encodeFunctionData({ abi: seeSignFactoryAbi, functionName: "createWallet", args: [a(owner)] });

/** Ends a payee's timelock once it has passed (anyone may send it, directly or relayed). */
export const encodeFinalizeAdd = (payee: string): Hex =>
  encodeFunctionData({ abi: seeSignWalletAbi, functionName: "finalizeAdd", args: [a(payee)] });

// ---- classical safety calls: sent by the owner's EVM address, never move funds ----

export const encodeRemovePayee = (payee: string): Hex =>
  encodeFunctionData({ abi: seeSignWalletAbi, functionName: "removePayee", args: [a(payee)] });

export const encodeCancelAdd = (payee: string): Hex =>
  encodeFunctionData({ abi: seeSignWalletAbi, functionName: "cancelAdd", args: [a(payee)] });

/** Lowers a limit (raising needs the signed SET_LIMIT). */
export const encodeSetLimitClassical = (token: string, newLimit: bigint): Hex =>
  encodeFunctionData({ abi: seeSignWalletAbi, functionName: "setLimitClassical", args: [a(token), newLimit] });

export const encodePause = (): Hex => encodeFunctionData({ abi: seeSignWalletAbi, functionName: "pause" });
export const encodeUnpause = (): Hex => encodeFunctionData({ abi: seeSignWalletAbi, functionName: "unpause" });

/** The wallet view that returns the contract's own sentence for each action. */
export const PREVIEW_FUNCTION = {
  TRANSFER: "previewTransfer",
  ADD_PAYEE: "previewAddPayee",
  REMOVE_PAYEE: "previewRemovePayee",
  CANCEL_ADD: "previewCancelAdd",
  SET_LIMIT: "previewSetLimit",
  UPGRADE: "previewUpgrade",
} as const;

export type { Address };
