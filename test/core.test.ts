// Unit tests for shared/halfpass.ts (no circuit, no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CATEGORY,
  FR_MODULUS,
  SIGNAL,
  TREE_DEPTH,
  buildCircuitInput,
  buildLevels,
  decodeContractError,
  isCanonicalFieldString,
  isEligible,
  isValidDate,
  merklePath,
  publishTree,
  rootFromPath,
  seniorCutoff,
  toField,
  validateClaimPayload,
} from "../shared/halfpass.ts";
import { loadPoseidon } from "../scripts/lib/poseidon.ts";

const event = { name: "Test", date: 20261210, cutoff: 19661210 };

test("dates: calendar validation including leap years", () => {
  assert.ok(isValidDate(20240229));
  assert.ok(!isValidDate(20230229));
  assert.ok(!isValidDate(20261310));
  assert.ok(!isValidDate(20261200));
  assert.ok(!isValidDate(2026121));
  assert.ok(!isValidDate(1.5));
});

test("seniorCutoff = event date minus 60 years, rejects bad input", () => {
  assert.equal(seniorCutoff(20261210), 19661210);
  assert.equal(seniorCutoff(20280229), 19680229);
  assert.equal(seniorCutoff(20261210, 65), 19611210);
  assert.throws(() => seniorCutoff(20261310));
  assert.throws(() => seniorCutoff(20261210, 0));
});

test("eligibility mirrors the circuit rule (student OR born on/before cutoff)", () => {
  assert.ok(isEligible({ birthDate: 20040315, category: CATEGORY.STUDENT }, 19661210));
  assert.ok(isEligible({ birthDate: 19661210, category: CATEGORY.GENERAL }, 19661210)); // exactly 60
  assert.ok(!isEligible({ birthDate: 19661211, category: CATEGORY.GENERAL }, 19661210)); // one day short
  assert.ok(!isEligible({ birthDate: 19900101, category: CATEGORY.GENERAL }, 19661210));
});

test("field helpers reject out-of-field and non-canonical values", () => {
  assert.equal(toField("5"), 5n);
  assert.throws(() => toField(FR_MODULUS));
  assert.throws(() => toField(-1n));
  assert.throws(() => toField("abc"));
  assert.ok(isCanonicalFieldString("0"));
  assert.ok(isCanonicalFieldString(String(FR_MODULUS - 1n)));
  for (const bad of [String(FR_MODULUS), "01", "-1", "0x10", " 1", "1.0", "", 1]) {
    assert.ok(!isCanonicalFieldString(bad), `accepted ${String(bad)}`);
  }
});

test("merkle: every path reconstructs the root (real Poseidon)", async () => {
  const H = await loadPoseidon();
  const leaves = [11n, 22n, 33n, 44n, 55n];
  const levels = await buildLevels(H.h2, leaves);
  const tree = publishTree(levels);
  assert.equal(tree.depth, TREE_DEPTH);
  assert.equal(tree.levels[0].length, 2 ** TREE_DEPTH);
  for (let i = 0; i < leaves.length; i++) {
    const { pathElements, pathIndices } = merklePath(levels, i);
    assert.equal(await rootFromPath(H.h2, leaves[i], pathElements, pathIndices), BigInt(tree.root));
  }
  const { pathElements, pathIndices } = merklePath(levels, 0);
  assert.notEqual(await rootFromPath(H.h2, 12n, pathElements, pathIndices), BigInt(tree.root));
  assert.throws(() => merklePath(levels, 256));
  assert.throws(() => merklePath(levels, -1));
  await assert.rejects(buildLevels(H.h2, Array(257).fill(1n)));
});

test("poseidon: deterministic, order-sensitive, arity-separated, in field", async () => {
  const H = await loadPoseidon();
  assert.equal(await H.h2(1n, 2n), await H.h2(1n, 2n));
  assert.notEqual(await H.h2(1n, 2n), await H.h2(2n, 1n));
  // Commitment (arity 1) never collides with a nullifier (arity 2) for event 0.
  assert.notEqual(await H.h1(7n), await H.h2(7n, 0n));
  // Concurrency-safe (single wasm instance behind a queue).
  const many = await Promise.all([1n, 2n, 3n, 4n].map((x) => H.h2(x, x)));
  assert.deepEqual(many, [await H.h2(1n, 1n), await H.h2(2n, 2n), await H.h2(3n, 3n), await H.h2(4n, 4n)]);
  assert.ok((await H.h3(1n, 2n, 3n)) < FR_MODULUS);
});

test("buildCircuitInput validates before the prover does", async () => {
  const H = await loadPoseidon();
  const tree = publishTree(await buildLevels(H.h2, [5n]));
  const cred = { secret: "123", birthDate: 20040315, category: CATEGORY.STUDENT, leafIndex: 0 } as const;
  const input = buildCircuitInput(tree, cred, 1, event);
  assert.equal(input.root, tree.root);
  assert.equal((input.pathElements as string[]).length, TREE_DEPTH);
  assert.throws(() => buildCircuitInput(tree, { ...cred, leafIndex: 1 }, 1, event), /no credential/);
  assert.throws(() => buildCircuitInput(tree, cred, 0, event), /eventId/);
  assert.throws(() => buildCircuitInput(tree, { ...cred, birthDate: 20041399 }, 1, event), /birthDate/);
  assert.throws(() => buildCircuitInput(tree, { ...cred, category: 2 as 0 }, 1, event), /category/);
  assert.throws(() => buildCircuitInput(tree, { ...cred, secret: String(FR_MODULUS) }, 1, event), /secret/);
});

test("validateClaimPayload accepts snarkjs output and rejects malformed bodies", () => {
  const coord = "123";
  const proof = { pi_a: [coord, coord, "1"], pi_b: [[coord, coord], [coord, coord], ["1", "0"]], pi_c: [coord, coord, "1"], protocol: "groth16", curve: "bls12381" };
  const publicSignals = ["1", "2", "3", "19661210"];
  assert.deepEqual(validateClaimPayload({ proof, publicSignals }).publicSignals, publicSignals);
  const bad: unknown[] = [
    null,
    "x",
    { proof, publicSignals: publicSignals.slice(0, 3) },
    { proof, publicSignals: [...publicSignals.slice(0, 3), String(FR_MODULUS)] },
    { proof, publicSignals: ["1", "2", "3", "0x10"] },
    { proof: { ...proof, pi_a: ["x", coord] }, publicSignals },
    { proof: { ...proof, pi_b: [[coord], [coord, coord]] }, publicSignals },
    { proof: { ...proof, curve: "bn128" }, publicSignals },
    { proof: { ...proof, pi_c: ["9".repeat(200), coord] }, publicSignals },
  ];
  for (const b of bad) assert.throws(() => validateClaimPayload(b), `accepted ${JSON.stringify(b)?.slice(0, 80)}`);
});

test("decodeContractError maps codes to the contract's error names", () => {
  assert.deepEqual(decodeContractError("HostError: Error(Contract, #6)"), { code: 6, name: "AlreadyClaimed" });
  assert.deepEqual(decodeContractError("Error(Contract, #7)"), { code: 7, name: "InvalidProof" });
  assert.deepEqual(decodeContractError("Error(Contract, #42)"), { code: 42, name: "Unknown" });
  assert.equal(decodeContractError("network timeout"), null);
});

test("signal layout constants match the circuit order", () => {
  assert.deepEqual(SIGNAL, { NULLIFIER: 0, ROOT: 1, EVENT_ID: 2, CUTOFF: 3 });
});
