// HalfPass shared core: pure, dependency-free logic used by the browser app,
// the CLI (scripts/halfpass.ts), the relayer and the tests. Anything that must
// agree with circuits/main.circom or contracts/verifier lives here, once.

export const TREE_DEPTH = 8;
export const SENIOR_AGE = 60;

/** BLS12-381 scalar field modulus r. Every circuit signal is an element of F_r. */
export const FR_MODULUS =
  0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;

/** Public signal layout fixed by circuits/main.circom (outputs first, then public inputs). */
export const SIGNAL = { NULLIFIER: 0, ROOT: 1, EVENT_ID: 2, CUTOFF: 3 } as const;
export const SIGNAL_COUNT = 4;

export const CATEGORY = { GENERAL: 0, STUDENT: 1 } as const;
export type Category = (typeof CATEGORY)[keyof typeof CATEGORY];

/** Mirrors `Groth16Error` in contracts/verifier/src/lib.rs (index = error code). */
export const CONTRACT_ERRORS = [
  "MalformedVerifyingKey",
  "AdminNotSet",
  "RootNotSet",
  "UnknownEvent",
  "WrongRoot",
  "WrongCutoff",
  "AlreadyClaimed",
  "InvalidProof",
  "WrongSignalCount",
] as const;
export type ContractErrorName = (typeof CONTRACT_ERRORS)[number];

export type Hash2 = (left: bigint, right: bigint) => Promise<bigint> | bigint;

/** Credential as kept by the holder. `secret` never leaves the holder's device. */
export interface Credential {
  secret: string;
  birthDate: number; // YYYYMMDD
  category: Category;
  leafIndex: number; // position assigned by the issuer
}

/** Public tree published by the issuer: every level, leaves first, root last. */
export interface PublishedTree {
  depth: number;
  root: string;
  levels: string[][];
}

export interface EventInfo {
  name: string;
  date: number; // YYYYMMDD
  cutoff: number; // YYYYMMDD, born on or before = senior
}

export type CircuitInput = Record<string, string | string[]>;

// ---------------------------------------------------------------- dates

