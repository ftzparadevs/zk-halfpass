// HalfPass relayer, Stellar side. Everything about the contract comes from
// Caatinga: the network from caatinga.config.ts, the contract ID from
// caatinga.artifacts.json (never hardcoded, so `ctg upgrade` / redeploys are
// picked up on restart) and the typed client from `ctg generate` bindings.
//
//   RELAYER_IDENTITY=alice npm run relayer      key read from the Stellar CLI keystore
//   RELAYER_SECRET=S...   npm run relayer      or from the environment (never commit it)
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadConfig, readArtifacts } from "@caatinga/core";
import { buildVerifyProofBindingArgs, type SnarkjsVk } from "@caatinga/zk/browser";
import { Keypair, rpc, scValToNative } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client } from "../src/bindings/verifier/src/index.ts";
import type { EventInfo, SnarkjsProof } from "../shared/halfpass.ts";
import { createRelayer, type Chain } from "./app.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "127.0.0.1";

function relayerKeypair(): Keypair {
  if (process.env.RELAYER_SECRET) return Keypair.fromSecret(process.env.RELAYER_SECRET.trim());
  const identity = process.env.RELAYER_IDENTITY ?? "alice";
  const secret = execFileSync("stellar", ["keys", "show", identity], { encoding: "utf8" }).trim();
  return Keypair.fromSecret(secret);
}

