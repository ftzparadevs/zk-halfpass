// In-browser proving: the holder's secret never leaves this tab. snarkjs runs
// the HalfPass circuit (WASM witness + Groth16 over BLS12-381) locally and the
// result is checked against the same verification key the contract embeds.
import * as snarkjs from "snarkjs";
import { buildCircuitInput, type Credential, type EventInfo, type PublishedTree, type SnarkjsProof } from "../../shared/halfpass";

export const ZK_ASSETS = {
  wasm: "/zk/main.wasm",
  zkey: "/zk/circuit_final.zkey",
  vk: "/zk/verification_key.json",
  tree: "/issuer/tree.json",
};

export type ProveStage = "download" | "prove" | "verify";
export interface ProveProgress {
  stage: ProveStage;
  /** 0..1 for downloads; undefined while the stage has no measurable progress. */
  fraction?: number;
}

export interface ProofBundle {
  proof: SnarkjsProof;
  publicSignals: string[];
  locallyVerified: boolean;
  timings: { downloadMs: number; witnessAndProofMs: number; verifyMs: number };
}

/** Explains a witness failure in holder language, keyed by circuits/main.circom constraint lines. */
export function explainWitnessFailure(message: string): string {
  if (/HalfPass_\d+ line: 87/.test(message)) {
    return "The circuit refused: this credential is not eligible for this event (not a student, and under 60 on the event date).";
  }
  if (/HalfPass_\d+ line: 81/.test(message)) {
    return "The circuit refused: this credential is not in the issuer's current tree (revoked or re-issued?).";
  }
  if (/Num2Bits_\d+ line: 38/.test(message)) return "The circuit refused: a date is out of range.";
  return `Proof generation failed: ${message}`;
}

async function json<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}. Run \`npm run halfpass -- sync-web\`.`);
  return (await res.json()) as T;
}

export const loadTree = () => json<PublishedTree>(ZK_ASSETS.tree);

/** Downloads a binary with progress; cached for the tab's lifetime (the circuit is immutable per release). */
const binaries = new Map<string, Promise<Uint8Array>>();
function fetchBinary(url: string, onProgress: (loaded: number, total: number) => void): Promise<Uint8Array> {
  let p = binaries.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url);
      if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}. Run \`npm run halfpass -- sync-web\`.`);
      const total = Number(res.headers.get("content-length") ?? 0);
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.length;
        onProgress(loaded, total);
      }
      const out = new Uint8Array(loaded);
      let o = 0;
      for (const c of chunks) {
        out.set(c, o);
        o += c.length;
      }
      return out;
    })();
    binaries.set(url, p);
    p.catch(() => binaries.delete(url));
  } else {
    void p.then((b) => onProgress(b.length, b.length));
  }
  return p;
}

/** Parses a credential file defensively (it comes from the user's disk). */
export function parseCredential(raw: unknown): Credential & { holder?: string; profile?: string } {
  const c = raw as Record<string, unknown>;
  if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error("credential must be a JSON object");
  const secret = String(c.secret ?? "");
  const birthDate = Number(c.birthDate);
  const category = Number(c.category);
  const leafIndex = Number(c.leafIndex);
  if (!/^\d{1,78}$/.test(secret)) throw new Error("credential.secret must be a decimal string");
  if (!Number.isInteger(birthDate) || birthDate < 1000_01_01 || birthDate > 9999_12_31) throw new Error("credential.birthDate must be YYYYMMDD");
  if (category !== 0 && category !== 1) throw new Error("credential.category must be 0 or 1");
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex > 255) throw new Error("credential.leafIndex must be an integer in 0..255");
  return {
    secret,
    birthDate,
    category,
    leafIndex,
    holder: typeof c.holder === "string" ? c.holder.slice(0, 40) : undefined,
    profile: typeof c.profile === "string" ? c.profile.slice(0, 80) : undefined,
  };
}

export async function proveEligibility(
  cred: Credential,
  eventId: number,
  event: EventInfo,
  onProgress: (p: ProveProgress) => void = () => {}
): Promise<ProofBundle> {
  const t0 = performance.now();
  const sizes = new Map<string, [number, number]>();
  const report = (url: string) => (loaded: number, total: number) => {
    sizes.set(url, [loaded, total]);
    let l = 0;
    let t = 0;
    for (const [a, b] of sizes.values()) {
      l += a;
      t += b || a;
    }
    onProgress({ stage: "download", fraction: t ? l / t : undefined });
  };
  onProgress({ stage: "download", fraction: 0 });
  const [tree, vk, wasm, zkey] = await Promise.all([
    loadTree(),
    json<object>(ZK_ASSETS.vk),
    fetchBinary(ZK_ASSETS.wasm, report(ZK_ASSETS.wasm)),
    fetchBinary(ZK_ASSETS.zkey, report(ZK_ASSETS.zkey)),
  ]);
  const input = buildCircuitInput(tree, cred, eventId, event);
  const t1 = performance.now();
  onProgress({ stage: "prove" });
  let out: { proof: SnarkjsProof; publicSignals: string[] };
  try {
    out = (await snarkjs.groth16.fullProve(input, wasm, zkey)) as typeof out;
  } catch (e) {
    throw new Error(explainWitnessFailure(String((e as Error)?.message ?? e)));
  }
  const t2 = performance.now();
  onProgress({ stage: "verify" });
  const locallyVerified = await snarkjs.groth16.verify(vk, out.publicSignals, out.proof);
  const t3 = performance.now();
  return { ...out, locallyVerified, timings: { downloadMs: t1 - t0, witnessAndProofMs: t2 - t1, verifyMs: t3 - t2 } };
}
