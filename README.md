<div align="center">

# ½ HalfPass

### Anonymous half-price tickets on Stellar

Prove you are entitled to a discount **without revealing who you are, how old you are or where
you study.** The proof is made in your browser in ~0.6 s and verified on-chain by a Soroban
contract, once per person per event.

[![CI](https://github.com/ftzparadevs/zk-halfpass/actions/workflows/ci.yml/badge.svg)](https://github.com/ftzparadevs/zk-halfpass/actions/workflows/ci.yml)
![tests](https://img.shields.io/badge/tests-93%20passing-3ddc97)
![proof](https://img.shields.io/badge/Groth16-BLS12--381-f5a524)
![network](https://img.shields.io/badge/Stellar-testnet-7aa2f7)
![built with](https://img.shields.io/badge/built%20with-Caatinga-e07a5f)
![license](https://img.shields.io/badge/license-GPL--3.0-lightgrey)

**Caatinga Bounties · Zero-Knowledge & Privacy track**

[Live contract](https://stellar.expert/explorer/testnet/contract/CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ) ·
[Demo video](#demo) ·
[Run it](#quickstart) ·
[Architecture](docs/ARCHITECTURE.md) ·
[Threat model](docs/THREAT_MODEL.md) ·
[Testing](docs/TESTING.md) ·
[Friction log](docs/FRICTION_LOG.md)

<img src="docs/screenshot-ticket.png" alt="HalfPass: a proof made in the browser and the live paper ticket, stamped MEIA once the Soroban contract accepted the claim" width="920">

</div>

---

## Why

In Brazil, *meia-entrada* (half-price entry to concerts, cinema, theatre and sports) is a legal
right:

- for **students** (Law 12.933/2013);
- for **people aged 60+** (the Elderly Statute).

To use it, you show an ID at the door. The seller sees your name, your tax number (CPF), your
birth date and your school, millions of times a year.

HalfPass replaces that check with a single fact:

> *"A trusted issuer vouches for me, and I am a student or I am 60+ on the day of this event."*

The contract learns nothing else. Each credential works **once per event**, and claims for
different events **cannot be linked**, even by the issuer.

## Highlights

| | |
| --- | --- |
| 🔐 **Private by construction** | The secret, birth date and category never leave the browser. An E2E test inspects every network request to check this. |
| ⛓️ **On-chain verification** | Groth16 over BLS12-381, verified by Soroban with the verification key **compiled into the WASM** (`ctg zk build --embed-vk`). |
| 🎟️ **One ticket per person per event** | A per-event nullifier is burned on claim. It is canonical mod *r*, so `n + r` replays are caught. |
| 🧾 **No wallet needed** | A relayer pays the fee, so the holder's account never appears. It simulates first, so rejected claims cost nothing, and it cannot alter a proof. |
| 🧪 **93 automated tests** | Contract, circuit (exact constraint lines), a 384-case circuit-vs-spec differential, relayer, UI and Chrome E2E. |
| 🛠️ **Full Caatinga lifecycle** | `zk init → zk build → estimate → build → deploy → invoke → zk prove/invoke → upgrade → status`, reproducible from a clean clone. |

## Demo

> 🎬 **Video (≤ 3 min):** [youtu.be/ATj4YBJxeeE](https://youtu.be/ATj4YBJxeeE) (2:40). Script in [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md).

What you will see:

1. A holder loads a credential, and the proof is generated in the browser.
2. A **forged** claim is rejected on-chain with `#7 InvalidProof`.
3. The honest claim is **accepted**, and an anonymous ticket appears in the public registry.
4. A replay is rejected with `#6 AlreadyClaimed`.
5. An ineligible holder cannot even build a proof.

## Live on testnet

| | |
| --- | --- |
| Contract, **v3** after `ctg upgrade` (key from a [Stellar-beacon ceremony](docs/CEREMONY.md)) | [`CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ`](https://stellar.expert/explorer/testnet/contract/CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ) |
| Claim with a proof made in the browser | [`473d4392…`](https://stellar.expert/explorer/testnet/tx/473d4392978d9106a456ceccd338e8ccca4cd2a40d4b58b8a4db590f3fe4f2d3) (sent right after a forged attempt that was rejected with `#7`) |
| In-place upgrade v1 → v2 (same ID, state kept) | [`d39b9432…`](https://stellar.expert/explorer/testnet/tx/d39b9432610ca7abb0402baaeda7592887d8845857439b96685b64c71dfa3177) |
| In-place upgrade v2 → v3: ceremony key | [`9b671069…`](https://stellar.expert/explorer/testnet/tx/9b6710696c42e85a72f7c2b8b55515bb345927c5ca0b0b06ff99c321de6dda53) |
| Claim accepted by v3 (after a forged attempt rejected with `#7`; the replay was then rejected with `#6`) | [`51f8aef1…`](https://stellar.expert/explorer/testnet/tx/51f8aef1f69eb2d9f656ed434e336bcf472081063a6662648a6e19fb282c0d53) |
| Fresh deployment from a clean clone (ceremony key) | [`CBKUWUOU…7LHV`](https://stellar.expert/explorer/testnet/contract/CBKUWUOUD56ILTPJEOWV5O6G47X7YUJ6OAR573MJJ64ARVDCTCE47LHV) ([log](evidence/clean-clone-demo.log)) |
| Every transaction, accepted and rejected | [`evidence/README.md`](evidence/README.md) |

| Metric | Value |
| --- | --- |
| Circuit | 2,757 constraints · 4 public signals · Merkle depth 8 (256 credentials per tree) |
| Proof in the browser | ~0.6 s to prove, ~15 ms to verify locally (snarkjs 0.7.5, Chrome) |
| On-chain `claim` | 51.3M CPU instructions · 352 KB memory · `ctg estimate verify`: 13.7% of the CPU limit |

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

| Layer | What it guarantees |
| --- | --- |
| **Circuit** ([`main.circom`](circuits/main.circom)) | The credential is in the issuer's tree. The holder is a student **or** `birthDate ≤ cutoff` (32-bit range checked, so exactly 60 counts). `nullifier = Poseidon(secret, eventId)`. |
| **Contract** ([`lib.rs`](contracts/verifier/src/lib.rs)) | It pins `root` and `cutoff` (the prover cannot choose them), burns the nullifier, counts claims per event and emits `Claimed`. It uses only the embedded VK. |
| **Relayer** ([`relayer/`](relayer/)) | It pays fees and unlinks the holder's wallet. It validates input, rate-limits, takes a per-nullifier lock and simulates before submitting. It uses the bindings from `ctg generate`. |
| **Web app** ([`src/`](src/)) | It proves locally, verifies with the contract's VK, shows exactly what becomes public, and reads the contract with no wallet via `@caatinga/client`. |

Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · relayer endpoints:
[`docs/API.md`](docs/API.md) · interface design: [`docs/DESIGN.md`](docs/DESIGN.md) · full page: [`docs/screenshot.png`](docs/screenshot.png).

| Error | Meaning |
| --- | --- |
| `#3 UnknownEvent` | the event is not registered |
| `#4 WrongRoot` | the proof was built against a revoked or foreign issuer tree |
| `#5 WrongCutoff` | the prover tried to choose its own age threshold |
| `#6 AlreadyClaimed` | the nullifier is already spent (replay) |
| `#7 InvalidProof` | the pairing check failed (forged or mismatched proof) |
| `#8 WrongSignalCount` | malformed call |

## Quickstart

**Prerequisites:**

- Node 20+;
- [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 23+;
- rustup (Rust 1.91.1 and `wasm32v1-none` are pinned in `rust-toolchain.toml`);
- a funded testnet identity: `stellar keys generate alice && stellar keys fund alice --network testnet`.

```bash
git clone https://github.com/ftzparadevs/zk-halfpass && cd zk-halfpass
npm ci
npm test                             # 84 tests: contract (Rust) + circuit, property, core, relayer, UI (TS)
SOURCE=alice bash scripts/demo.sh    # fresh deploy + full accept/reject scenario on testnet (~3 min)
npm run test:e2e                     # 9 Chrome end-to-end tests (desktop + 360 px phone)
```

Then open the app:

```bash
npm run relayer      # terminal 1 → http://127.0.0.1:8787  (RELAYER_IDENTITY=alice by default)
npm run dev          # terminal 2 → http://localhost:5173
```

<details>
<summary><b>Every Caatinga step in <code>scripts/demo.sh</code></b> (no manual copying of IDs or keys)</summary>

```bash
npx ctg doctor --network testnet --source alice             # protocol pre-flight
npm run halfpass -- issue                                   # demo holders + issuer tree
npx ctg zk build main --embed-vk                            # circom + imported ceremony + src/vk.rs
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

Shipping a new version on the same contract ID (how v2 and v3 were released):

```bash
npx ctg zk build main --embed-vk && npx ctg build verifier
npx ctg upgrade verifier --network testnet --source alice --generate --sync-env
```

Adding an event: `npm run halfpass -- event 5 20270201 "Name"`, then
`npx ctg invoke verifier.create_event … -- --event_id 5 --cutoff <printed cutoff>`.

</details>

Demo holders for event 1 (10 Dec 2026; seniors must be born on or before 10 Dec 1966):

| Holder | Profile | Result |
| --- | --- | --- |
| ana | student, 22 | ✔ accepted |
| joao | 68 | ✔ accepted |
| lucia | born 10 Dec 1966, 60 on the event day | ✔ accepted (boundary) |
| maria | 36, not a student | ✘ cannot produce a proof |
| pedro | born 11 Dec 1966, 60 the day after | ✘ cannot produce a proof (boundary); ✔ for event 3 |

## Bounty requirements

| Requirement | Where |
| --- | --- |
| Use Caatinga's ZK workflow (`ctg zk init`, `ctg zk build`) | Scaffolded with `ctg zk init`. Uses `zk build --embed-vk`, `zk prove`, `zk invoke`, `estimate verify`, `build`, `deploy`, `upgrade`, `invoke`/`read`, `generate`, `status`, `doctor` ([`scripts/demo.sh`](scripts/demo.sh)) |
| Original circuit | [`circuits/main.circom`](circuits/main.circom): Merkle membership + an eligibility OR-gate + a per-event nullifier + range checks |
| Verifier deployed to testnet with Caatinga | `ctg deploy verifier`, then `ctg upgrade verifier`. The ID is in [`caatinga.artifacts.json`](caatinga.artifacts.json) |
| Valid proof accepted, invalid proof rejected on-chain | 21 accepted `claim` txs, the latest under the v3 ceremony key. The deployed contract rejected `#7`, `#6` and `#5` ([`evidence/`](evidence/README.md)) |
| Threat model | [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) |
| Repo with circuit, verifier and proof scripts | [`circuits/`](circuits/), [`contracts/verifier/`](contracts/verifier/src/lib.rs), [`scripts/halfpass.ts`](scripts/halfpass.ts), [`src/lib/prover.ts`](src/lib/prover.ts) |
| Reproducible deployment instructions | [Quickstart](#quickstart), verified from a clean clone ([log](evidence/clean-clone-demo.log)) |
| Automated invalid-proof test | 10 tests across the contract, circuit and E2E layers, listed in [`docs/TESTING.md`](docs/TESTING.md#invalid-proof-rejection-bounty-requirement). They run in CI |
| Demo video ≤ 3 min | [Demo](#demo) · [YouTube](https://youtu.be/ATj4YBJxeeE) |
| Trusted setup (beyond the rules) | Two-phase ceremony with pre-announced Stellar ledger beacons, imported and checked with `ctg zk import-ceremony` / `verify-ceremony` ([`docs/CEREMONY.md`](docs/CEREMONY.md)) |
| Caatinga friction log | [`docs/FRICTION_LOG.md`](docs/FRICTION_LOG.md): 16 entries (3 blocking) and what worked well |

## Tests

| Suite | # | Highlights |
| --- | --- | --- |
| Contract · `test.rs` | 31 | real proofs; each signal checked by the right layer; mixed proof points; replay incl. `n + r`; root rotation; TTL; `u32` bounds; no state on rejection; CPU budget |
| Circuit · `circuit.test.ts` | 21 | every attack asserts **the exact constraint line** it breaks; every public signal bound; stale-VK detection |
| Differential · `property.test.ts` | 4 | 384 seeded random cases around the 60th birthday: circuit ⇔ spec |
| Core · `core.test.ts` | 10 | dates and leap years, cutoff math, field bounds, Merkle with real Poseidon |
| Relayer · `relayer.test.ts` | 10 | 400/409/413/422/429/502, no fee on rejections, retries, nullifier lock |
| UI logic · `ui.test.ts` | 8 | hostile credential files, error copy, ticket codes, relayer client |
| **E2E · `claim.spec.ts`** | 9 | real Chrome (desktop + 360 px phone): in-page proof, attack → `#7`, replay → `#6`, age boundary, **no personal data in any request** |

Full breakdown: [`docs/TESTING.md`](docs/TESTING.md).

## Why this design

| Choice | Why | Trade-off, and the way out |
| --- | --- | --- |
| **Groth16 on BLS12-381** | The smallest proof and the cheapest check: one pairing equation on Soroban's native BLS12-381 host functions (13.7% of the CPU limit). snarkjs proves it in the browser in about 0.6 s. | It needs a per-circuit trusted setup. Ours is a [ceremony sealed by Stellar ledger beacons](docs/CEREMONY.md), and it is open to more contributors. |
| **VK compiled into the WASM** (`--embed-vk`) | A caller cannot supply their own key. Changing the key takes an admin `ctg upgrade`, and that is visible on-chain. | A new key means an upgrade. With Caatinga that is one command, and the contract ID is kept (v1 → v2 → v3). |
| **Issuer Merkle tree, root pinned in the contract** | The holder proves membership without saying which leaf. Rotating the root revokes everyone at once, and spent nullifiers stay spent. | The issuer is trusted to attest truthfully. Next step: several issuer roots (unions, city halls), each with its own allow-list. |
| **Nullifier = Poseidon(secret, eventId)** | One ticket per person per event. Claims for different events cannot be linked, and the issuer only sees `Poseidon(secret)`. | Losing the secret means losing the credential. That is the same as losing an ID card: the issuer re-issues it. |
| **Relayer pays the fee** | No wallet is needed, and the holder's account never appears on-chain. It simulates first, so rejected claims cost nothing. | It can delay or drop a claim, but it cannot forge one. Anyone can run one, and holders can also submit directly. |
| **Proving in the browser** | The secret, birth date and category never leave the device. An E2E test inspects every request to check this. | The proving key (~2 MB) downloads once and is then cached. |

## Security

Read [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md). The main points:

- **Trusted setup.** The live key (v3) comes from a ceremony imported with `ctg zk import-ceremony`
  and checked by `ctg zk verify-ceremony`. Each phase is sealed by a Stellar mainnet ledger hash
  that was announced before the ledger closed ([`docs/CEREMONY.md`](docs/CEREMONY.md)). There is
  only one human contributor so far; independent contributors come before mainnet.
- **Poseidon constants** come from circomlib (generated for BN254) and are used over the
  BLS12-381 field. `x⁵` is a permutation there (`gcd(5, r−1) = 1`, checked), but this is not a
  standardized parameter set. Regenerate the constants before production.
- **The issuer is trusted** to attest truthfully. Rotating the root revokes credentials, and
  spent nullifiers stay spent.
- **No secrets in the repo.** Holder wallets and the issuer registry are gitignored. Stellar keys
  stay in the Stellar CLI keystore and are referenced by alias.

## Repository map

```
circuits/main.circom              the HalfPass circuit                 circuits/lib/ vendored circomlib (GPL-3.0)
contracts/verifier/src/lib.rs     verifier + claim logic               src/vk.rs ← ctg zk build --embed-vk
contracts/verifier/src/test.rs    31 contract tests                    fixtures/ real proofs
shared/halfpass.ts                single source of truth: signals, dates, Merkle, validation, error codes
scripts/halfpass.ts               issuer / organizer / holder CLI      scripts/demo.sh  reproducible testnet run
relayer/                          app.ts (HTTP, tested) + server.ts (Stellar via generated bindings)
src/                              React app: in-browser prover, claim flow, ticket, public registry
test/  e2e/                       unit, circuit, property, relayer, UI · Playwright end-to-end
docs/                             ARCHITECTURE · API · CEREMONY · DESIGN · TESTING · THREAT_MODEL · FRICTION_LOG · VIDEO_SCRIPT
scripts/ceremony.sh  ceremony/     trusted-setup ceremony (Stellar ledger beacons) and its verification transcripts
evidence/                         every testnet tx, upgrade before/after, clean-clone log, claim records
caatinga.config.ts · caatinga.artifacts.json · .artifacts/zk/main/   Caatinga config, deployments, circuit artifacts
```

## License

GPL-3.0 ([`LICENSE`](LICENSE)), because the circuit includes circomlib (GPL-3.0).
