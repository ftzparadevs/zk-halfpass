#!/usr/bin/env bash
# Regenerate contract test fixtures after changing the circuit or ceremony.
# Proofs must come from the same zkey whose VK is embedded in src/vk.rs.
set -euo pipefail
cd "$(dirname "$0")/.."
F=contracts/verifier/fixtures
for h in ana joao; do
  npx tsx scripts/halfpass.ts input "$h" 1
  npx ctg zk prove main
  cp .artifacts/zk/main/proof.json "$F/${h}_proof.json"
  cp .artifacts/zk/main/public.json "$F/${h}_public.json"
done
cargo test --manifest-path contracts/verifier/Cargo.toml
