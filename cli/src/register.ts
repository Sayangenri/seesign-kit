/**
 * `seesign key register`: registers the CLI key's ML-DSA-87 public key on
 * qorechain-diana with a proof of possession (MsgRegisterPQCKeyV2, the chain's
 * bootstrap path, signed with the classical key since there is no PQC key yet).
 */
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, buildRegisterPqcKeyMsg, signProofOfPossession, type UnifiedAccount } from "@qorechain/sdk";
import { DIANA, readKeyStatus, txUrl } from "@seesign/kit";
import { bytesToHex, getAddress } from "viem";
import type { ChainClient, Io } from "./io.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function registerKey(acc: UnifiedAccount, client: ChainClient, io: Io): Promise<number> {
  const evm = getAddress(acc.evm);
  const before = await readKeyStatus(client, evm);
  if (before.registered) {
    const ours = before.pubkey.toLowerCase() === bytesToHex(acc.pqc.publicKey).toLowerCase();
    io.err(ours ? `already registered: ${evm} has this ML-DSA-87 key on chain` : `${evm} already has a DIFFERENT ML-DSA-87 key on chain; this key cannot sign for it`);
    return ours ? 0 : 1;
  }

  const rest = DIANA.endpoints.rest;
  const res = await io.fetch(`${rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`);
  if (!res.ok) throw new Error(`${acc.cosmos} is not on chain yet: get testnet QOR for it from the faucet first (HTTP ${res.status})`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const a = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;

  const proofOfPossession = signProofOfPossession({ chainId: DIANA.chainId, account: acc.cosmos, keypair: acc.pqc });
  const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession });
  const signer = new EthNativeSigner(acc, { signMode: "classical", rest });
  const transport = await StargateClient.connect(DIANA.endpoints.rpc);
  let hash: string;
  try {
    const r = (await signer.signAndBroadcast(transport, {
      chainId: DIANA.chainId,
      accountNumber: BigInt(a.account_number ?? "0"),
      sequence: BigInt(a.sequence ?? "0"),
      fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" },
      messages: [msg],
    })) as unknown as { transactionHash: string; code: number; rawLog?: string };
    if (r.code !== 0) throw new Error(`the registration failed (code ${r.code}): ${r.rawLog ?? ""}`);
    hash = r.transactionHash;
  } finally {
    transport.disconnect();
  }
  io.err(`sent     MsgRegisterPQCKeyV2 with a proof of possession: ${hash}`);
  io.err(`tx       ${txUrl(hash)}`);

  for (let i = 0; i < 20; i++) {
    const ks = await readKeyStatus(client, evm);
    if (ks.ready) {
      io.err("ready    the wallet contracts now see this ML-DSA-87 key (registered, possession proven)");
      io.out(hash);
      return 0;
    }
    await sleep(3_000);
  }
  io.err("the transaction was sent, but pqcKeyStatus does not show the key as ready yet: check again with seesign key show");
  return 1;
}
