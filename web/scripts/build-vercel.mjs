/**
 * Builds the Vercel Build Output API (v3) directory, .vercel/output:
 *   static/          the web app (vite build)
 *   functions/api.func   one Node function: the relayer and the Attack Lab, bundled with esbuild
 *   config.json      /api/* to the function, then files, then the app
 * Deploy it with `vercel deploy --prebuilt`.
 */
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(web, ".vercel", "output");
rmSync(out, { recursive: true, force: true });

execSync("pnpm exec vite build", { cwd: web, stdio: "inherit" });
mkdirSync(join(out, "static"), { recursive: true });
cpSync(join(web, "dist"), join(out, "static"), { recursive: true });

const fn = join(out, "functions", "api.func");
mkdirSync(fn, { recursive: true });
await build({
  entryPoints: [join(web, "api-src", "handler.ts")],
  outfile: join(fn, "index.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // Optional native speed-ups of the WebSocket library; it works without them.
  external: ["bufferutil", "utf-8-validate"],
  banner: { js: "import { createRequire as __seesignRequire } from 'node:module'; const require = __seesignRequire(import.meta.url);" },
  legalComments: "none",
  logLevel: "warning",
});
writeFileSync(
  join(fn, ".vc-config.json"),
  JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 60 }, null, 2),
);
writeFileSync(join(fn, "package.json"), JSON.stringify({ type: "module" }));
writeFileSync(
  join(out, "config.json"),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "^/api/(.*)$", dest: "/api?__path=$1" },
        { handle: "filesystem" },
        { src: "^/(.*)$", dest: "/index.html" },
      ],
    },
    null,
    2,
  ),
);
console.log(`Vercel output ready: ${out}`);
