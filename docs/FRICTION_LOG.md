# Caatinga friction log

Environment: Linux x86_64, Node 24.22, Stellar CLI 23.0.1, `@caatinga/cli` 3.14.1,
testnet at protocol 30. Built from `ctg zk init` (zk-starter) on 2026-12-07, upgraded in place with `ctg upgrade`.

Severity: 🔴 blocked me until I found a workaround · 🟠 cost real time · 🟡 papercut · 🟢 worked great

## Friction

| # | Sev | What happened | Workaround | Suggestion |
| --- | --- | --- | --- | --- |
| 1 | 🔴 | `ctg invoke verifier.set_root -- --root 1447…` failed with *"expected Address (G...), got identity alias "1447…""*. Every numeric argument (`U256`, `u32`) goes through identity-alias resolution. | `--no-resolve-aliases` (and `resolveAliases: false` in `invokeContract`). | Only resolve when the spec type of that parameter is `Address`, since the bindings and spec are available. At minimum, never treat a value matching `^\d+$` as an alias. |
| 2 | 🟠 | `ctg zk build` calls circom without an include path (`-l`), so `include "circomlib/circuits/poseidon.circom"` from `node_modules` cannot resolve. Any real circuit needs circomlib. | Vendored 7 circomlib files into `circuits/lib/` with relative includes (plus the GPL-3.0 notice). | Pass `-l node_modules` (and/or a `zk.circuits.<name>.include` config key). `ctg zk init` could offer `--with-circomlib`. |
| 3 | 🟠 | No off-chain Poseidon over BLS12-381. `circomlibjs` hashes in the BN254 field, so its Merkle roots do not match a `-p bls12381` circuit. Building the issuer tree was the hardest part of the project. | Compiled a helper circuit (`scripts/hasher.circom`) and evaluated Poseidon with circom's own `witness_calculator`, so it matches bit for bit. | Export a BLS12-381 `poseidon()` from `@caatinga/zk`, or add `ctg zk hash`, plus a Merkle helper. Most ZK apps (allowlists, voting, nullifiers) need it on day one. |
| 4 | 🟠 | `ctg zk prove` with an unsatisfiable witness (the *expected* failure for an eligibility circuit) only reports `CAATINGA_COMMAND_FAILED` and the raw snarkjs command line. | Read the snarkjs stderr by hand. | Map snarkjs `Assert Failed` / `Error in template X line Y` to a `CAATINGA_ZK_CONSTRAINT_UNSATISFIED` code with the template and line. |
| 5 | 🟠 | `ctg zk invoke` can only call `verify_proof` / `verify_proof_embedded`. Real apps wrap verification in their own entrypoint (`claim(proof, pub_signals)`). | Used the exported `buildStellarVerifyProofArgs` plus `invokeContract` from `@caatinga/core` in `scripts/halfpass.ts`. Both are well designed and that took about 10 lines. | `ctg zk invoke main --method claim` (same serialization, custom method). |
| 6 | 🟡 | Contract errors from `invokeContract` are only in `error.cause.stderr` as text (`Error(Contract, #6)`). | Regex on the stderr. | Expose `error.contractErrorCode` and, using the spec, the error name. |
| 7 | 🟡 | `ctg zk build` progress bar writes one segment per chunk when stdout is not a TTY: hundreds of `[===---]` fragments in CI logs and agent transcripts. | `grep -v`. | Disable the bar when `!process.stdout.isTTY`, and print start and done lines only. |
| 8 | 🟡 | Template sets `rust-version = "1.91.1"` but ships no `rust-toolchain.toml`. `ctg doctor` reports **blocked** on a machine with stable 1.90. | Added `rust-toolchain.toml` (channel 1.91.1 + `wasm32v1-none`). | Ship it in `zk-starter`. Doctor could then say "toolchain file present, rustup will install". |
| 9 | 🟡 | Template ships no `.gitignore`: `node_modules/`, `contracts/*/target/`, `.env.local` and `circuit_0000.zkey` would all be committed. | Wrote one. | Ship a `.gitignore` in every template. |
| 10 | 🟡 | `ctg zk invoke` prints "✔ Proof verified" for a read-only call that is simulated, not submitted, so there is no transaction hash to show judges or auditors. | Kept `ctg zk invoke` for the check and used `claim` (a state-changing call, which is submitted) for on-ledger evidence. | Say "verified (simulation)" and offer `--send` to force submission. |
| 11 | 🟡 | After a fresh `npm install`, every command warns *"@stellar/stellar-sdk 16.4.1 is newer than the last-tested 16.0.1"*, because the template's `^16.0.1` range resolves forward. | Ignored. | Pin `~16.0.1` in the template, or widen the tested range. |
| 12 | 🟡 | The zk-starter UI and `input.json` stay multiplier-specific after you change the circuit, so the frontend silently becomes wrong. | Rewrote the UI: in-browser proving plus a relayer. | Generate the UI's input form from the circuit's signals, or say clearly in the template README that the UI is tied to the multiplier. |
| 13 | 🔴 | `ctg deploy verifier` on a project whose `caatinga.artifacts.json` already has the contract prints **"✔ Deploy complete"** with an `[skipped]` line hidden in the output, and exits 0. Our reproducibility script (run in a fresh clone) then called `set_root` on the *existing* contract and changed its root. It was only noticed because the embedded-VK `ctg zk invoke` failed next. | `ctg deploy --force` in `scripts/demo.sh`; restored the root (see `evidence/README.md`). | When every requested contract is skipped, print "Nothing deployed (already deployed: verifier → C…)" instead of a success check. In CI, a `--require-new` flag or a non-zero exit would help. With `--embed-vk`, also warn when the local `vk.rs` differs from the deployed WASM. |
| 14 | 🟠 | The zk-starter Vite plugin serves `/zk-artifacts/*` with `Content-Type: application/json` and `data.toString("utf8")`. That works for `proof.json`, but it corrupts `main.wasm` and `circuit_final.zkey`, so in-browser proving cannot use it. | Copied the artifacts into `public/zk/` (`npm run halfpass -- sync-web`), which serves the same bytes in dev, preview and static builds. | Stream files as `Buffer` with the right MIME type (`application/wasm`, `application/octet-stream`), and copy them into the build output. |
| 15 | 🟡 | The template's `test` script runs only `cargo test`, and no test exercises the circuit itself (witness failures, public-signal binding). | Added `test/circuit.test.ts`: 21 tests that use snarkjs with the same VK as the contract, and assert which constraint line each attack hits. | Ship a circuit test harness in `zk-starter` (`ctg zk test`?). |
| 16 | 🟡 | `ctg zk import-ceremony` writes the **absolute local path** of `--ceremony` into `ceremony.json` (`"source": "/home/<user>/…"`). That file is meant to be committed, so it leaks the builder's home directory and username into the repo. | Edited `source` to the repo-relative path. It is not one of the pinned hashes, so `verify-ceremony` still passes. | Store the path relative to the project root. `ctg zk import-ceremony` and `verify-ceremony` otherwise worked first time: hashes pinned, `zkey verify` run, and `ctg zk build` then skips the dev setup. Great flow. |

