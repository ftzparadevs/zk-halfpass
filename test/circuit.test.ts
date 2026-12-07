// Circuit tests: real witnesses and Groth16 proofs for circuits/main.circom,
// verified with the same verification key that `ctg zk build --embed-vk`
// compiled into the contract. Each rejection asserts WHICH constraint failed.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as snarkjs from "snarkjs";
import {
  CATEGORY,
  FR_MODULUS,
  SIGNAL,
  buildCircuitInput,
  buildLevels,
  merklePath,
  publishTree,
  type CircuitInput,
  type Credential,
  type PublishedTree,
} from "../shared/halfpass.ts";
import { PROJECT_ROOT, loadPoseidon, type Poseidon } from "../scripts/lib/poseidon.ts";

const ZK = path.join(PROJECT_ROOT, ".artifacts/zk/main");
const WASM = path.join(ZK, "main_js/main.wasm");
const ZKEY = path.join(ZK, "circuit_final.zkey");
const VK = JSON.parse(readFileSync(path.join(ZK, "verification_key.json"), "utf8"));

const EVENT = { name: "Forró", date: 20261210, cutoff: 19661210 };
const EVENT_ID = 1;

// Lines of the constraints in circuits/main.circom that each attack must hit.
const FAIL = {
  pathBit: /MerkleRoot_\d+ line: 35/,
  category: /HalfPass_\d+ line: 66/,
  root: /HalfPass_\d+ line: 81/,
  eligibility: /HalfPass_\d+ line: 87/,
  rangeCheck: /Num2Bits_\d+ line: 38/,
};

let H: Poseidon;
let tree: PublishedTree;
const holders: Record<string, Credential> = {};

/** The issuer side: leaf = Poseidon(Poseidon(secret), birthDate, category). */
async function leafOf(c: Omit<Credential, "leafIndex">) {
  return H.h3(await H.h1(BigInt(c.secret)), BigInt(c.birthDate), BigInt(c.category));
}

async function prove(input: CircuitInput) {
  return snarkjs.groth16.fullProve(input, WASM, ZKEY);
}

async function expectWitnessFailure(input: CircuitInput, where: RegExp) {
  await assert.rejects(prove(input), (e: Error) => {
    assert.match(String(e.message ?? e), where);
    return true;
  });
}

before(async () => {
  H = await loadPoseidon();
  const people: [string, number, number][] = [
    ["student", 20040315, CATEGORY.STUDENT],
    ["senior", 19580610, CATEGORY.GENERAL],
    ["exactly60", 19661210, CATEGORY.GENERAL],
    ["oneDayShort", 19661211, CATEGORY.GENERAL],
    ["adult", 19900101, CATEGORY.GENERAL],
    // Issuer bug / malicious issuer: birthDate = r - 1 ("-1"), which a naive
    // comparator would treat as "very old". Must be stopped by the range check.
    ["negativeDate", -1, CATEGORY.GENERAL],
    // Non-boolean category written into a leaf.
    ["category2", 19900101, 2],
  ];
  const leaves: bigint[] = [];
  for (const [i, [name, birthDate, category]] of people.entries()) {
    const secret = String(1000n + BigInt(i) * 7919n);
    const bd = birthDate < 0 ? FR_MODULUS - 1n : BigInt(birthDate);
    holders[name] = { secret, birthDate: Number(bd), category: category as 0 | 1, leafIndex: i };
    leaves.push(await H.h3(await H.h1(BigInt(secret)), bd, BigInt(category)));
  }
  tree = publishTree(await buildLevels(H.h2, leaves));
});

after(async () => {
  // snarkjs keeps curve worker threads alive; release them so the runner exits.
  const curve = await (snarkjs as any).curves.getCurveFromName("bls12381");
  await curve.terminate();
});

/** Raw input bypassing buildCircuitInput's validation (to attack the circuit itself). */
function rawInput(name: string, overrides: Partial<Record<string, string | string[]>> = {}): CircuitInput {
  const c = holders[name];
  const { pathElements, pathIndices } = merklePath(tree.levels, c.leafIndex);
  return {
    root: tree.root,
    eventId: String(EVENT_ID),
    cutoff: String(EVENT.cutoff),
    secret: c.secret,
    birthDate: name === "negativeDate" ? String(FR_MODULUS - 1n) : String(c.birthDate),
    category: String(c.category),
    pathElements,
    pathIndices: pathIndices.map(String),
    ...overrides,
  };
}

