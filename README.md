# HalfPass

**Anonymous half-price tickets on Stellar.** Prove you are entitled to a discount without
revealing who you are, how old you are or where you study. Groth16 zero-knowledge proofs
(BLS12-381) verified by a Soroban contract, built, deployed and upgraded with
[Caatinga](https://caatinga.xyz).

> Caatinga Bounties · **Zero-Knowledge & Privacy** track

<p align="center"><img src="docs/screenshot.jpg" alt="HalfPass web app: in-browser proof, on-chain claim and public claim registry" width="900"></p>

## The problem

In Brazil, *meia-entrada* (half-price entry to concerts, cinema, theatre and sports) is a legal
right for students (Law 12.933/2013) and for people aged 60+ (Elderly Statute). To use it today
you show an ID at the door, which reveals your name, tax number (CPF), birth date and school,
millions of times a year, to anyone selling tickets.

HalfPass replaces the ID check with a proof of a single fact: *"I hold a credential from a
trusted issuer, and I am a student or I am 60+ on the event day."* The contract learns nothing
else, and each credential can be used **once per event**. Claims for different events cannot be
linked to each other, even by the issuer.

## Live on testnet

| | |
| --- | --- |
| Contract (verifier + app), **v2** after `ctg upgrade` | [`CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ`](https://stellar.expert/explorer/testnet/contract/CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ) |
| Claim with a proof generated **in the browser** | [`2ae299c7…`](https://stellar.expert/explorer/testnet/tx/2ae299c74ea40871867ae7df99f605cd2cab81f566847a6dce910f3060d092ac) |
| In-place upgrade v1 → v2 (same contract ID, state kept) | [`d39b9432…`](https://stellar.expert/explorer/testnet/tx/d39b9432610ca7abb0402baaeda7592887d8845857439b96685b64c71dfa3177) |
| Fresh deployment from a clean clone (`scripts/demo.sh`) | [`CA5B2NQB…JU2X`](https://stellar.expert/explorer/testnet/contract/CA5B2NQBOMGLMPXETVCOT7BAHE7N6LW4UE5ZETTSLYQUJW5COZLFJU2X) |
| Every transaction, accepted and rejected | [`evidence/README.md`](evidence/README.md) |
| Demo video | _add link_ |

| Metric | Value |
| --- | --- |
| Circuit | 2,757 constraints · 4 public signals · Merkle depth 8 |
| Proof generation in the browser | ~0.6 s (Groth16, BLS12-381, snarkjs) |
| On-chain `claim` cost | 51.3M CPU instructions · 352 KB memory (contract test) · `ctg estimate verify`: 13.7% of the CPU limit |
| Tests | **64**: 23 contract (Rust) + 21 circuit + 10 core + 10 relayer (TypeScript) |

## Bounty requirements

| Requirement | Where |
| --- | --- |
| Use Caatinga's ZK workflow (`ctg zk init`, `ctg zk build`) | Scaffolded with `ctg zk init`. `ctg zk build main --embed-vk`, `ctg zk prove`, `ctg zk invoke`, `ctg estimate verify`, `ctg build`, `ctg deploy`, `ctg upgrade`, `ctg invoke/read`, `ctg status`, `ctg doctor` ([`scripts/demo.sh`](scripts/demo.sh)) |
| Original circuit, not the template example | [`circuits/main.circom`](circuits/main.circom): Merkle membership + an eligibility OR-gate (student OR age ≥ 60) + a per-event nullifier + range checks |
| Proof verifier deployed to testnet using Caatinga | `ctg deploy verifier`, later `ctg upgrade verifier`. The contract ID lives in [`caatinga.artifacts.json`](caatinga.artifacts.json) |
| Valid proof accepted, invalid proof rejected on-chain | Accepted: 11 `claim` txs (8 on the main contract, 3 on the clean-clone deployment). Rejected by the deployed contract: `#7 InvalidProof` (forged signal), `#6 AlreadyClaimed` (replay), `#5 WrongCutoff`, plus ineligible holders who cannot even prove ([`evidence/`](evidence/README.md)) |
| Threat model: what the proof guarantees and its limits | [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) |
| Repo with circuit, verifier contract and proof-generation scripts | [`circuits/`](circuits/), [`contracts/verifier/`](contracts/verifier/src/lib.rs), [`scripts/halfpass.ts`](scripts/halfpass.ts), in-browser prover [`src/lib/prover.ts`](src/lib/prover.ts) |
| Reproducible deployment instructions | [Run it](#run-it). Verified from a clean `git clone` ([log](evidence/clean-clone-demo.log)) |
| Automated test demonstrating invalid-proof rejection | Contract: `invalid_proof_rejected_forged_nullifier`, `invalid_proof_rejected_swapped_proof`, `rejected_claim_leaves_no_state`. Circuit: `every single public signal is bound by the proof`, `tampered proof points are rejected`. CI: [`.github/workflows/ci.yml`](.github/workflows/ci.yml) |
| Demo video (≤ 3 min) | _link_ · script in [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md) |
| Caatinga friction log | [`docs/FRICTION_LOG.md`](docs/FRICTION_LOG.md): 15 entries (3 that blocked us), plus what worked well |

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant H as Holder (browser)
    participant I as Issuer (student union / city hall)
    participant R as Relayer
    participant C as Soroban contract
    H->>H: secret ← random (never leaves the device)
    H->>I: idCommitment = Poseidon(secret) + documents
    I->>I: leaf = Poseidon(idCommitment, birthDate, category)
    I->>C: set_root(root)                                [admin]
    Note over C: create_event(id, cutoff = date − 60y)  [admin]
    H->>H: prove: leaf ∈ tree(root) ∧ (student ∨ birthDate ≤ cutoff)<br/>nullifier = Poseidon(secret, eventId)
    H->>R: proof + [nullifier, root, eventId, cutoff]
    R->>C: simulate claim (free): reject early with the contract's own error
    R->>C: claim(proof, signals), signed and paid by the relayer
    C->>C: root = stored? event exists? cutoff = stored?<br/>nullifier unused? Groth16 pairing check (embedded VK)
    C-->>H: Claimed(event_id, nullifier, root), or Error #3–#8
```

**Circuit** ([`circuits/main.circom`](circuits/main.circom)):

- `idCommitment = Poseidon(secret)`: the issuer only ever sees this, so it cannot link claims to people;
- `leaf = Poseidon(idCommitment, birthDate, category)` is in the issuer's tree (depth 8, boolean path bits);
- `category == student OR birthDate <= cutoff`, using a 32-bit range-checked comparator (exactly 60 counts);
- `nullifier = Poseidon(secret, eventId)`: one claim per person per event, unlinkable across events;
- public signals: `[nullifier, root, eventId, cutoff]`. Every one is pinned by the contract.

**Contract** ([`contracts/verifier/src/lib.rs`](contracts/verifier/src/lib.rs)) keeps Caatinga's
verifier entrypoints (`verify_proof`, `verify_proof_embedded`, `upgrade`) and adds the
application:

| Function | |
| --- | --- |
| `set_root(root)` · `create_event(id, cutoff)` | admin only, emit `RootUpdated` / `EventCreated` |
| `claim(proof, pub_signals) → nullifier` | checks the signal count, then the root, event, cutoff and spent nullifier, then runs the pairing check with **only** the VK compiled into the WASM; burns the nullifier, increments the counter, emits `Claimed` |
| `is_claimed(nullifier)` · `claims(event_id)` · `event_cutoff(id)` · `root()` · `version()` | reads |

| Error | Meaning |
| --- | --- |
| `#3 UnknownEvent` | event not registered |
| `#4 WrongRoot` | proof built against a revoked or foreign issuer tree |
| `#5 WrongCutoff` | the prover tried to choose its own age threshold |
| `#6 AlreadyClaimed` | nullifier already spent (replay) |
| `#7 InvalidProof` | pairing check failed (forged or mismatched proof) |
| `#8 WrongSignalCount` | malformed call |

**Relayer** ([`relayer/`](relayer/)): holders need no Stellar account, so their wallet is never
linked to a claim. It reads the contract ID from Caatinga's artifacts and calls the contract
through the **bindings generated by `ctg generate`**. It simulates first (free) and only submits
what the contract would accept. It validates input, caps body size, rate-limits per IP, locks
per nullifier and retries transient RPC errors. It also serves the **public claim registry**,
rebuilt from the contract's `claimed` events. The relayer cannot alter a proof.

**Web app** ([`src/`](src/)): the holder loads a credential file, picks an event, generates the
proof **in the browser** and verifies it locally with the contract's VK. The app shows exactly
what becomes public and submits through the relayer. It reads contract state through
`@caatinga/client` with no wallet. An "attack demo" toggle forges a signal so you can watch the
contract reject it.

## Run it

Prerequisites: Node 20+, [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 23+,
rustup (the repo pins Rust 1.91.1 + `wasm32v1-none` via `rust-toolchain.toml`) and a funded
testnet identity:

```bash
stellar keys generate alice && stellar keys fund alice --network testnet
```

```bash
npm ci
npm test                             # 64 tests: contract (Rust) + circuit, core, relayer (TS)
SOURCE=alice bash scripts/demo.sh    # fresh deploy + full scenario on testnet (about 3 min)
```

The web app, after `demo.sh` (or against the live contract, if you have its holder wallets):

```bash
npm run relayer      # terminal 1: http://127.0.0.1:8787 (RELAYER_IDENTITY=alice by default)
npm run dev          # terminal 2: http://localhost:5173
```

`scripts/demo.sh` runs every step with Caatinga. Nothing is copied by hand:

```bash
npx ctg doctor --network testnet --source alice             # protocol pre-flight
npm run halfpass -- issue                                   # holders + issuer tree
npx ctg zk build main --embed-vk                            # circom + dev ceremony + src/vk.rs
npx ctg estimate verify main --network testnet
npx ctg build verifier
npx ctg deploy verifier --network testnet --source alice --force
npx ctg invoke verifier.set_root     --network testnet --source alice --no-resolve-aliases -- --root <root>
npx ctg invoke verifier.create_event --network testnet --source alice --no-resolve-aliases -- --event_id 1 --cutoff 19661210
npm run halfpass -- input ana 1                             # private inputs → circuits/input.json
npx ctg zk prove main
npx ctg zk invoke main --embed-vk --network testnet --source alice
npm run halfpass -- claim --source alice                    # ✔ accepted
npm run halfpass -- claim --source alice                    # ✘ #6 AlreadyClaimed
npm run halfpass -- claim --tamper --source alice           # ✘ #7 InvalidProof
npx ctg status --network testnet
```

Lifecycle (how v2 was shipped, same contract ID):

```bash
npx ctg zk build main --embed-vk && npx ctg build verifier
npx ctg upgrade verifier --network testnet --source alice --generate --sync-env
```

Demo holders for event 1 (10 Dec 2026, seniors must be born on or before 10 Dec 1966):

| Holder | Profile | Result |
| --- | --- | --- |
| ana | student, 22 | ✔ claim accepted |
| joao | 68 | ✔ claim accepted |
| lucia | born 10 Dec 1966, turns 60 on the event day | ✔ claim accepted (boundary) |
| maria | 36, not a student | ✘ cannot produce a proof |
| pedro | born 11 Dec 1966, turns 60 the day after | ✘ cannot produce a proof (boundary) |

> `demo.sh` and `ctg zk build` re-run the dev ceremony, so the contract test fixtures no longer
> match the new VK. Run `bash scripts/make-fixtures.sh` to regenerate them.

## Tests

| Suite | # | Highlights |
| --- | --- | --- |
| `contracts/verifier/src/test.rs` | 23 | real proofs as fixtures; forged signal, swapped proof, replay, non-canonical `nullifier + r` replay, rotated root, pinned cutoff, unknown event, signal count, admin auth, events, counters, no state written on rejection, CPU/memory budget |
| `test/circuit.test.ts` | 21 | witness and proof for each eligible profile; each attack asserts **the exact constraint line** it trips (membership, eligibility, range check, booleanity); every public signal is bound; stale `vk.rs` detection |
| `test/core.test.ts` | 10 | dates and leap years, cutoff math, field bounds, Merkle paths with real Poseidon, payload validation, error decoding |
| `test/relayer.test.ts` | 10 | 400/413/429/409/422/502 paths, no fee spent on rejections, retries on transient RPC errors only, per-nullifier lock |

## Security

Read [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md). In short:

- **Dev trusted setup.** This is a testnet demo; production needs an MPC ceremony
  (`ctg zk import-ceremony`). Caatinga already blocks mainnet with dev artifacts.
- **Poseidon constants** come from circomlib (generated for BN254) and are used over the BLS12-381
  field. `x⁵` is a permutation there (`gcd(5, r−1) = 1`, checked), but this is not a
  standardized parameter set, so regenerate the constants before production.
- **The issuer is trusted** to attest truthfully. Rotating the root revokes credentials.
- **No secrets in the repo.** Holder wallets (`wallets/`) and the issuer registry
  (`issuer/private/`) are gitignored. Stellar keys live in the Stellar CLI keystore and are
  referenced by alias (`--source alice`, `RELAYER_IDENTITY`).

## Repository map

```
circuits/main.circom              the HalfPass circuit         circuits/lib/  vendored circomlib (GPL-3.0)
contracts/verifier/src/lib.rs     verifier + claim logic        src/vk.rs ← generated by ctg zk build --embed-vk
contracts/verifier/src/test.rs    23 contract tests             fixtures/  real proofs
shared/halfpass.ts                single source of truth: signal layout, Merkle, inputs, validation, error codes
scripts/halfpass.ts               issuer / holder / claim CLI   scripts/lib/poseidon.ts  BLS12-381 Poseidon via circom
scripts/demo.sh                   clean, reproducible testnet run
relayer/                          app.ts (HTTP, tested) + server.ts (Stellar via generated bindings)
src/                              React web app: in-browser prover, claim flow, public registry
test/                             circuit, core and relayer tests
caatinga.config.ts                Caatinga config (verifier + zk circuit)
caatinga.artifacts.json           deployed contract ID, WASM hash, history (written by ctg)
.artifacts/zk/main/               zkey, verification key, circuit wasm (needed to prove)
docs/                             THREAT_MODEL · FRICTION_LOG · VIDEO_SCRIPT
evidence/                         every testnet tx, upgrade before/after, clean-clone log, claim records
```

## License

GPL-3.0 (see [`LICENSE`](LICENSE)), because the circuit includes circomlib (GPL-3.0).
