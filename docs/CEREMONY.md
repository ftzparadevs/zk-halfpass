# Trusted setup ceremony

HalfPass replaces the single-party dev setup of `ctg zk build` with a multi-contribution Groth16 ceremony on BLS12-381. Each phase is sealed by a public randomness beacon: the hash of a Stellar mainnet ledger, announced in a pushed commit **before** that ledger closed. Script: [`scripts/ceremony.sh`](../scripts/ceremony.sh).

## Log

### Phase 1 (powers of tau, 2^12, BLS12-381)

- Contribution #1, "Gustavo Fontes (HalfPass author)". Challenge after it: `1df58745 43a0de52 bbaa3915 a07708a6 58eda077 34eae970 fdf0762a 985e8c21 c26668e6 58ece999 d1b714bb 7d0c9917 021d4617 58cabeb2 fa401942 465f66cf`
- **Beacon announced:** the hash of Stellar mainnet ledger **65892386** (still open when this commit was pushed). Iterations: 2^10.
- **Beacon applied:** ledger 65892386 hash `ef9803c2f7ad636d2e0705761b5f3033012e1d6278ea109d255365d57ae5750a`, then `powersoftau prepare phase2`. Log: [`ceremony/transcript/phase1-verify.log`](../ceremony/transcript/phase1-verify.log).

### Phase 2 (Groth16, circuit-specific)

- Contribution #1, "Gustavo Fontes (HalfPass author)". Contribution hash: `1d761a1b 7e748d81 77b193b2 0783c882 203a8593 ce28bf51 d7c8cdbd 68b01bd3 717b40c5 a4be22ee 98ed54d6 345126cb 4911953a 59fe53fa 0e942e4b 48e361c7`
- **Beacon announced:** the hash of Stellar mainnet ledger **65892503** (still open when this commit was pushed). Iterations: 2^10.
- **Beacon applied:** ledger 65892503 hash `a0aecb6cc1ba0d2f127dc11a6dbb7484a09030182288bd41bb0eba25f65e8a3b`. Logs: [`phase2-verify.log`](../ceremony/transcript/phase2-verify.log) (`snarkjs zkey verify`: **ZKey Ok!**).

### Import into Caatinga and on-chain

- `ctg zk import-ceremony main` pinned the SHA-256 of the zkey, verification key, r1cs, wasm and ptau in [`.artifacts/zk/main/ceremony.json`](../.artifacts/zk/main/ceremony.json). `ctg zk build` now reuses these artifacts and skips the dev setup.
- `ctg zk verify-ceremony main`: hashes match, the proving key derives from the circuit and the powers of tau, and the VK matches the zkey ([log](../ceremony/transcript/ctg-verify-ceremony.log)).
- `ctg zk build main --embed-vk` → `ctg build verifier` → `ctg upgrade verifier` moved the testnet contract to **v3**, with the same contract ID and its state kept ([evidence](../evidence/upgrade-v2-to-v3.txt)).

## Verify it yourself

```bash
npx ctg zk verify-ceremony main        # hashes + snarkjs zkey verify + VK, offline
npx snarkjs powersoftau verify .artifacts/zk/main/pot12_final.ptau   # phase-1 chain and its beacon
curl -s https://horizon.stellar.org/ledgers/65892386 | jq -r .hash  # phase-1 beacon
curl -s https://horizon.stellar.org/ledgers/65892503 | jq -r .hash  # phase-2 beacon
git log --format='%h %cI %s' -- docs/CEREMONY.md  # each beacon was announced before its ledger closed
```

The beacon ledgers were announced in commits `386f78b` and `044ade1`, pushed to GitHub while those ledgers were still open. A ledger hash cannot be predicted before the ledger closes, so no contributor could tune their entropy to it.

## What this does and does not guarantee

- Groth16 stays sound as long as **one** contribution in each phase was honest and its entropy was destroyed. Here the entropy came from `/dev/urandom` and was never written to disk.
- **So far there is one human contributor, the author.** The beacons stop the last contributor from steering the result, but they are not independent participants. An auditor who does not trust the author should not trust this key yet.
- **Adding contributors is one command each:** `bash scripts/ceremony.sh contribute2 "<name>"`, then a new announced beacon (`seal2 <ledger>`), `ctg upgrade`. Before any mainnet use, invite independent contributors. Better still, reuse a public BLS12-381 phase 1 with many participants.
