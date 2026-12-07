// Web-app logic that runs outside React: credential parsing (untrusted file from
// disk), witness-failure explanations, display helpers and the relayer client.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { explainWitnessFailure, parseCredential } from "../src/lib/prover.ts";
import { formatDate, initials, short, ticketCode } from "../src/lib/format.ts";
import { explorer, submitClaim } from "../src/lib/api.ts";
import { FR_MODULUS } from "../shared/halfpass.ts";

const good = { secret: "123456789", birthDate: 20040315, category: 1, leafIndex: 0, holder: "ana", profile: "student" };

test("parseCredential accepts a well-formed credential and keeps only known fields", () => {
  const c = parseCredential({ ...good, extra: "<script>" });
  assert.deepEqual(c, { secret: "123456789", birthDate: 20040315, category: 1, leafIndex: 0, holder: "ana", profile: "student" });
});

test("parseCredential rejects malformed or hostile files", () => {
  const bad: [unknown, RegExp][] = [
    [null, /JSON object/],
    [[good], /JSON object/],
    ["text", /JSON object/],
    [{ ...good, secret: "0x12" }, /secret/],
    [{ ...good, secret: "-1" }, /secret/],
    [{ ...good, secret: "9".repeat(79) }, /secret/],
    [{ ...good, secret: undefined }, /secret/],
    [{ ...good, birthDate: "yesterday" }, /birthDate/],
    [{ ...good, birthDate: 1.5 }, /birthDate/],
    [{ ...good, category: 2 }, /category/],
    [{ ...good, category: -1 }, /category/],
    [{ ...good, leafIndex: 256 }, /leafIndex/],
    [{ ...good, leafIndex: -1 }, /leafIndex/],
    [{ ...good, leafIndex: 0.5 }, /leafIndex/],
  ];
  for (const [raw, msg] of bad) assert.throws(() => parseCredential(raw), msg, JSON.stringify(raw)?.slice(0, 60));
});

test("parseCredential truncates long display strings", () => {
  const c = parseCredential({ ...good, holder: "x".repeat(500), profile: "y".repeat(500) });
  assert.equal(c.holder!.length, 40);
  assert.equal(c.profile!.length, 80);
});

test("witness failures are explained by the constraint they hit", () => {
  assert.match(explainWitnessFailure("Error: Assert Failed. Error in template HalfPass_77 line: 87"), /not eligible/);
  assert.match(explainWitnessFailure("Error in template HalfPass_77 line: 81"), /not in the issuer's current tree/);
  assert.match(explainWitnessFailure("Error in template Num2Bits_3 line: 38"), /out of range/);
  assert.match(explainWitnessFailure("network down"), /^Proof generation failed: network down/);
});

test("ticketCode: deterministic, readable, no look-alike characters, spreads across nullifiers", () => {
  const n = "22719906391474584152772633483414229002078761999765366287756262938404622742413";
  assert.equal(ticketCode(n), ticketCode(n));
  assert.match(ticketCode(n), /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  assert.match(ticketCode("0"), /^AAAA-AAAA$/);
  assert.match(ticketCode(String(FR_MODULUS - 1n)), /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  const codes = new Set(Array.from({ length: 2000 }, (_, i) => ticketCode(String(BigInt(i) * 7919n + 10n ** 70n))));
  assert.equal(codes.size, 2000);
});

test("display helpers", () => {
  assert.equal(formatDate(20261210), "10 Dec 2026");
  assert.equal(formatDate(20280229), "29 Feb 2028");
  assert.equal(short("abcde", 2, 2), "abcde"); // truncating would not save space
  assert.equal(short("abcdef", 2, 2), "ab…ef");
  assert.equal(short("0123456789abcdef", 3, 2), "012…ef");
  assert.equal(initials("ana"), "A");
  assert.equal(initials("maria-clara silva"), "MC");
  assert.equal(initials(""), "?");
  assert.equal(explorer("testnet").tx("ab"), "https://stellar.expert/explorer/testnet/tx/ab");
  assert.equal(explorer("mainnet").contract("C1"), "https://stellar.expert/explorer/public/contract/C1");
});

// ------------------------------------------------------------ relayer client

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
function mockFetch(status: number, body: unknown, seen?: { url?: string; init?: RequestInit }) {
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (seen) Object.assign(seen, { url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
}
const proof = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"] };

test("submitClaim posts JSON and returns the accepted result", async () => {
  const seen: { url?: string; init?: RequestInit } = {};
  mockFetch(200, { status: "accepted", txHash: "ab", nullifier: "1", ledger: 7 }, seen);
  const r = await submitClaim(proof, ["1", "2", "3", "4"]);
  assert.deepEqual(r, { status: "accepted", txHash: "ab", nullifier: "1", ledger: 7 });
  assert.equal(seen.url, "/api/claim");
  assert.equal(seen.init?.method, "POST");
  assert.deepEqual(JSON.parse(String(seen.init?.body)), { proof, publicSignals: ["1", "2", "3", "4"] });
});

test("submitClaim surfaces contract rejections (422) and transport errors distinctly", async () => {
  mockFetch(422, { status: "rejected", error: "InvalidProof", code: 7 });
  assert.deepEqual(await submitClaim(proof, []), { status: "rejected", error: "InvalidProof", code: 7 });
  mockFetch(429, { error: "RateLimited" });
  assert.deepEqual(await submitClaim(proof, []), { status: "error", error: "RateLimited" });
  mockFetch(502, "<html>bad gateway</html>");
  assert.deepEqual(await submitClaim(proof, []), { status: "error", error: "HTTP 502" });
});
