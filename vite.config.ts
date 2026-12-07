import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Circuit artifacts and the issuer's public tree are copied into public/ by
// `npm run halfpass -- sync-web`, so dev, preview and static builds serve the
// exact same bytes (wasm and zkey are binary). /api goes to the relayer.
const relayer = process.env.RELAYER_URL ?? "http://127.0.0.1:8787";

function manualChunks(id: string): string | undefined {
  if (!id.includes("node_modules")) return undefined;
  if (id.includes("@stellar/stellar-sdk")) return "stellar-sdk";
  if (id.includes("snarkjs") || id.includes("ffjavascript")) return "snarkjs";
  if (id.includes("react-dom") || id.includes("/react/")) return "react-vendor";
  return undefined;
}

export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": relayer } },
  preview: { proxy: { "/api": relayer } },
  build: { rollupOptions: { output: { manualChunks } } },
});
