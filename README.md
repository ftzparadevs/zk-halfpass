# 🎟️ Meia-Entrada ZK

**Prove you are entitled to a half-price ticket without revealing who you are, your age or
your student status.** Groth16 (BLS12-381) on Soroban, built and deployed with
[Caatinga](https://caatinga.xyz).

> 🇧🇷 No Brasil, a meia-entrada é um direito de estudantes (Lei 12.933/2013) e de pessoas com
> 60+ anos (Estatuto do Idoso). Hoje, para exercer esse direito você mostra um documento inteiro:
> nome, CPF, data de nascimento, instituição. Com Meia-Entrada ZK você prova **só** "tenho
> direito", uma vez por evento, e o contrato na Stellar verifica on-chain.

Caatinga Bounties · **Zero-Knowledge & Privacy** track.

| | |
| --- | --- |
| Verifier + app contract (testnet) | [`CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ`](https://stellar.expert/explorer/testnet/contract/CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ) |
| Accepted claim tx | [`04d5c2ec…16b9bc`](https://stellar.expert/explorer/testnet/tx/04d5c2eca89e0d6504480b2055d0951f77670acf77355b73039a423ccb16b9bc) |
| Circuit | `circuits/main.circom`: 2,757 constraints, 4 public signals |
| On-chain cost (`ctg estimate verify main`) | 54.7M CPU insn (13.7% of the limit), 294 KB memory |
| Contract tests | 17 passing (`npm test`) |
| Demo video | _link_ |

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant H as Holder (phone)
    participant I as Issuer (student union / city hall)
    participant C as Soroban contract (Caatinga-deployed)
    H->>H: secret ← random
    H->>I: idCommitment = Poseidon(secret) + documents
    I->>I: leaf = Poseidon(idCommitment, birthDate, category)<br/>Merkle tree (depth 8)
    I->>C: set_root(root)  [admin]
    Note over C: create_event(id, cutoff = date − 60y)  [admin]
    H->>H: ctg zk prove: Merkle path + (student OR birthDate ≤ cutoff)<br/>nullifier = Poseidon(secret, eventId)
    H->>C: claim(proof, [nullifier, root, eventId, cutoff])
    C->>C: root == stored root? event exists? cutoff == stored?<br/>nullifier unused? pairing check (embedded VK)
    C-->>H: ✔ Claimed(event_id, nullifier) event, or Error #3..#8
```

**Circuit** (`circuits/main.circom`, written from scratch, not the template multiplier):

- Merkle membership of `Poseidon(Poseidon(secret), birthDate, category)` (depth 8, boolean path bits);
- eligibility `category == student OR birthDate <= cutoff` (32-bit range-checked comparator);
- per-event nullifier `Poseidon(secret, eventId)`: one claim per person per event, unlinkable across events;
- the issuer only ever sees `Poseidon(secret)`, so it cannot link claims to people.

**Contract** (`contracts/verifier/src/lib.rs`) keeps Caatinga's verifier entrypoints
(`verify_proof`, `verify_proof_embedded`, `upgrade`) and adds the app: `set_root`,
`create_event`, `claim`, `is_claimed`. `claim` uses **only the VK compiled into the WASM**
(`ctg zk build --embed-vk`) and pins every public signal to on-chain state before the pairing check.

| Error | Meaning |
| --- | --- |
| `#3 UnknownEvent` | `eventId` not registered |
| `#4 WrongRoot` | proof built against another (or a revoked) issuer tree |
| `#5 WrongCutoff` | prover tried to choose its own age threshold |
| `#6 AlreadyClaimed` | nullifier already spent (replay) |
| `#7 InvalidProof` | pairing check failed (forged or mismatched proof) |
| `#8 WrongSignalCount` | malformed call |

## Run it

Prerequisites: Node 20+, [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 23+, rustup
(the repo pins Rust 1.91.1 + `wasm32v1-none`), and a funded testnet identity
(`stellar keys generate alice && stellar keys fund alice --network testnet`).

```bash
npm install
npm test                         # 17 contract tests against real proofs (fixtures)
SOURCE=alice bash scripts/demo.sh  # full clean run on testnet
```

`scripts/demo.sh` runs everything below with Caatinga. Nothing is copied by hand: contract
IDs come from `caatinga.artifacts.json`.

```bash
npx ctg doctor --network testnet --source alice        # protocol pre-flight
node scripts/meia.mjs issue                            # holders + issuer tree
npx ctg zk build main --embed-vk                       # circom + dev ceremony + src/vk.rs
npx ctg estimate verify main --network testnet
npx ctg build verifier
npx ctg deploy verifier --network testnet --source alice
npx ctg invoke verifier.set_root     --network testnet --source alice --no-resolve-aliases -- --root <root>
npx ctg invoke verifier.create_event --network testnet --source alice --no-resolve-aliases -- --event_id 1 --cutoff 19661210
node scripts/meia.mjs input ana 1                      # private inputs → circuits/input.json
npx ctg zk prove main
npx ctg zk invoke main --embed-vk --network testnet --source alice
node scripts/meia.mjs claim --source alice             # ✔ accepted
node scripts/meia.mjs claim --source alice             # ✘ #6 AlreadyClaimed
node scripts/meia.mjs claim --tamper --source alice    # ✘ #7 InvalidProof
npx ctg status --network testnet
```

Demo holders (`scripts/meia.mjs`) for event 1 (10 Dec 2026, cutoff 1966-12-10):

| Holder | Profile | Result |
| --- | --- | --- |
| ana | student, 22 | ✔ claim accepted |
| joao | 68 | ✔ claim accepted |
| maria | 36, not a student | ✘ cannot produce a proof |
| pedro | 59 (turns 60 in Jan) | ✘ cannot produce a proof |

> `scripts/demo.sh` re-runs the dev ceremony, so the test fixtures no longer match the new VK.
> Run `bash scripts/make-fixtures.sh` afterwards to regenerate them and rerun the tests.

### Evidence

- `evidence/testnet-run-1.txt`: estimate, `ctg zk invoke`, accepted claim, replay and tampered rejections.
- `evidence/testnet-rejections.txt`: decoded `#6 AlreadyClaimed` / `#7 InvalidProof` from the deployed contract.
- Testnet transactions (admin `alice`): upload `5fef7ca7…`, deploy `ee7857a6…`, `set_root` `255ce6b4…`,
  `create_event` `2f963cfc…`, `claim` `04d5c2ec…`. Rejected calls fail at simulation against the live
  contract, so the Stellar CLI never submits them (no fee is spent on a failing transaction).

## Repository map

```
circuits/main.circom          original circuit (Merkle + eligibility + nullifier)
circuits/lib/                 vendored circomlib (GPL-3.0): ctg has no include path, see friction log
contracts/verifier/src/lib.rs verifier + claim logic          src/vk.rs  ← generated by --embed-vk
contracts/verifier/src/test.rs template tests + 11 claim tests with real proofs (fixtures/)
scripts/meia.mjs              holder / issuer / claim CLI (Poseidon via circom witness calculator)
scripts/hasher.circom         exact same Poseidon for off-chain hashing
scripts/demo.sh               clean, reproducible testnet run
caatinga.config.ts            Caatinga config (verifier + zk circuit)
caatinga.artifacts.json       deployed contract ID + history (generated by ctg deploy)
.artifacts/zk/main/           circuit_final.zkey, verification_key.json, main_js/ (to prove)
docs/THREAT_MODEL.md          guarantees, attacks, limitations
docs/FRICTION_LOG.md          Caatinga friction log
```

## Security notes (summary of [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md))

- **Dev ceremony only:** this is a testnet demo. Production needs an MPC ceremony
  (`ctg zk import-ceremony`). Caatinga already blocks mainnet with dev artifacts.
- **Poseidon constants** come from circomlib (generated for BN254) and are used over BLS12-381.
  The x⁵ S-box is a valid permutation there (`gcd(5, r−1) = 1`), but this is not a standardized
  parameter set: regenerate the constants for this field before production.
- **The issuer is trusted** to attest truthfully. Rotating the root revokes credentials.
- **Secrets:** `issuer/secrets.json` (the demo holder wallets) is gitignored. No private keys are
  in the repo: Stellar identities live in the Stellar CLI keystore and are referenced by alias
  (`--source alice`).

## License

GPL-3.0 (see `LICENSE`), because the circuit includes circomlib (GPL-3.0, vendored in `circuits/lib/`).
