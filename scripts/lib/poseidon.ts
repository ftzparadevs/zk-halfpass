// Node-side Poseidon over the BLS12-381 scalar field, evaluated by circom itself
// (scripts/hasher.circom compiled with -p bls12381), so every hash matches
// circuits/main.circom bit for bit. circomlibjs cannot be used: it hashes in BN254.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export interface Poseidon {
  h1(a: bigint): Promise<bigint>;
  h2(a: bigint, b: bigint): Promise<bigint>;
  h3(a: bigint, b: bigint, c: bigint): Promise<bigint>;
}

function findCircom(): string {
  if (process.env.CAATINGA_CIRCOM) return process.env.CAATINGA_CIRCOM;
  // Reuse the checksum-verified binary that `ctg zk build` installed.
  const dir = path.join(homedir(), ".caatinga/zk-tools/circom");
  if (existsSync(dir)) {
    const version = readdirSync(dir).sort().pop();
    if (version) {
      const bin = readdirSync(path.join(dir, version))[0];
      if (bin) return path.join(dir, version, bin);
    }
  }
  return "circom";
}

let cached: Promise<Poseidon> | undefined;

export function loadPoseidon(): Promise<Poseidon> {
  cached ??= (async () => {
    const out = path.join(PROJECT_ROOT, ".artifacts/hasher");
    const js = path.join(out, "hasher_js");
    if (!existsSync(path.join(js, "hasher.wasm"))) {
      mkdirSync(out, { recursive: true });
      execFileSync(findCircom(), [path.join(PROJECT_ROOT, "scripts/hasher.circom"), "--wasm", "-p", "bls12381", "-o", out], {
        stdio: "ignore",
      });
    }
    // The package is "type": "module" but circom emits CommonJS.
    const cjs = path.join(js, "witness_calculator.cjs");
    copyFileSync(path.join(js, "witness_calculator.js"), cjs);
    const builder = createRequire(import.meta.url)(cjs);
    const calc = await builder(readFileSync(path.join(js, "hasher.wasm")));
    // One wasm instance with shared memory: concurrent calls corrupt each other,
    // so every evaluation is chained onto a single queue.
    let queue: Promise<unknown> = Promise.resolve();
    const run = (s: bigint[], a: bigint[], b: bigint[]) => {
      const job = queue.then(async () => {
        const w: bigint[] = await calc.calculateWitness({ s, a, b }, true);
        return { h1: w[1], h2: w[2], h3: w[3] };
      });
      queue = job.catch(() => undefined);
      return job;
    };
    return {
      h1: async (x) => (await run([x], [0n, 0n], [0n, 0n, 0n])).h1,
      h2: async (x, y) => (await run([0n], [x, y], [0n, 0n, 0n])).h2,
      h3: async (x, y, z) => (await run([0n], [0n, 0n], [x, y, z])).h3,
    };
  })();
  return cached;
}
