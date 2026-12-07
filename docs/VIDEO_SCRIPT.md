# Demo video script (≤ 3:00)

Setup before recording:

- `npm run relayer` and `npm run dev`, with the browser at `http://localhost:5173` (zoom 110%).
- Events 3 and 4 are registered on-chain and nobody has claimed them yet. If you need a fresh
  event for a retake: `npm run halfpass -- event 5 20270201 "Name"`, then
  `npx ctg invoke verifier.create_event --network testnet --source alice --no-resolve-aliases -- --event_id 5 --cutoff <cutoff>`.
- A terminal in the repo with a large font, plus a second browser tab on the contract in
  stellar.expert.

| Time | Screen | Say |
| --- | --- | --- |
| 0:00–0:20 | Web app hero | "In Brazil, students and people over 60 have a legal right to half-price tickets, the *meia-entrada*. To use it you show your ID: name, CPF, birth date, school. HalfPass replaces that with a zero-knowledge proof checked by a Soroban contract. You prove the right, and nothing else." |
| 0:20–0:40 | Right column: contract card + registry | "The verifier is deployed and upgraded with Caatinga. This is v2, the same contract ID after `ctg upgrade`. On the right is the public claim registry: no names, only one-time nullifiers and transactions." |
| 0:40–1:15 | Step 1–3: pick **joao**, event **3**, click *Reveal* then *Hide*, *Generate proof*, point at the "Stays on this device / Goes on-chain" panel | "João gets a credential from his city hall. His secret, his birth date and his category stay in this browser. The circuit proves three things: his credential is in the issuer's Merkle tree, he is a student or 60+ on the event date, and it derives a nullifier for this event. The proof is done in about half a second, and verified locally with the same key the contract embeds. These four values are all that will be public." |
| 1:15–1:35 | Tick *Attack demo*, *Claim on-chain* | "Let's attack it first: I forge the nullifier to get a second ticket. The contract runs the pairing check on Stellar and rejects it: InvalidProof, and the ticket is stamped VOID." |
| 1:35–1:55 | Untick, *Claim on-chain*, wait for ✔, click the tx link, registry highlights | "Now the honest claim. The relayer pays the fee, so João needs no wallet and his account is never linked. Accepted on testnet: the ticket gets its MEIA stamp, and its anonymous code shows up in the public registry below." |
| 1:55–2:05 | *Claim on-chain* again | "Replay the same proof: AlreadyClaimed. One ticket per person per event." |
| 2:05–2:20 | Pick **maria**, *Generate proof* | "Maria is 36 and not a student. She can't even produce a proof: the circuit refuses." |
| 2:20–2:45 | Terminal: `npm run test:all` (pre-run, scroll the summary), then `npx ctg status --network testnet` | "93 automated tests: the contract with real proofs, the circuit, where every attack asserts the exact constraint it breaks, a differential test of the circuit against the spec, and end-to-end tests in Chrome that check no personal data ever leaves the browser. Caatinga built the circuit, embedded the verification key, deployed and upgraded the contract, and every tool resolves the contract ID from its artifacts." |
| 2:45–3:00 | README: requirements table, THREAT_MODEL, FRICTION_LOG | "The repo has the threat model, including the dev-ceremony and Poseidon-parameter caveats, every testnet transaction, and a friction log with fifteen findings for Caatinga. HalfPass: prove the right, reveal nothing else." |

Optional 10 s cut (if there is time): pick **pedro** (born 11 Dec 1966) on event **1**
(10 Dec 2026): refused, because he turns 60 the next day. Then on event **3** (31 Dec 2026):
accepted. The same credential gives a different answer because the rule depends on the event
date. Note that the joao segment above uses event 3, so pedro can still claim it.
