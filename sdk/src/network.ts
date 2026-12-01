/**
 * qorechain-diana: endpoints, precompiles, the SeeSign deployment and the fest
 * tokens. Testnet only. `test/network.test.ts` checks the contract addresses
 * against deployments/diana.json.
 */
import { defineChain, type Chain } from "viem";

export const DIANA = {
  chainId: "qorechain-diana",
  evmChainId: 9800,
  endpoints: {
    evmRpc: "https://evm-testnet.qore.host",
    rest: "https://api-testnet.qore.host",
    rpc: "https://rpc-testnet.qore.host",
  },
  explorer: "https://explore.qore.network",
  precompiles: {
    pqcVerify: "0x0000000000000000000000000000000000000a01",
    pqcKeyStatus: "0x0000000000000000000000000000000000000a02",
  },
  contracts: {
    factory: "0x61931F3E9Cac31687Cc53DfC52A833C681d60DbC",
    escrow: "0xD546C87995705DE1fb9426e11f6A9394C0650550",
  },
  /** The demo deployment's ADD_PAYEE timelock (24 hours is recommended for real use). */
  timelockSeconds: 300,
  tokens: {
    QOR: { address: "0x0000000000000000000000000000000000000000", symbol: "QOR", decimals: 18 },
    fUSD: { address: "0x97143B771D34ddb9130b807b135Ae675A5a963CA", symbol: "fUSD", decimals: 6 },
    fETH: { address: "0x02292293c13880a26242690eb70a0e42B8E91c28", symbol: "fETH", decimals: 18 },
    fBTC: { address: "0x4604e7E45b2ecdbfbDc157103f5B2b62cb16451A", symbol: "fBTC", decimals: 8 },
  },
} as const;

/** viem chain definition for qorechain-diana. */
export const dianaChain: Chain = defineChain({
  id: DIANA.evmChainId,
  name: "QoreChain Testnet (qorechain-diana)",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [DIANA.endpoints.evmRpc] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: DIANA.explorer } },
  testnet: true,
});

export const txUrl = (hash: string) => `${DIANA.explorer}/tx/${hash}`;
export const addressUrl = (address: string) => `${DIANA.explorer}/address/${address}`;
