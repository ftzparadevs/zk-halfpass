// Differential / property tests: the compiled circuit against the TypeScript
// specification in shared/halfpass.ts, over hundreds of seeded random cases
// concentrated around the 60th-birthday boundary. Uses circom's witness
// calculator directly (every constraint checked, no proving), so it is fast.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CATEGORY,
  TREE_DEPTH,
  buildCircuitInput,
  buildLevels,
  isEligible,
  isValidDate,
  publishTree,
  rootFromPath,
  merklePath,
  seniorCutoff,
  type Credential,
  type PublishedTree,
} from "../shared/halfpass.ts";
import { PROJECT_ROOT, loadPoseidon, type Poseidon } from "../scripts/lib/poseidon.ts";

const SEED = Number(process.env.HALFPASS_SEED ?? 0x5eed);
const HOLDERS = 64;
const EVENTS = 6;

/** mulberry32: tiny deterministic PRNG so failures are reproducible (HALFPASS_SEED). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(SEED);
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

function randomDate(y0: number, y1: number): number {
  for (;;) {
    const d = int(y0, y1) * 10000 + int(1, 12) * 100 + int(1, 31);
    if (isValidDate(d)) return d;
  }
}
/** A valid date within a few days of `d` (both sides), to stress the comparator boundary. */
function near(d: number): number {
  const t = new Date(Date.UTC(Math.floor(d / 10000), Math.floor(d / 100) % 100 - 1, d % 100));
  t.setUTCDate(t.getUTCDate() + int(-3, 3));
  return t.getUTCFullYear() * 10000 + (t.getUTCMonth() + 1) * 100 + t.getUTCDate();
}

let H: Poseidon;
let tree: PublishedTree;
let calc: { calculateWitness(input: object, sanity: boolean): Promise<bigint[]> };
const events: { id: number; date: number; cutoff: number; name: string }[] = [];
const holders: Credential[] = [];

before(async () => {
  H = await loadPoseidon();
  const js = path.join(PROJECT_ROOT, ".artifacts/zk/main/main_js");
  const cjs = path.join(mkdtempSync(path.join(tmpdir(), "halfpass-")), "witness_calculator.cjs");
  copyFileSync(path.join(js, "witness_calculator.js"), cjs);
  // Depending on the Node/tsx version, require() of a .cjs returns the function or { default }.
  const mod = createRequire(import.meta.url)(cjs);
  const builder = typeof mod === "function" ? mod : mod.default;
  calc = await builder(readFileSync(path.join(js, "main.wasm")));

  for (let i = 0; i < EVENTS; i++) {
    const date = randomDate(2026, 2040);
    events.push({ id: int(1, 2 ** 32 - 1), date, cutoff: seniorCutoff(date), name: `e${i}` });
  }
  const leaves: bigint[] = [];
  for (let i = 0; i < HOLDERS; i++) {
    // Half of the holders are born within ±3 days of some event's cutoff.
    const birthDate = rand() < 0.5 ? near(events[int(0, EVENTS - 1)].cutoff) : randomDate(1930, 2012);
    const category = rand() < 0.3 ? CATEGORY.STUDENT : CATEGORY.GENERAL;
    const secret = String(BigInt(int(1, 2 ** 31)) * BigInt(int(1, 2 ** 31)) + BigInt(i));
    holders.push({ secret, birthDate, category, leafIndex: i });
    leaves.push(await H.h3(await H.h1(BigInt(secret)), BigInt(birthDate), BigInt(category)));
  }
  tree = publishTree(await buildLevels(H.h2, leaves));
});

test(`circuit accepts exactly the holders the spec says are eligible (${HOLDERS}×${EVENTS} cases, seed ${SEED})`, async () => {
  let accepted = 0;
  let rejected = 0;
  let boundary = 0;
  for (const e of events) {
    for (const h of holders) {
      const expected = isEligible(h, e.cutoff);
      if (Math.abs(h.birthDate - e.cutoff) <= 3) boundary++;
      const input = buildCircuitInput(tree, h, e.id, e);
      let w: bigint[] | null = null;
      try {
        w = await calc.calculateWitness(input, true);
      } catch {
        w = null;
      }
      assert.equal(w !== null, expected, `holder #${h.leafIndex} (${h.birthDate}, cat ${h.category}) at cutoff ${e.cutoff}`);
      if (w) {
        accepted++;
        // Public outputs/inputs follow the order [nullifier, root, eventId, cutoff].
        assert.equal(w[1], await H.h2(BigInt(h.secret), BigInt(e.id)), "nullifier = Poseidon(secret, eventId)");
        assert.equal(w[2], BigInt(tree.root));
        assert.equal(w[3], BigInt(e.id));
        assert.equal(w[4], BigInt(e.cutoff));
      } else rejected++;
    }
  }
  assert.ok(accepted > 20 && rejected > 20, `both outcomes exercised (accepted ${accepted}, rejected ${rejected})`);
  assert.ok(boundary >= 10, `boundary cases exercised (${boundary})`);
});

test("nullifiers are unique across all holders and events (no collisions, unlinkable)", async () => {
  const seen = new Set<bigint>();
  for (const e of events) for (const h of holders) seen.add(await H.h2(BigInt(h.secret), BigInt(e.id)));
  assert.equal(seen.size, HOLDERS * EVENTS);
});

test("every leaf's Merkle path reconstructs the published root", async () => {
  for (const h of holders) {
    const { pathElements, pathIndices } = merklePath(tree.levels, h.leafIndex);
    assert.equal(pathElements.length, TREE_DEPTH);
    assert.equal(await rootFromPath(H.h2, await H.h3(await H.h1(BigInt(h.secret)), BigInt(h.birthDate), BigInt(h.category)), pathElements, pathIndices), BigInt(tree.root));
  }
});

test("a valid path for another leaf never proves membership (constraint at line 81)", async () => {
  const e = events[0];
  const eligible = holders.filter((h) => isEligible(h, e.cutoff));
  assert.ok(eligible.length >= 2);
  for (let i = 0; i < 16; i++) {
    const a = eligible[int(0, eligible.length - 1)];
    const b = holders[(a.leafIndex + int(1, HOLDERS - 1)) % HOLDERS];
    const other = merklePath(tree.levels, b.leafIndex);
    const forged = { ...buildCircuitInput(tree, a, e.id, e), pathElements: other.pathElements, pathIndices: other.pathIndices.map(String) };
    await assert.rejects(calc.calculateWitness(forged, true), /HalfPass_\d+ line: 81/);
  }
});
