// S1 helper: serves s1/index.html on 127.0.0.1:8787 and saves what the page
// reports to results/s1-signarbitrary.json. Local only; no dependencies.
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8787;
const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
const OUT = join(root, "results", "s1-signarbitrary.json");

const server = createServer((req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(readFileSync(join(root, "s1", "index.html")));
    return;
  }
  if (req.method === "POST" && req.url === "/save") {
    if (!ALLOWED_ORIGINS.has(req.headers.origin ?? "")) {
      res.writeHead(403).end("origin not allowed");
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 200_000) req.destroy();
    });
    req.on("end", () => {
      try {
        const record = JSON.parse(body);
        mkdirSync(dirname(OUT), { recursive: true });
        writeFileSync(OUT, JSON.stringify(record, null, 2) + "\n");
        console.log(`saved ${OUT} (outcome: ${record.outcome})`);
        res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
      } catch {
        res.writeHead(400).end("bad json");
      }
    });
    return;
  }
  res.writeHead(404).end("not found");
});

server.listen(PORT, "127.0.0.1", () => console.log(`S1 page: http://127.0.0.1:${PORT}  (or http://localhost:${PORT})`));
