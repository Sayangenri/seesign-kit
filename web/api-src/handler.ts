/**
 * The SeeSign backend as one Vercel Node function at /api: the relayer and the
 * Attack Lab. Keys come only from the project's environment variables (testnet
 * only). Built into .vercel/output by scripts/build-vercel.mjs.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { appFromEnv } from "@seesign/relayer/env";
import lab from "../../deployments/lab.json" with { type: "json" };

let listener: ReturnType<typeof getRequestListener> | undefined;
let startError: string | undefined;

function start() {
  if (listener || startError) return;
  try {
    const { app } = appFromEnv(process.env, { basePath: "/api", lab });
    listener = getRequestListener(app.fetch);
  } catch (err) {
    // Missing or malformed keys: answer every request with a clear error instead of crashing.
    startError = err instanceof Error ? err.message : String(err);
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  // The route sends /api/<path> here as /api?__path=<path>; give Hono the original path back.
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.searchParams.get("__path");
  if (path !== null) {
    url.searchParams.delete("__path");
    req.url = `/api/${path}${url.search}`;
  }
  start();
  if (!listener) {
    res.writeHead(503, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "NOT_CONFIGURED", message: `the backend is not configured: ${startError}` }));
    return;
  }
  return listener(req, res);
}
