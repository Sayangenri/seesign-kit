/**
 * Serves .vercel/output locally the way its config.json routes it, to check the
 * production build before deploying: /api/* to the bundled function (as
 * /api?__path=…), then static files, then index.html.
 *
 *   node --env-file=../.env scripts/serve-output.mjs     (PORT, default 8790)
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", ".vercel", "output");
const { default: handler } = await import(join(out, "functions", "api.func", "index.mjs"));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".map": "application/json" };
const port = Number(process.env.PORT ?? 8790);

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const api = url.pathname.match(/^\/api\/(.*)$/);
  if (api) {
    url.searchParams.set("__path", api[1]);
    req.url = `/api?${url.searchParams}`;
    return handler(req, res);
  }
  const file = normalize(join(out, "static", url.pathname));
  const target = file.startsWith(join(out, "static")) && existsSync(file) && statSync(file).isFile() ? file : join(out, "static", "index.html");
  res.writeHead(200, { "content-type": types[extname(target)] ?? "application/octet-stream" });
  createReadStream(target).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`.vercel/output on http://127.0.0.1:${port}`));