export function isValidDate(yyyymmdd: number): boolean {
  if (!Number.isInteger(yyyymmdd) || yyyymmdd < 1000_01_01 || yyyymmdd > 9999_12_31) return false;
  const y = Math.floor(yyyymmdd / 10000);
  const m = Math.floor(yyyymmdd / 100) % 100;
  const d = yyyymmdd % 100;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Latest birth date that is `age` years old on `eventDate`. YYYYMMDD integers
 * order like dates, so "senior" is simply `birthDate <= cutoff`. Someone born on
 * Feb 29 turns N on Feb 29 (or, in common years, is still N-1 on Feb 28): we
 * keep the arithmetic cutoff, which is the conservative reading.
 */
export function seniorCutoff(eventDate: number, age = SENIOR_AGE): number {
  if (!isValidDate(eventDate)) throw new Error(`invalid event date ${eventDate}`);
  if (!Number.isInteger(age) || age <= 0 || age > 150) throw new Error(`invalid age ${age}`);
  return eventDate - age * 10000;
}

/** Off-chain prediction of what the circuit will accept (for UX only; the proof is the truth). */
export function isEligible(c: Pick<Credential, "birthDate" | "category">, cutoff: number): boolean {
  return c.category === CATEGORY.STUDENT || c.birthDate <= cutoff;
}

// ---------------------------------------------------------------- field

export function toField(value: string | bigint | number, what = "value"): bigint {
  let v: bigint;
  try {
    v = BigInt(value);
  } catch {
    throw new Error(`${what} is not an integer`);
  }
  if (v < 0n || v >= FR_MODULUS) throw new Error(`${what} is outside the BLS12-381 scalar field`);
  return v;
}

/** Strict decimal check for untrusted input (no hex, no sign, no whitespace, canonical). */
export function isCanonicalFieldString(s: unknown): s is string {
  return typeof s === "string" && /^(0|[1-9]\d{0,77})$/.test(s) && BigInt(s) < FR_MODULUS;
}

// ---------------------------------------------------------------- merkle

/** Builds every level of a fixed-depth tree; empty slots are the zero leaf. */
export async function buildLevels(hash2: Hash2, leaves: bigint[], depth = TREE_DEPTH): Promise<bigint[][]> {
  const size = 2 ** depth;
  if (leaves.length > size) throw new Error(`tree holds at most ${size} leaves`);
  const levels: bigint[][] = [leaves.concat(Array<bigint>(size - leaves.length).fill(0n))];
  for (let d = 0; d < depth; d++) {
    const cur = levels[d];
    const next: bigint[] = [];
    for (let i = 0; i < cur.length; i += 2) next.push(await hash2(cur[i], cur[i + 1]));
    levels.push(next);
  }
  return levels;
}

export function merklePath(levels: (bigint | string)[][], index: number) {
  const depth = levels.length - 1;
  if (!Number.isInteger(index) || index < 0 || index >= levels[0].length) {
    throw new Error(`leaf index ${index} out of range`);
  }
  const pathElements: string[] = [];
  const pathIndices: number[] = [];
  for (let d = 0, i = index; d < depth; d++, i >>= 1) {
    pathElements.push(String(levels[d][i ^ 1]));
    pathIndices.push(i & 1);
  }
  return { pathElements, pathIndices };
}

/** Recomputes the root from a leaf and its path (what the circuit does). */
export async function rootFromPath(hash2: Hash2, leaf: bigint, pathElements: string[], pathIndices: number[]): Promise<bigint> {
  let cur = leaf;
  for (let d = 0; d < pathElements.length; d++) {
    const sib = BigInt(pathElements[d]);
    cur = pathIndices[d] ? await hash2(sib, cur) : await hash2(cur, sib);
  }
  return cur;
}

export function publishTree(levels: bigint[][]): PublishedTree {
  return {
    depth: levels.length - 1,
    root: String(levels[levels.length - 1][0]),
    levels: levels.map((l) => l.map(String)),
  };
}

// ---------------------------------------------------------------- circuit input

/** Assembles circuits/main.circom inputs. Validates everything the circuit would reject. */
export function buildCircuitInput(tree: PublishedTree, cred: Credential, eventId: number, event: EventInfo): CircuitInput {
  if (tree.depth !== TREE_DEPTH || tree.levels.length !== TREE_DEPTH + 1) {
    throw new Error(`tree depth must be ${TREE_DEPTH}`);
  }
  if (!Number.isInteger(eventId) || eventId <= 0 || eventId > 0xffffffff) throw new Error("eventId must be a u32 > 0");
  if (!isValidDate(cred.birthDate)) throw new Error("credential birthDate is not a valid date");
  if (!isValidDate(event.cutoff)) throw new Error("event cutoff is not a valid date");
  if (cred.category !== CATEGORY.GENERAL && cred.category !== CATEGORY.STUDENT) throw new Error("unknown category");
  toField(cred.secret, "secret");
  if (tree.levels[0][cred.leafIndex] === undefined || tree.levels[0][cred.leafIndex] === "0") {
    throw new Error(`no credential at leaf ${cred.leafIndex}`);
  }
  const { pathElements, pathIndices } = merklePath(tree.levels, cred.leafIndex);
  return {
    root: tree.root,
    eventId: String(eventId),
    cutoff: String(event.cutoff),
    secret: String(cred.secret),
    birthDate: String(cred.birthDate),
    category: String(cred.category),
    pathElements,
    pathIndices: pathIndices.map(String),
  };
}

// ---------------------------------------------------------------- proofs on the wire

export interface SnarkjsProof {
  pi_a: string[];
  pi_b: string[][];
  pi_c: string[];
  protocol?: string;
  curve?: string;
}

const FQ_DEC = /^(0|[1-9]\d{0,115})$/; // BLS12-381 base field elements are < 2^381

/** Shape validation for proofs coming from untrusted clients (the relayer boundary). */
export function validateClaimPayload(body: unknown): { proof: SnarkjsProof; publicSignals: string[] } {
  if (typeof body !== "object" || body === null) throw new Error("body must be an object");
  const { proof, publicSignals } = body as Record<string, unknown>;
  if (!Array.isArray(publicSignals) || publicSignals.length !== SIGNAL_COUNT) {
    throw new Error(`publicSignals must have ${SIGNAL_COUNT} entries`);
  }
  if (!publicSignals.every(isCanonicalFieldString)) throw new Error("publicSignals must be canonical decimal field elements");
  const p = proof as SnarkjsProof;
  const coord = (v: unknown) => typeof v === "string" && FQ_DEC.test(v);
  const ok =
    typeof p === "object" && p !== null &&
    Array.isArray(p.pi_a) && p.pi_a.length >= 2 && coord(p.pi_a[0]) && coord(p.pi_a[1]) &&
    Array.isArray(p.pi_c) && p.pi_c.length >= 2 && coord(p.pi_c[0]) && coord(p.pi_c[1]) &&
    Array.isArray(p.pi_b) && p.pi_b.length >= 2 &&
    [0, 1].every((i) => Array.isArray(p.pi_b[i]) && p.pi_b[i].length === 2 && p.pi_b[i].every(coord));
  if (!ok) throw new Error("proof is not a well-formed Groth16 proof");
  if (p.curve !== undefined && p.curve !== "bls12381") throw new Error("proof must be on bls12381");
  return {
    proof: { pi_a: [p.pi_a[0], p.pi_a[1], "1"], pi_b: [[...p.pi_b[0]], [...p.pi_b[1]], ["1", "0"]], pi_c: [p.pi_c[0], p.pi_c[1], "1"], protocol: "groth16", curve: "bls12381" },
    publicSignals: publicSignals as string[],
  };
}

// ---------------------------------------------------------------- contract errors

/** Extracts `Error(Contract, #N)` from Soroban / Stellar CLI / SDK error text. */
export function decodeContractError(text: string): { code: number; name: ContractErrorName | "Unknown" } | null {
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  if (!m) return null;
  const code = Number(m[1]);
  return { code, name: CONTRACT_ERRORS[code] ?? "Unknown" };
}
