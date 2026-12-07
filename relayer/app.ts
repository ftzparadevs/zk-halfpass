// HalfPass relayer, HTTP layer. Pure request handling, with the chain behind
// the `Chain` interface so it is unit-testable (test/relayer.test.ts).
//
// Why a relayer: the holder submits a proof without owning a Stellar account,
// so their wallet is never linked to the claim (see docs/THREAT_MODEL.md §6).
// The relayer cannot forge or alter anything: the proof binds every public
// signal and the contract re-checks all state. It only pays the fee.
import type { IncomingMessage, ServerResponse } from "node:http";
import { decodeContractError, SIGNAL, validateClaimPayload, type SnarkjsProof } from "../shared/halfpass.ts";

export type SimulationResult = { ok: true } | { ok: false; error: string };

export interface Chain {
  /** Free dry run against the live contract; returns the contract's verdict. */
  simulateClaim(proof: SnarkjsProof, publicSignals: string[]): Promise<SimulationResult>;
  /** Signs with the relayer key and submits; resolves once the tx is final. */
  submitClaim(proof: SnarkjsProof, publicSignals: string[]): Promise<{ txHash: string; ledger?: number }>;
  state(): Promise<unknown>;
  claims(): Promise<unknown>;
}

export interface RelayerOptions {
  chain: Chain;
  maxBodyBytes?: number;
  rateLimit?: { max: number; windowMs: number };
  retries?: number;
  retryDelayMs?: number;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
}

class HttpError extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown>) {
    super(String(body.error ?? status));
  }
}

/** Transient failures worth retrying (RPC hiccups, sequence races, fee surges). */
export function isTransient(message: string): boolean {
  return /TRY_AGAIN_LATER|txBadSeq|timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|503|502|429|socket hang up/i.test(message);
}

export function createRelayer(opts: RelayerOptions) {
  const maxBody = opts.maxBodyBytes ?? 32 * 1024;
  const limit = opts.rateLimit ?? { max: 5, windowMs: 60_000 };
  const retries = opts.retries ?? 3;
  const retryDelay = opts.retryDelayMs ?? 1500;
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((l) => console.log(JSON.stringify(l)));
  const hits = new Map<string, number[]>();
  const inFlight = new Set<string>(); // nullifiers being submitted right now

  function rateLimited(ip: string): boolean {
    const t = now();
    const recent = (hits.get(ip) ?? []).filter((x) => t - x < limit.windowMs);
    recent.push(t);
    hits.set(ip, recent);
    return recent.length > limit.max;
  }

  async function readBody(req: IncomingMessage): Promise<unknown> {
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > maxBody) throw new HttpError(413, { error: "payload too large" });
      chunks.push(chunk as Buffer);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new HttpError(400, { error: "body is not JSON" });
    }
  }

  async function withRetries<T>(what: string, fn: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (attempt > retries || !isTransient(msg)) throw e;
        log({ level: "warn", what, attempt, error: msg.slice(0, 200) });
        await new Promise((r) => setTimeout(r, retryDelay * attempt));
      }
    }
  }

  async function claim(req: IncomingMessage) {
    const ip = req.socket.remoteAddress ?? "unknown";
    if (rateLimited(ip)) throw new HttpError(429, { error: "too many claims, slow down" });
    let payload;
    try {
      payload = validateClaimPayload(await readBody(req));
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(400, { error: (e as Error).message });
    }
    const { proof, publicSignals } = payload;
    const nullifier = publicSignals[SIGNAL.NULLIFIER];
    // Idempotency: one submission per nullifier at a time; the contract makes
    // it one per nullifier forever.
    if (inFlight.has(nullifier)) throw new HttpError(409, { status: "rejected", error: "AlreadyInFlight", nullifier });
    inFlight.add(nullifier);
    try {
      // The contract is the judge: simulate first (free), never pay for a rejection.
      const sim = await withRetries("simulate", () => opts.chain.simulateClaim(proof, publicSignals));
      if (!sim.ok) {
        const decoded = decodeContractError(sim.error);
        log({ level: "info", event: "claim_rejected", nullifier, code: decoded?.code, error: decoded?.name });
        throw new HttpError(422, {
          status: "rejected",
          code: decoded?.code ?? null,
          error: decoded?.name ?? "SimulationFailed",
          detail: decoded ? undefined : sim.error.slice(0, 500),
          nullifier,
        });
      }
      const { txHash, ledger } = await withRetries("submit", () => opts.chain.submitClaim(proof, publicSignals));
      log({ level: "info", event: "claim_accepted", nullifier, txHash, ledger });
      return { status: "accepted", nullifier, txHash, ledger };
    } finally {
      inFlight.delete(nullifier);
    }
  }

  function send(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = (req.url ?? "/").split("?")[0];
    try {
      if (req.method === "GET" && url === "/api/health") return send(res, 200, { ok: true });
      if (req.method === "GET" && url === "/api/state") return send(res, 200, await opts.chain.state());
      if (req.method === "GET" && url === "/api/claims") return send(res, 200, await opts.chain.claims());
      if (req.method === "POST" && url === "/api/claim") return send(res, 200, await claim(req));
      return send(res, 404, { error: "not found" });
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, e.body);
      log({ level: "error", url, error: String((e as Error)?.message ?? e).slice(0, 500) });
      return send(res, 502, { status: "error", error: "upstream failure, try again" });
    }
  };
}