describe("valid proofs", () => {
  for (const name of ["student", "senior", "exactly60"]) {
    test(`${name}: proof verifies and public signals have the expected layout`, async () => {
      const c = holders[name];
      const { proof, publicSignals } = await prove(buildCircuitInput(tree, c, EVENT_ID, EVENT));
      assert.equal(publicSignals.length, 4);
      assert.equal(publicSignals[SIGNAL.ROOT], tree.root);
      assert.equal(publicSignals[SIGNAL.EVENT_ID], String(EVENT_ID));
      assert.equal(publicSignals[SIGNAL.CUTOFF], String(EVENT.cutoff));
      assert.equal(publicSignals[SIGNAL.NULLIFIER], String(await H.h2(BigInt(c.secret), BigInt(EVENT_ID))));
      assert.ok(await snarkjs.groth16.verify(VK, publicSignals, proof));
    });
  }

  test("nullifier is stable per event and different across events (unlinkable)", async () => {
    const c = holders.student;
    const a = await prove(buildCircuitInput(tree, c, 1, EVENT));
    const b = await prove(buildCircuitInput(tree, c, 1, EVENT));
    const other = await prove(buildCircuitInput(tree, c, 2, EVENT));
    assert.equal(a.publicSignals[0], b.publicSignals[0]);
    assert.notEqual(a.publicSignals[0], other.publicSignals[0]);
    // Groth16 is randomized: same statement, different proof bytes.
    assert.notDeepEqual(a.proof.pi_a, b.proof.pi_a);
  });

  test("nullifier differs from the identity commitment the issuer saw", async () => {
    const c = holders.senior;
    const { publicSignals } = await prove(buildCircuitInput(tree, c, EVENT_ID, EVENT));
    assert.notEqual(publicSignals[0], String(await H.h1(BigInt(c.secret))));
  });
});

describe("ineligible holders cannot produce a witness", () => {
  test("adult (36, not a student)", () => expectWitnessFailure(rawInput("adult"), FAIL.eligibility));
  test("turns 60 one day after the event", () => expectWitnessFailure(rawInput("oneDayShort"), FAIL.eligibility));
});

describe("forged witnesses are rejected by the right constraint", () => {
  test("claiming to be a student with a general credential breaks membership", () =>
    expectWitnessFailure(rawInput("adult", { category: "1" }), FAIL.root));

  test("lying about the birth date breaks membership", () =>
    expectWitnessFailure(rawInput("adult", { birthDate: "19500101" }), FAIL.root));

  test("wrong secret (stolen credential data without the secret)", () =>
    expectWitnessFailure(rawInput("senior", { secret: "424242" }), FAIL.root));

  test("tampered Merkle sibling", () => {
    const i = rawInput("student");
    const pe = [...(i.pathElements as string[])];
    pe[3] = String(BigInt(pe[3]) + 1n);
    return expectWitnessFailure({ ...i, pathElements: pe }, FAIL.root);
  });

  test("non-boolean path bit", () => {
    const i = rawInput("student");
    const pi = [...(i.pathIndices as string[])];
    pi[0] = "2";
    return expectWitnessFailure({ ...i, pathIndices: pi }, FAIL.pathBit);
  });

  test("fake root (prover-chosen tree)", () =>
    expectWitnessFailure(rawInput("student", { root: "12345" }), FAIL.root));

  test("cutoff is a public signal, so the contract (not the prover) decides it", () =>
    prove(rawInput("adult", { cutoff: "20300101" })).then(({ publicSignals }) =>
      assert.equal(publicSignals[SIGNAL.CUTOFF], "20300101", "cutoff is public, so the contract can pin it")
    ));

  test("out-of-range cutoff is rejected by the range check", () =>
    expectWitnessFailure(rawInput("adult", { cutoff: String(FR_MODULUS - 1n) }), FAIL.rangeCheck));

  test("issuer-attested birthDate = -1 is stopped by the range check", () =>
    expectWitnessFailure(rawInput("negativeDate"), FAIL.rangeCheck));

  test("non-boolean category in a leaf is rejected", () =>
    expectWitnessFailure(rawInput("category2"), FAIL.category));
});

describe("Groth16 verification with the embedded VK", () => {
  test("every single public signal is bound by the proof", async () => {
    const { proof, publicSignals } = await prove(buildCircuitInput(tree, holders.student, EVENT_ID, EVENT));
    assert.ok(await snarkjs.groth16.verify(VK, publicSignals, proof));
    for (let i = 0; i < publicSignals.length; i++) {
      const forged = [...publicSignals];
      forged[i] = String((BigInt(forged[i]) + 1n) % FR_MODULUS);
      assert.equal(await snarkjs.groth16.verify(VK, forged, proof), false, `signal ${i} not bound`);
    }
  });

  test("a proof for one holder does not verify another holder's signals", async () => {
    const a = await prove(buildCircuitInput(tree, holders.student, EVENT_ID, EVENT));
    const b = await prove(buildCircuitInput(tree, holders.senior, EVENT_ID, EVENT));
    assert.equal(await snarkjs.groth16.verify(VK, b.publicSignals, a.proof), false);
  });

  test("tampered proof points are rejected", async () => {
    const { proof, publicSignals } = await prove(buildCircuitInput(tree, holders.senior, EVENT_ID, EVENT));
    const swapped = { ...proof, pi_a: proof.pi_c, pi_c: proof.pi_a };
    assert.equal(await snarkjs.groth16.verify(VK, publicSignals, swapped), false);
  });

  test("the verification key matches the one compiled into the contract", () => {
    const vkRs = readFileSync(path.join(PROJECT_ROOT, "contracts/verifier/src/vk.rs"), "utf8");
    assert.equal(VK.curve, "bls12381");
    assert.equal(VK.nPublic, 4);
    assert.equal(VK.IC.length, 5);
    // vk.rs stores coordinates as big-endian hex; check alpha.x is in there.
    const alphaX = BigInt(VK.vk_alpha_1[0]).toString(16).padStart(96, "0");
    assert.ok(vkRs.toLowerCase().replace(/0x/g, "").replace(/[^0-9a-f]/g, "").includes(alphaX), "vk.rs is stale: re-run ctg zk build --embed-vk");
  });
});
