// Relayer API (see relayer/app.ts). The relayer pays fees and submits; it
// cannot alter a proof, and the contract re-checks everything.
import type { EventInfo, SnarkjsProof } from "../../shared/halfpass";

export interface ChainState {
  network: string;
  contractId: string;
  wasmHash?: string;
  relayer: string;
  version: number;
  root: string | null;
  events: (EventInfo & { id: number; onchainCutoff: number | null; claims: number })[];
}

export interface ClaimRecord {
  eventId: number;
  nullifier: string;
  root: string | null;
  ledger: number;
  at: string;
  txHash: string;
}

export type ClaimResult =
  | { status: "accepted"; nullifier: string; txHash: string; ledger?: number }
  | { status: "rejected"; code: number | null; error: string; nullifier?: string; detail?: string }
  | { status: "error"; error: string };

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error(`relayer ${path}: HTTP ${res.status}. Is \`npm run relayer\` running?`);
  return (await res.json()) as T;
}

export const fetchState = () => get<ChainState>("/api/state");
export const fetchClaims = () => get<{ claims: ClaimRecord[] }>("/api/claims").then((r) => r.claims);

export async function submitClaim(proof: SnarkjsProof, publicSignals: string[]): Promise<ClaimResult> {
  const res = await fetch("/api/claim", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ proof, publicSignals }),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return body as ClaimResult;
  if (body.status === "rejected") return body as ClaimResult;
  return { status: "error", error: String(body.error ?? `HTTP ${res.status}`) };
}

export const explorer = (network: string) => ({
  tx: (hash: string) => `https://stellar.expert/explorer/${network === "mainnet" ? "public" : network}/tx/${hash}`,
  contract: (id: string) => `https://stellar.expert/explorer/${network === "mainnet" ? "public" : network}/contract/${id}`,
});
