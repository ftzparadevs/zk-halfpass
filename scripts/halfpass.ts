// HalfPass CLI: plays the issuer, the holder and the organizer around Caatinga.
//
//   npx tsx scripts/halfpass.ts issue                       demo holders + issuer tree + web assets
//   npx tsx scripts/halfpass.ts event <id> <YYYYMMDD> <name> register an event locally (cutoff derived)
//   npx tsx scripts/halfpass.ts input <holder> [eventId]     private inputs -> circuits/input.json
//   npx tsx scripts/halfpass.ts claim [--tamper] [--source alice] [--network testnet]
//   npx tsx scripts/halfpass.ts sync-web                     copy circuit + issuer data into public/
//
// Every claim attempt (accepted or rejected) is recorded in evidence/claims/.
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  CATEGORY,
  FR_MODULUS,
  SIGNAL,
  buildCircuitInput,
  buildLevels,
  decodeContractError,
  isValidDate,
  publishTree,
  seniorCutoff,
  type Category,
  type Credential,
  type EventInfo,
  type PublishedTree,
} from "../shared/halfpass.ts";
import { PROJECT_ROOT, loadPoseidon } from "./lib/poseidon.ts";

const P = (...p: string[]) => path.join(PROJECT_ROOT, ...p);
const readJson = <T>(f: string): T => JSON.parse(readFileSync(f, "utf8")) as T;
function writeJson(f: string, v: unknown) {
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(v, null, 2) + "\n");
}

const FILES = {
  tree: P("issuer/public/tree.json"), // public: published by the issuer
  events: P("issuer/public/events.json"), // public: events and their cutoffs
  registry: P("issuer/private/registry.json"), // issuer's private DB (gitignored)
  wallet: (name: string) => P("wallets", `${name}.json`), // holder devices (gitignored)
  input: P("circuits/input.json"),
  proof: P(".artifacts/zk/main/proof.json"),
  publicSignals: P(".artifacts/zk/main/public.json"),
};

// Fictional demo holders. Ages are as of the demo event (2026-12-10).
const DEMO_HOLDERS: { name: string; birthDate: number; category: Category; profile: string }[] = [
  { name: "ana", birthDate: 20040315, category: CATEGORY.STUDENT, profile: "student, 22" },
  { name: "joao", birthDate: 19580610, category: CATEGORY.GENERAL, profile: "senior, 68" },
  { name: "lucia", birthDate: 19661210, category: CATEGORY.GENERAL, profile: "turns 60 on event day" },
  { name: "maria", birthDate: 19900101, category: CATEGORY.GENERAL, profile: "36, not a student" },
  { name: "pedro", birthDate: 19661211, category: CATEGORY.GENERAL, profile: "turns 60 one day after the event" },
];

type Events = Record<string, EventInfo>;

async function cmdIssue() {
  const H = await loadPoseidon();
  const registry: { name: string; idCommitment: string; birthDate: number; category: Category }[] = [];
  rmSync(P("wallets"), { recursive: true, force: true });
  for (const [leafIndex, h] of DEMO_HOLDERS.entries()) {
    // 1. Holder, on their own device: random secret, only the commitment leaves.
    const secret = BigInt("0x" + randomBytes(31).toString("hex")); // 248 bits < r
    const idCommitment = await H.h1(secret);
    // 2. Issuer: checks documents off-chain, records attested data, assigns a leaf.
    registry.push({ name: h.name, idCommitment: String(idCommitment), birthDate: h.birthDate, category: h.category });
    // 3. Holder stores the credential returned by the issuer next to the secret.
    const cred: Credential = { secret: String(secret), birthDate: h.birthDate, category: h.category, leafIndex };
    writeJson(FILES.wallet(h.name), { holder: h.name, profile: h.profile, ...cred });
  }
  writeJson(FILES.registry, registry);
  const leaves = await Promise.all(
    registry.map((r) => H.h3(BigInt(r.idCommitment), BigInt(r.birthDate), BigInt(r.category)))
  );
  const tree = publishTree(await buildLevels(H.h2, leaves));
  writeJson(FILES.tree, tree);
  if (!existsSync(FILES.events)) {
    writeJson(FILES.events, { 1: { name: "Forró Caatinga — Recife", date: 20261210, cutoff: seniorCutoff(20261210) } });
  }
  console.log(`issued ${registry.length} credentials`);
  console.log(`root ${tree.root}`);
  syncWeb();
}

function cmdEvent(id: string, date: string, name: string) {
  const eventId = Number(id);
  const d = Number(date);
  if (!Number.isInteger(eventId) || eventId <= 0) throw new Error("event id must be a positive integer");
  if (!isValidDate(d)) throw new Error("date must be YYYYMMDD");
  const events = existsSync(FILES.events) ? readJson<Events>(FILES.events) : {};
  events[eventId] = { name, date: d, cutoff: seniorCutoff(d) };
  writeJson(FILES.events, events);
  console.log(`event ${eventId}: ${name} on ${d}, senior cutoff ${events[eventId].cutoff}`);
  syncWeb();
}

