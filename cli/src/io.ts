/**
 * Everything the commands touch outside themselves: the environment, the
 * terminal, files, the relayer (fetch) and the chain. Tests pass fakes.
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { dianaChain } from "@seesign/kit";
import { createPublicClient, http, type PublicClient } from "viem";
import type { Env } from "./key.ts";

/** The chain reads the CLI makes. */
export type ChainClient = Pick<PublicClient, "readContract" | "getBlockNumber" | "getChainId" | "getBalance">;

export interface Io {
  env: Env;
  /** Results (signatures, JSON): stdout, so they can be piped. */
  out(text: string): void;
  /** Everything for the person: stderr. */
  err(text: string): void;
  /** Asks a yes/no question on the terminal. Throws when there is no terminal. */
  confirm(question: string): Promise<boolean>;
  stdin(): Promise<string>;
  readFile(path: string): string;
  fetch: typeof fetch;
  client(rpc: string): ChainClient;
}

export function nodeIo(): Io {
  return {
    env: process.env,
    out: (t) => process.stdout.write(t.endsWith("\n") ? t : t + "\n"),
    err: (t) => process.stderr.write(t.endsWith("\n") ? t : t + "\n"),
    async confirm(question) {
      if (!process.stdin.isTTY) throw new Error("there is no terminal to confirm on: read the sentence above, then run again with --yes");
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      try {
        return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
      } finally {
        rl.close();
      }
    },
    async stdin() {
      const chunks: Buffer[] = [];
      for await (const c of process.stdin) chunks.push(c as Buffer);
      return Buffer.concat(chunks).toString("utf8");
    },
    readFile: (path) => readFileSync(path, "utf8"),
    fetch: globalThis.fetch,
    client: (rpc) =>
      createPublicClient({ chain: dianaChain, transport: http(rpc, { timeout: 30_000, retryCount: 4, retryDelay: 1_000 }) }) as ChainClient,
  };
}
