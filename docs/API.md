# Relayer API

The relayer lets holders claim without a Stellar account, so a holder's wallet is never linked to
a claim. It cannot forge or alter claims: every claim is re-checked by the contract. It listens
on `127.0.0.1:8787` by default. The Vite dev server proxies `/api`.

```bash
RELAYER_IDENTITY=alice npm run relayer   # key from the Stellar CLI keystore (default: alice)
RELAYER_SECRET=S…      npm run relayer   # or from the environment; never commit it
PORT=8787 HOST=127.0.0.1 HALFPASS_NETWORK=testnet
```

Logs are JSON lines on stdout (`relayer_started`, `claim_accepted`, `claim_rejected`, retries).
They contain only public data: nullifiers, error codes and tx hashes.

## `GET /api/health`

`200 {"ok": true}`

## `GET /api/state`

Contract and event state. Event metadata comes from `issuer/public/events.json`; cutoffs and
counters are read on-chain.

```json
{
  "network": "testnet",
  "contractId": "CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ",
  "wasmHash": "92f0a419…",
  "relayer": "GA7M3SIA…",
  "version": 2,
  "root": "20649303247570754419638016898326380165468483173533100759260442237555135187462",
  "events": [
    { "id": 1, "name": "Forró Caatinga — Recife", "date": 20261210, "cutoff": 19661210, "onchainCutoff": 19661210, "claims": 3 }
  ]
}
```

## `GET /api/claims`

The public claim registry, newest first, rebuilt from the contract's `claimed` events.

```json
{ "claims": [ { "eventId": 4, "nullifier": "4781…8749", "root": "2064…7462", "ledger": 6128206, "at": "2026-12-07T17:38:12Z", "txHash": "473d43…" } ] }
```

## `POST /api/claim`

Body: the exact output of `snarkjs.groth16.fullProve`.

```json
{
  "proof": { "pi_a": ["…","…","1"], "pi_b": [["…","…"],["…","…"],["1","0"]], "pi_c": ["…","…","1"], "protocol": "groth16", "curve": "bls12381" },
  "publicSignals": ["<nullifier>", "<root>", "<eventId>", "<cutoff>"]
}
```

| Status | Body | When |
| --- | --- | --- |
| `200` | `{"status":"accepted","nullifier","txHash","ledger"}` | the contract accepted the claim and the transaction is confirmed |
| `400` | `{"error": "..."}` | not JSON, wrong shape, non-canonical field element, wrong curve |
| `409` | `{"status":"rejected","error":"AlreadyInFlight"}` | the same nullifier is being submitted right now |
| `413` | `{"error":"payload too large"}` | body > 32 KiB |
| `422` | `{"status":"rejected","code":7,"error":"InvalidProof","nullifier"}` | the contract rejected the claim in simulation. **Nothing was submitted and no fee was paid.** |
| `429` | `{"error":"too many claims, slow down"}` | more than 5 claims per minute from one IP |
| `502` | `{"status":"error","error":"upstream failure, try again"}` | RPC failure after retries |

Contract error codes:

| Code | Name |
| --- | --- |
| 0 | MalformedVerifyingKey |
| 1 | AdminNotSet |
| 2 | RootNotSet |
| 3 | UnknownEvent |
| 4 | WrongRoot |
| 5 | WrongCutoff |
| 6 | AlreadyClaimed |
| 7 | InvalidProof |
| 8 | WrongSignalCount |

Example:

```bash
curl -s localhost:8787/api/claim -H 'content-type: application/json' \
  -d "{\"proof\": $(cat .artifacts/zk/main/proof.json), \"publicSignals\": $(cat .artifacts/zk/main/public.json)}"
```
