# Threat model — Meia-Entrada ZK

## Actors

| Actor | Trust | Holds |
| --- | --- | --- |
| **Holder** (student / senior) | untrusted | `secret` (never leaves the device), credential data |
| **Issuer** (student union, city hall) | trusted to attest truthfully | registry `(idCommitment, birthDate, category)`, publishes the Merkle tree |
| **Organizer / admin** | trusted for configuration | contract admin key: `set_root`, `create_event`, `upgrade` |
| **Verifier contract** | trustless (code is public) | issuer root, event cutoffs, spent nullifiers, embedded VK |
| **Observer** (anyone reading the ledger / mempool) | adversarial | everything public on-chain |

## What a valid proof guarantees

A proof accepted by `claim` means the prover knows a `secret` such that:

1. `leaf = Poseidon(Poseidon(secret), birthDate, category)` is in the Merkle tree whose root
   is the **current issuer root stored in the contract** (pinned on-chain, not chosen by the prover);
2. `category == 1` (student) **or** `birthDate <= cutoff`, where `cutoff` is the **value the
   contract stores for that event** (event date − 60 years), so the prover cannot choose a lenient one;
3. `nullifier == Poseidon(secret, eventId)` for an **event registered on-chain**;
4. that nullifier was **never used before** (the contract stores it after acceptance).

Range checks (`Num2Bits(32)` on `birthDate` and `cutoff`, booleanity on `category` and on every
Merkle path bit) make the 32-bit comparator and the path selection sound.

## What stays private

- Who the holder is and which leaf they own (the Merkle path is private).
- The birth date and the category: the verifier only learns "eligible".
- Linkage across events: nullifiers for different `eventId`s are unlinkable without `secret`.
- The issuer cannot link claims either: it only ever sees `idCommitment = Poseidon(secret)`,
  so it cannot compute `Poseidon(secret, eventId)`. `Poseidon(1)` (commitment) and
  `Poseidon(2)` (nullifier) use different arities, so the commitment never equals a nullifier.

## Attacks considered and how they fail

| Attack | Result | Covered by |
| --- | --- | --- |
| Forge or alter any public signal (e.g. new nullifier to get a second ticket) | pairing check fails, `InvalidProof (#7)` | `invalid_proof_rejected_forged_nullifier`, testnet run |
| Reuse someone else's proof with my public signals | `InvalidProof (#7)` | `invalid_proof_rejected_swapped_proof` |
| Replay the same proof | `AlreadyClaimed (#6)` | `replay_rejected`, testnet run |
| Replay with `nullifier + r` (same field element, different integer) | SDK reduces `Fr` canonically, so the storage key is the same: `AlreadyClaimed` | `non_canonical_nullifier_is_still_a_replay` |
| Prove against my own fake tree | `WrongRoot (#4)` | `rotated_root_rejects_old_proofs` |
| Pick a lenient cutoff ("born before 2030") | `WrongCutoff (#5)` | `cutoff_is_pinned_by_the_contract` |
| Claim for a non-existent event | `UnknownEvent (#3)` | `unknown_event_rejected` |
| Pass my own verification key | `claim` ignores caller VKs; it only uses the VK compiled into the WASM (`--embed-vk`) | design; see `verify_proof` doc comment |
| Non-eligible holder (36 y/o, 59 y/o non-student) | cannot build a witness, so no proof exists | `scripts/demo.sh` step 9 |
| Unauthorized admin operations | `require_auth` on admin | `admin_ops_require_admin_auth`, template upgrade tests |

## Limitations and assumptions (read before production)

1. **Dev trusted setup.** `ctg zk build` runs a single-party Groth16 ceremony. Whoever holds that
   toxic waste can forge proofs. Production requires an MPC ceremony imported with
   `ctg zk import-ceremony` (Caatinga blocks mainnet with dev artifacts by default).
2. **Poseidon parameters.** We reuse circomlib's Poseidon (round constants and MDS generated for
   BN254) over the BLS12-381 scalar field. The S-box `x^5` is a permutation there
   (`gcd(5, r−1) = 1`, checked), and the round numbers target a 255-bit field, but this is **not a
   standardized parameter set for BLS12-381**. Production should regenerate constants for this
   field (e.g. the reference Poseidon parameter script) and re-audit.
3. **Issuer is trusted.** A dishonest issuer can attest false birth dates or categories. Only one
   issuer root is stored. Rotating it (re-issuance, revocation) invalidates proofs built against
   the old root, which is how revocation works here, and there is no root history window.
4. **Credential lending.** As with a physical student ID, a holder can hand `secret` to someone
   else. ZK proves possession of a credential, not identity of the person at the door.
5. **Proof not bound to a recipient.** `claim` has no beneficiary, so an observer who copies a
   pending proof gains nothing except burning the holder's nullifier (griefing). If tickets are
   later delivered to an address, that address must become a public input of the circuit.
6. **Metadata.** The submitting account is public. Use a relayer or fee-bump account so the
   holder's wallet is not linked to the claim. The anonymity set equals the number of issued
   credentials (4 in the demo; up to 2^8 = 256 with `DEPTH = 8`; raise `DEPTH` for real use. The
   prover cost grows, the on-chain cost does not, since there are always 4 public signals).
7. **Date encoding.** `YYYYMMDD` integers compare correctly as dates. The circuit does not check
   that a date is a real calendar date; the issuer attests it.
8. **Admin centralization.** The admin can rotate the root, register events and `upgrade` the
   WASM, which includes swapping the embedded VK. Use a multisig or governance account as admin.
9. **Nullifier storage.** Nullifiers are persistent entries extended to about 1 year of TTL.
   Archived entries stay restorable (they are not deleted), so a late replay still collides once
   restored.