export async function createStellarChain(): Promise<Chain & { contractId: string; network: string; relayer: string }> {
  const config = await loadConfig({ cwd: ROOT });
  const network = process.env.HALFPASS_NETWORK ?? config.defaultNetwork ?? "testnet";
  const net = config.networks[network];
  if (!net) throw new Error(`network "${network}" is not in caatinga.config.ts`);
  const deployed = (await readArtifacts(ROOT)).networks[network]?.contracts.verifier;
  if (!deployed?.contractId) throw new Error(`verifier is not deployed on ${network}: run ctg deploy verifier`);
  const contractId = deployed.contractId;

  const kp = relayerKeypair();
  const { signTransaction } = basicNodeSigner(kp, net.networkPassphrase);
  const client = new Client({
    contractId,
    rpcUrl: net.rpcUrl,
    networkPassphrase: net.networkPassphrase,
    publicKey: kp.publicKey(),
    signTransaction,
  });
  const server = new rpc.Server(net.rpcUrl);
  const vk = JSON.parse(readFileSync(path.join(ROOT, ".artifacts/zk/main/verification_key.json"), "utf8")) as SnarkjsVk;

  const args = (proof: SnarkjsProof, publicSignals: string[]) => {
    const a = buildVerifyProofBindingArgs({ proof: proof as never, vk, publicSignals });
    return { proof: a.proof, pub_signals: publicSignals.map((s) => BigInt(s)) } as Parameters<Client["claim"]>[0];
  };

  const simulationError = (tx: { simulation?: unknown }) => {
    const sim = tx.simulation as rpc.Api.SimulateTransactionResponse | undefined;
    return sim && rpc.Api.isSimulationError(sim) ? sim.error : undefined;
  };

  type ClaimRow = { eventId: number; nullifier: string; root: string | null; ledger: number; at: string; txHash: string };
  let claimsCache: { at: number; rows: ClaimRow[] } | undefined;
  // Claims this relayer just confirmed, shown before the RPC event index catches up.
  const confirmed = new Map<string, ClaimRow>();

  return {
    contractId,
    network,
    relayer: kp.publicKey(),

    async simulateClaim(proof, publicSignals) {
      try {
        const tx = await client.claim(args(proof, publicSignals));
        const err = simulationError(tx);
        return err ? { ok: false, error: err } : { ok: true };
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        // Contract errors surface as a thrown simulation failure in some SDK paths.
        if (/Error\(Contract, #\d+\)/.test(msg)) return { ok: false, error: msg };
        throw e;
      }
    },

    async submitClaim(proof, publicSignals) {
      const tx = await client.claim(args(proof, publicSignals));
      const err = simulationError(tx);
      if (err) throw new Error(err);
      const sent = await tx.signAndSend();
      const final = sent.getTransactionResponse;
      if (final && final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
        throw new Error(`transaction ${final.status}`);
      }
      const txHash = sent.sendTransactionResponse?.hash ?? "";
      const ledger = final && "ledger" in final ? final.ledger : undefined;
      confirmed.set(publicSignals[0], {
        eventId: Number(publicSignals[2]),
        nullifier: publicSignals[0],
        root: publicSignals[1],
        ledger: ledger ?? 0,
        at: new Date().toISOString(),
        txHash,
      });
      return { txHash, ledger };
    },

    async state() {
      const events = JSON.parse(readFileSync(path.join(ROOT, "issuer/public/events.json"), "utf8")) as Record<string, EventInfo>;
      const [version, root] = await Promise.all([client.version(), client.root()]);
      const list = await Promise.all(
        Object.entries(events).map(async ([id, e]) => {
          const [onchain, claims] = await Promise.all([client.event_cutoff({ event_id: Number(id) }), client.claims({ event_id: Number(id) })]);
          return { id: Number(id), ...e, onchainCutoff: onchain.result ?? null, claims: claims.result };
        })
      );
      return {
        network,
        contractId,
        wasmHash: deployed.wasmHash,
        relayer: kp.publicKey(),
        version: version.result,
        root: root.result === null || root.result === undefined ? null : String(root.result),
        events: list,
      };
    },

    /** Public claim registry rebuilt from the contract's `claimed` events. */
    async claims() {
      const merge = (rows: ClaimRow[]) => {
        const seen = new Set(rows.map((r) => r.nullifier));
        for (const n of seen) confirmed.delete(n); // indexed now
        const pending = [...confirmed.values()].reverse();
        return { contractId, network, claims: [...pending, ...rows] };
      };
      if (claimsCache && Date.now() - claimsCache.at < 10_000) return merge(claimsCache.rows);
      const latest = await server.getLatestLedger();
      // RPC keeps a bounded event window (about 7 days on testnet).
      const startLedger = Math.max(latest.sequence - 110_000, 1);
      const out: ClaimRow[] = [];
      const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [contractId] }];
      // RPC scans ~10k ledgers per call; the cursor's high 32 bits are the ledger
      // it reached, so keep paging until it catches up with the chain tip.
      let cursor: string | undefined;
      for (let page = 0; page < 30; page++) {
        const res = await server.getEvents(cursor ? { cursor, filters, limit: 200 } : { startLedger, filters, limit: 200 });
        for (const ev of res.events) {
          const topics = ev.topic.map((t) => scValToNative(t));
          if (topics[0] !== "claimed") continue;
          const value = scValToNative(ev.value) as { nullifier: bigint; root?: bigint };
          out.push({
            eventId: Number(topics[1]),
            nullifier: String(value.nullifier),
            root: value.root === undefined ? null : String(value.root),
            ledger: ev.ledger,
            at: ev.ledgerClosedAt,
            txHash: ev.txHash,
          });
        }
        if (!res.cursor || res.cursor === cursor) break;
        cursor = res.cursor;
        const reached = Number(BigInt(cursor.split("-")[0]) >> 32n);
        if (reached >= latest.sequence && res.events.length < 200) break;
      }
      claimsCache = { at: Date.now(), rows: out.reverse() };
      return merge(claimsCache.rows);
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const chain = await createStellarChain();
  const handle = createRelayer({ chain });
  createServer((req, res) => void handle(req, res)).listen(PORT, HOST, () => {
    console.log(JSON.stringify({ level: "info", event: "relayer_started", url: `http://${HOST}:${PORT}`, network: chain.network, contractId: chain.contractId, relayer: chain.relayer }));
  });
}