function cmdInput(holder: string, eventId: string) {
  if (!existsSync(FILES.wallet(holder))) throw new Error(`no wallet for "${holder}" (run issue first)`);
  const cred = readJson<Credential>(FILES.wallet(holder));
  const event = readJson<Events>(FILES.events)[eventId];
  if (!event) throw new Error(`unknown event ${eventId}`);
  const input = buildCircuitInput(readJson<PublishedTree>(FILES.tree), cred, Number(eventId), event);
  writeJson(FILES.input, input);
  console.log(`circuits/input.json ready: ${holder} @ event ${eventId} (${event.name})`);
}

async function cmdClaim(args: string[]) {
  const { invokeContract, loadConfig, readArtifacts } = await import("@caatinga/core");
  const { buildStellarVerifyProofArgs } = await import("@caatinga/zk");
  const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const source = opt("--source", process.env.CAATINGA_SOURCE ?? "alice");
  const network = opt("--network", "testnet");
  const proof = readJson<Parameters<typeof buildStellarVerifyProofArgs>[0]["proof"]>(FILES.proof);
  const publicSignals = readJson<string[]>(FILES.publicSignals);
  const tamper = args.includes("--tamper");
  if (tamper) {
    // Same proof, forged nullifier: a "fresh" ticket the proof never attested.
    publicSignals[SIGNAL.NULLIFIER] = String((BigInt(publicSignals[SIGNAL.NULLIFIER]) + 1n) % FR_MODULUS);
    console.log("tampering: nullifier += 1");
  }
  const cliArgs = buildStellarVerifyProofArgs({ proof, publicSignals, embedVk: true });
  const config = await loadConfig({ cwd: PROJECT_ROOT });
  const contractId = (await readArtifacts(PROJECT_ROOT)).networks[network]?.contracts.verifier?.contractId;
  const record: Record<string, unknown> = {
    at: new Date().toISOString(),
    network,
    contractId,
    tampered: tamper,
    publicSignals,
    proof,
  };
  try {
    // Numeric args must not go through identity-alias resolution (see friction log #1).
    const res = await invokeContract({ config, target: "verifier.claim", args: cliArgs, networkName: network, source, cwd: PROJECT_ROOT, resolveAliases: false });
    record.outcome = "accepted";
    record.nullifier = res.result?.trim().replace(/"/g, "");
    console.log(`✔ claim accepted: nullifier ${record.nullifier}`);
  } catch (e) {
    const err = e as { message?: string; cause?: { stderr?: string; message?: string } };
    const text = [err.message, err.cause?.stderr, err.cause?.message].join("\n");
    const decoded = decodeContractError(text);
    record.outcome = "rejected";
    record.error = decoded ?? text.slice(0, 2000);
    console.log(`✘ claim rejected by the contract: ${decoded ? `Error(Contract, #${decoded.code}) ${decoded.name}` : text}`);
    process.exitCode = 1;
  }
  const file = P("evidence/claims", `${String(record.at).replace(/[:.]/g, "-")}-${record.outcome}.json`);
  writeJson(file, record);
  console.log(`recorded ${path.relative(PROJECT_ROOT, file)}`);
}

/** Static assets for the web app (public/ is served as-is by Vite, in dev and in builds). */
function syncWeb() {
  const copy = (from: string, to: string) => {
    if (!existsSync(from)) return;
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to);
  };
  copy(P(".artifacts/zk/main/main_js/main.wasm"), P("public/zk/main.wasm"));
  copy(P(".artifacts/zk/main/circuit_final.zkey"), P("public/zk/circuit_final.zkey"));
  copy(P(".artifacts/zk/main/verification_key.json"), P("public/zk/verification_key.json"));
  copy(FILES.tree, P("public/issuer/tree.json"));
  copy(FILES.events, P("public/issuer/events.json"));
  // Demo wallets are served for the testnet demo only (gitignored, never deploy them).
  for (const h of DEMO_HOLDERS) copy(FILES.wallet(h.name), P("public/demo-wallets", `${h.name}.json`));
  if (existsSync(P("wallets"))) writeJson(P("public/demo-wallets/index.json"), DEMO_HOLDERS.map(({ name, profile }) => ({ name, profile })));
  console.log("web assets synced to public/");
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  switch (cmd) {
    case "issue":
      await cmdIssue();
      break;
    case "event":
      cmdEvent(rest[0], rest[1], rest.slice(2).join(" ") || `Event ${rest[0]}`);
      break;
    case "input":
      cmdInput(rest[0], rest[1] ?? "1");
      break;
    case "claim":
      await cmdClaim(rest);
      break;
    case "sync-web":
      syncWeb();
      break;
    default:
      console.log("usage: issue | event <id> <YYYYMMDD> <name> | input <holder> [eventId] | claim [--tamper] [--source id] [--network n] | sync-web");
      process.exitCode = cmd ? 1 : 0;
  }
} catch (e) {
  console.error(`error: ${(e as Error).message}`);
  process.exitCode = 1;
}
