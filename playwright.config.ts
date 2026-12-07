import { defineConfig } from "@playwright/test";

// End-to-end tests drive the real web app in the system Chrome (no browser
// download). Proofs are generated in the page by snarkjs; the relayer is mocked
// in e2e/claim.spec.ts with a Groth16 check against the contract's VK.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5174",
    channel: process.env.PW_CHANNEL ?? "chrome",
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npx vite --port 5174 --strictPort",
    url: "http://localhost:5174",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
