// Relayer HTTP layer against a fake chain: validation, rate limiting,
// idempotency, retries and contract-error mapping. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRelayer, isTransient, type Chain } from "../relayer/app.ts";

const coord = "123";
const proof = { pi_a: [coord, coord, "1"], pi_b: [[coord, coord], [coord, coord], ["1", "0"]], pi_c: [coord, coord, "1"] };
const body = (nullifier = "42") => ({ proof, publicSignals: [nullifier, "2", "1", "19661210"] });

function fakeChain(over: Partial<Chain> = {}) {
  const calls = { simulate: 0, submit: 0 };
  const chain: Chain = {
    async simulateClaim() {
      calls.simulate++;
      return { ok: true };
    },
    async submitClaim() {
      calls.submit++;
      return { txHash: "ab".repeat(32), ledger: 7 };
    },
    async state() {
      return { version: 2 };
    },
    async claims() {
      return { claims: [] };
    },
    ...over,
  };
  return { chain, calls };
}

async function serve(chain: Chain, extra: Partial<Parameters<typeof createRelayer>[0]> = {}) {
  const handle = createRelayer({ chain, log: () => {}, retryDelayMs: 1, ...extra });
  const server: Server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (b: unknown, raw?: string) =>
    fetch(`${url}/api/claim`, { method: "POST", body: raw ?? JSON.stringify(b) }).then(async (r) => ({ status: r.status, json: await r.json() }));
  return { url, post, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("accepted claim returns tx hash and nullifier", async () => {
  const { chain, calls } = fakeChain();
  const s = await serve(chain);
  const r = await s.post(body());
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { status: "accepted", nullifier: "42", txHash: "ab".repeat(32), ledger: 7 });
  assert.deepEqual(calls, { simulate: 1, submit: 1 });
  await s.close();
});

test("contract rejection is mapped to its error name and never submitted (no fee)", async () => {
  for (const [code, name] of [[6, "AlreadyClaimed"], [7, "InvalidProof"], [4, "WrongRoot"], [5, "WrongCutoff"], [3, "UnknownEvent"]] as const) {
    const { chain, calls } = fakeChain({ simulateClaim: async () => ({ ok: false, error: `HostError: Error(Contract, #${code})` }) });
    const s = await serve(chain);
    const r = await s.post(body());
    assert.equal(r.status, 422);
    assert.equal(r.json.code, code);
    assert.equal(r.json.error, name);
    assert.equal(calls.submit, 0);
    await s.close();
  }
});

test("malformed bodies are rejected before touching the chain", async () => {
  const { chain, calls } = fakeChain();
  const s = await serve(chain, { rateLimit: { max: 100, windowMs: 60_000 } });
  for (const b of [{}, { proof, publicSignals: ["1"] }, { proof: {}, publicSignals: body().publicSignals }, body("-5"), body("0x2a")]) {
    assert.equal((await s.post(b)).status, 400);
  }
  assert.equal((await s.post(null, "{not json")).status, 400);
  assert.equal(calls.simulate, 0);
  await s.close();
});

test("oversized payloads get 413", async () => {
  const { chain } = fakeChain();
  const s = await serve(chain, { maxBodyBytes: 1024 });
  const r = await s.post({ ...body(), pad: "x".repeat(4096) });
  assert.equal(r.status, 413);
  await s.close();
});

test("per-IP rate limit", async () => {
  const { chain } = fakeChain();
  const s = await serve(chain, { rateLimit: { max: 2, windowMs: 60_000 } });
  assert.equal((await s.post(body("1"))).status, 200);
  assert.equal((await s.post(body("2"))).status, 200);
  assert.equal((await s.post(body("3"))).status, 429);
  await s.close();
});

test("concurrent submissions of the same nullifier: exactly one goes through", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const { chain, calls } = fakeChain({
    submitClaim: async () => {
      calls.submit++;
      await gate;
      return { txHash: "cd".repeat(32) };
    },
  });
  const s = await serve(chain);
  const first = s.post(body("99"));
  await new Promise((r) => setTimeout(r, 30));
  const second = await s.post(body("99"));
  assert.equal(second.status, 409);
  assert.equal(second.json.error, "AlreadyInFlight");
  release();
  assert.equal((await first).status, 200);
  assert.equal(calls.submit, 1);
  await s.close();
});

test("transient RPC failures are retried, then succeed", async () => {
  let n = 0;
  const { chain, calls } = fakeChain({
    simulateClaim: async () => {
      if (++n < 3) throw new Error("503 Service Unavailable");
      return { ok: true };
    },
  });
  const s = await serve(chain);
  assert.equal((await s.post(body())).status, 200);
  assert.equal(n, 3);
  assert.equal(calls.submit, 1);
  await s.close();
});

test("permanent failures are not retried and surface as 502", async () => {
  let n = 0;
  const { chain } = fakeChain({
    submitClaim: async () => {
      n++;
      throw new Error("transaction FAILED");
    },
  });
  const s = await serve(chain);
  const r = await s.post(body());
  assert.equal(r.status, 502);
  assert.equal(n, 1);
  // The nullifier lock is released after a failure, so the holder can retry.
  assert.equal((await s.post(body())).status, 502);
  await s.close();
});

test("read endpoints and 404", async () => {
  const { chain } = fakeChain();
  const s = await serve(chain);
  assert.deepEqual(await (await fetch(`${s.url}/api/health`)).json(), { ok: true });
  assert.deepEqual(await (await fetch(`${s.url}/api/state`)).json(), { version: 2 });
  assert.deepEqual(await (await fetch(`${s.url}/api/claims`)).json(), { claims: [] });
  assert.equal((await fetch(`${s.url}/nope`)).status, 404);
  await s.close();
});

test("transient error classifier", () => {
  for (const m of ["TRY_AGAIN_LATER", "txBadSeq", "ECONNRESET", "503", "socket hang up"]) assert.ok(isTransient(m), m);
  for (const m of ["Error(Contract, #7)", "transaction FAILED", "invalid"]) assert.ok(!isTransient(m), m);
});
