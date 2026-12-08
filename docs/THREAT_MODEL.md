# Threat model: HalfPass

## Actors

| Actor | Trust | Holds |
| --- | --- | --- |
| **Holder** (student / senior) | untrusted | `secret` (never leaves the device), credential data |
| **Issuer** (student union, city hall) | trusted to attest truthfully | registry `(idCommitment, birthDate, category)`, publishes the Merkle tree |
| **Organizer / admin** | trusted for configuration | contract admin key: `set_root`, `create_event`, `upgrade` |
| **Verifier contract** | trustless (code is public) | issuer root, event cutoffs, spent nullifiers, claim counters, embedded VK |
| **Relayer** | untrusted for integrity, trusted for liveness | a funded Stellar key that pays fees; sees proofs and public signals only |
| **Web app** (served to the holder) | trusted to not exfiltrate the credential | runs the prover locally; the secret never goes into a request |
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
| Turn 60 "one day late" / exact birthday | `birthDate <= cutoff` is inclusive: exactly 60 is accepted, 60 tomorrow is rejected | `test/circuit.test.ts` (`exactly60`, `oneDayShort`), demo holders lucia/pedro |
| Issuer writes `birthDate = r−1` ("−1") or `category = 2` into a leaf | `Num2Bits(32)` / booleanity constraints fail | `test/circuit.test.ts` (range check, category) |
| Relayer alters a proof or its signals | the pairing check fails (`#7`); the relayer can only drop or delay | design + `invalid_proof_*` tests |
| Flood the relayer to burn its fees | shape validation, 32 KiB body cap, per-IP rate limit, free simulation before any submission (rejections cost nothing), per-nullifier in-flight lock | `test/relayer.test.ts` |
| Web app leaks the credential over the network | the proof is computed in the page; only `proof` + 4 public signals are sent | `e2e/claim.spec.ts` (privacy: every request URL and body is inspected) |
| Circuit and specification drift apart (off-by-one on the birthday) | differential test over 384 seeded cases around the cutoff | `test/property.test.ts` |
| Admin registers a forged root or cutoff to fit an old proof | the pairing binds every signal, so the proof still fails | `pairing_binds_root_and_cutoff_even_if_the_admin_registers_them` |
| Double submission race (same proof twice at once) | relayer lock → `409`, and the contract nullifier makes it one per nullifier forever | `test/relayer.test.ts`, `replay_rejected` |

## Limitations and assumptions (read before production)

1. **Trusted setup.** The deployed key (contract v3) comes from a two-phase ceremony imported with
   `ctg zk import-ceremony`, each phase sealed by a pre-announced Stellar mainnet ledger hash
   ([`docs/CEREMONY.md`](CEREMONY.md)). Groth16 is sound if one contribution per phase was honest.
   So far the only human contributor is the author, so a party that distrusts the author should
   not trust the key yet. Production needs independent contributors (one command each).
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
6. **Metadata.** The submitting account is public, which is why claims go through the relayer:
   every claim is signed by the same relayer account, so the holder's wallet never appears. The
   relayer still sees the holder's IP address and timing. Use Tor or a VPN, or run your own
   relayer, if that matters. The anonymity set equals the number of issued
   credentials (4 in the demo; up to 2^8 = 256 with `DEPTH = 8`; raise `DEPTH` for real use. The
   prover cost grows, the on-chain cost does not, since there are always 4 public signals).
7. **Date encoding.** `YYYYMMDD` integers compare correctly as dates. The circuit does not check
   that a date is a real calendar date; the issuer attests it.
8. **Admin centralization.** The admin can rotate the root, register events and `upgrade` the
   WASM, which includes swapping the embedded VK. Use a multisig or governance account as admin.
9. **Nullifier storage.** Nullifiers are persistent entries extended to about 1 year of TTL.
   Archived entries stay restorable (they are not deleted), so a late replay still collides once
   restored.
10. **Relayer trust.** The relayer cannot forge, alter or redirect a claim. It can censor (refuse
    or delay a submission) and it holds a hot key that pays fees. Anyone can run one: the relayer
    is stateless, and it reads the contract ID from `caatinga.artifacts.json`. Holders can also
    submit directly with `ctg invoke verifier.claim`. The key is loaded from the Stellar CLI
    keystore (`RELAYER_IDENTITY`) or `RELAYER_SECRET`, and is never written to disk by the app
    or committed.
11. **Web app integrity.** The prover runs in the page, so a malicious page could read the
    credential. Serve the app from a trusted origin (or run it locally, as in the demo). Pin
    `main.wasm`, `circuit_final.zkey` and `verification_key.json` by hash. Local verification
    against the contract's VK detects a wrong zkey, but not a page that exfiltrates the
    credential. The credential file lives on the holder's disk, and the demo holders served under
    `/demo-wallets` exist for the testnet demo only (gitignored, never deployed).
