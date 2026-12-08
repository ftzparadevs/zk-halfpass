# Testing

**93 automated tests** in four layers, plus on-chain evidence. Every layer uses **real Groth16
proofs** made with the same circuit and verification key as the deployed contract. Nothing is
stubbed at the cryptographic level.

```bash
npm test            # contract (Rust) + core, circuit, property, relayer, UI logic (TS): 84 tests, ~15 s
npm run test:e2e    # Chrome end-to-end: 9 tests, ~13 s (needs `npm run halfpass -- issue` once)
npm run test:all    # both
HALFPASS_SEED=42 npx tsx --test test/property.test.ts   # property tests with another seed
```

CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs every suite on each push:

- contract tests;
- the WASM build;
- typecheck;
- the TypeScript tests;
- the Vite build;
- E2E in Chrome (Playwright traces are uploaded on failure).

| Layer | Suite | Tests | What it proves |
| --- | --- | --- | --- |
| Contract | `contracts/verifier/src/test.rs` | 31 | the on-chain rules, with real proofs as fixtures |
| Circuit | `test/circuit.test.ts` | 21 | each attack is stopped by **the exact constraint line** meant to stop it |
| Differential | `test/property.test.ts` | 4 | the compiled circuit matches the TypeScript specification on 384 seeded random cases |
| Core | `test/core.test.ts` | 10 | the shared specification (dates, cutoffs, field, Merkle, validation) |
| Relayer | `test/relayer.test.ts` | 10 | every HTTP path, with no fee spent on rejections |
| UI logic | `test/ui.test.ts` | 8 | untrusted credential files, error copy, the relayer client |
| End-to-end | `e2e/claim.spec.ts` | 9 | the real app in Chrome, desktop and phone: proving in the page, attacks, privacy, layout |

## Invalid-proof rejection (bounty requirement)

Rejection is tested at every level:

| Where | Test | Expected |
| --- | --- | --- |
| Contract | `invalid_proof_rejected_forged_nullifier` | forged signal → `#7 InvalidProof` |
| Contract | `invalid_proof_rejected_swapped_proof` | Ana's proof with João's signals → `#7`, nothing stored |
| Contract | `mixing_points_from_two_valid_proofs_is_rejected` | A/B/C points taken from another valid proof, or A and C swapped → `#7` |
| Contract | `each_public_signal_is_checked_by_the_right_layer` | +1 on each signal → `#7`, `#4`, `#3`, `#5` respectively |
| Contract | `pairing_binds_root_and_cutoff_even_if_the_admin_registers_them` | even if the admin registers the forged root or cutoff, the old proof fails → `#7` |
| Contract | `rejected_claim_leaves_no_state` | a failure writes no nullifier and no counter |
| Circuit | `every single public signal is bound by the proof` | snarkjs verify fails for each modified signal |
| Circuit | `tampered proof points are rejected` | modified π_A/π_C fail verification |
| E2E | `forged nullifier is rejected with InvalidProof…` | the browser shows `Error #7 InvalidProof`, no ticket |
| Testnet | [`evidence/README.md`](../evidence/README.md) | the deployed contract rejected `#7`, `#6` and `#5` |

## Contract (31)

The 23 tests from the first version, plus:

- **Rejections:** each signal is checked by the right layer; the pairing binds signals the admin
  registered; mixed proof points are rejected; a claim with no root is rejected.
- **State:** a spent nullifier survives root rotation; the nullifier TTL is extended (about a
  year); event IDs cover the full `u32` range; reads need no auth and have sensible defaults.

Fixtures are real proofs from `scripts/make-fixtures.sh`. After `ctg zk build` (a new dev
ceremony), regenerate them with `bash scripts/make-fixtures.sh`. The circuit suite also has a
test that fails if `src/vk.rs` is stale.

## Circuit (21)

- **Valid proofs:** a student, a senior and someone exactly 60 on the event day are accepted.
  The nullifier is stable per event and differs across events.
- **Ineligible holders:** an adult who is not a student, and someone who turns 60 the next day,
  both fail at line 87.
- **Forged witnesses**, each with the constraint it must hit:
  - false category, false birth date, wrong secret, tampered sibling or fake root → line 81;
  - a non-boolean path bit → line 35;
  - a non-boolean category → line 66;
  - an out-of-range cutoff, or `birthDate = r − 1` → `Num2Bits` line 38.
- **Verification:** each of the 4 public signals is bound, cross-holder proofs fail, tampered
  points fail, and the VK equals the one in `vk.rs`.

## Differential / property (4)

`property.test.ts` builds a 64-holder tree, half of them born within ±3 days of an event's cutoff,
and 6 random events from 2026 to 2040. It feeds all **384 combinations** to circom's witness
calculator, with every constraint checked, and asserts:

1. The witness exists **if and only if** `isEligible()` from the spec says so (boundary days
   included).
2. Public outputs equal `[Poseidon(secret, eventId), root, eventId, cutoff]`.
3. All 384 nullifiers are distinct.
4. Another holder's valid path never proves membership (line 81).

The PRNG is seeded (`HALFPASS_SEED`), so any failure can be reproduced exactly.

## End-to-end (9)

`e2e/claim.spec.ts` drives the real app in the system Chrome. The proof is generated in the page
by snarkjs. The relayer is replaced by a mock that applies **the contract's rules**: root, event,
cutoff, spent nullifier, then `groth16.verify` with the contract's VK. Requests to any host other
than localhost are blocked, so the tests are hermetic.

| Test | Checks |
| --- | --- |
| landing page | live status, events, disabled actions |
| student accepted | in-page proof, local verification, ticket, ticket code in the registry |
| attack → honest → replay | `#7`, then accepted, then `#6`, with no state change on failures |
| ineligible | the circuit refuses, and the claim stays disabled |
| age boundary | pedro is refused for event 1 (60 the next day) and accepted for event 3 |
| **privacy** | no request (URL or body) contains the secret or the birth date; the claim body has only `proof` + 4 signals |
| malformed credential | hostile or invalid JSON is refused with a clear message |
| relayer offline | the UI says so |
| **phone, 360 px, touch** | full claim by tap; no horizontal scroll; self-hosted fonts loaded; every control ≥ 24 px tall (WCAG 2.5.8) |

## On-chain (testnet)

[`evidence/README.md`](../evidence/README.md) indexes every transaction. It covers:

- valid claims from the CLI, the relayer and the browser;
- rejections returned by the deployed contract;
- the v1 → v2 and v2 → v3 upgrades with state kept;
- a full clean-clone deployment run with `scripts/demo.sh`.