## What worked great 🟢

- **`ctg zk build` → `ctg build` → `ctg deploy` → `ctg zk invoke`** worked end to end on the first
  try with an original 2,757-constraint circuit. circom and snarkjs were auto-installed with checksums.
- **`--embed-vk`** generating `src/vk.rs` is the right default for apps: the contract cannot be
  fooled with a caller-supplied VK.
- **`ctg estimate verify main`** gave the cost (13.7% CPU, 0.7% memory) *before* spending XLM.
- **`ctg doctor`** protocol pre-flight (testnet protocol 30) and **`ctg status`** with ZK drift
  ("main: up to date, ceremony: dev single-party") are very good for reviewers.
- Contract IDs resolved from `caatinga.artifacts.json` everywhere (`ctg invoke verifier.claim`),
  so no ID was copied by hand.
- Errors are actionable: the alias error in #1 printed the exact escape hatch.
- **`ctg upgrade verifier --generate --sync-env`** swapped the WASM (new embedded VK + new entrypoints)
  in one command, kept the contract ID and refreshed the bindings and `.env.local`. The relayer
  and web app picked it up with no code change, because both resolve the contract from
  `caatinga.artifacts.json`.
- **Generated bindings** (`ctg generate`) were used unchanged by the Node relayer (`Client` +
  `basicNodeSigner`) and by `@caatinga/client` in the browser for wallet-less reads.

## Timeline

| Step | Time |
| --- | --- |
| `ctg zk init` → first `ctg zk build` (including circom and snarkjs download) | ~3 min |
| Circuit + issuer tooling (most of it was #2 and #3) | ~1.5 h |
| Contract `claim` + tests | ~45 min |
| First testnet deploy → accepted claim | ~10 min (including #1) |
| v2 circuit + `ctg zk build --embed-vk` + `ctg upgrade` on testnet | ~5 min, and the contract ID was kept |
| Relayer (generated bindings) + in-browser prover UI | ~2 h (including #14) |
| Clean-clone reproducibility run | found #13 |
