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

export interface ProofBundle {
  proof: SnarkjsProof;
  publicSignals: string[];
  locallyVerified: boolean;
  timings: { witnessAndProofMs: number; verifyMs: number };
}

async function json<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}. Run \`npm run halfpass -- sync-web\`.`);
  return (await res.json()) as T;
}

export const loadTree = () => json<PublishedTree>(ZK_ASSETS.tree);

/** Parses a credential file defensively (it comes from the user's disk). */
export function parseCredential(raw: unknown): Credential & { holder?: string; profile?: string } {
  const c = raw as Record<string, unknown>;
  if (!c || typeof c !== "object") throw new Error("credential must be a JSON object");
  const secret = String(c.secret ?? "");
  const birthDate = Number(c.birthDate);
  const category = Number(c.category);
  const leafIndex = Number(c.leafIndex);
  if (!/^\d+$/.test(secret)) throw new Error("credential.secret must be a decimal string");
  if (!Number.isInteger(birthDate)) throw new Error("credential.birthDate must be YYYYMMDD");
  if (category !== 0 && category !== 1) throw new Error("credential.category must be 0 or 1");
  if (!Number.isInteger(leafIndex) || leafIndex < 0) throw new Error("credential.leafIndex must be a non-negative integer");
  return {
    secret,
    birthDate,
    category,
    leafIndex,
    holder: typeof c.holder === "string" ? c.holder : undefined,
    profile: typeof c.profile === "string" ? c.profile : undefined,
  };
}

export async function proveEligibility(cred: Credential, eventId: number, event: EventInfo): Promise<ProofBundle> {
  const [tree, vk] = await Promise.all([loadTree(), json<object>(ZK_ASSETS.vk)]);
  const input = buildCircuitInput(tree, cred, eventId, event);
  const t0 = performance.now();
  let out: { proof: SnarkjsProof; publicSignals: string[] };
  try {
    out = (await snarkjs.groth16.fullProve(input, ZK_ASSETS.wasm, ZK_ASSETS.zkey)) as typeof out;
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/line: 87/.test(msg)) throw new Error("The circuit refused: this credential is not eligible for this event (not a student, under 60 on the event date).");
    if (/line: 81/.test(msg)) throw new Error("The circuit refused: this credential is not in the issuer's current tree (revoked or re-issued?).");
    throw new Error(`Proof generation failed: ${msg}`);
  }
  const t1 = performance.now();
  const locallyVerified = await snarkjs.groth16.verify(vk, out.publicSignals, out.proof);
  const t2 = performance.now();
  return { ...out, locallyVerified, timings: { witnessAndProofMs: t1 - t0, verifyMs: t2 - t1 } };
}
