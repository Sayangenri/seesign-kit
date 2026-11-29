import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Locally, /api goes to the relayer (and Attack Lab) started with
// `pnpm --filter @seesign/relayer start` on port 8788. On Vercel it is a function.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:8788", changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") } },
  },
  build: { outDir: "dist", sourcemap: true },
});
