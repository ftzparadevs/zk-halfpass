#!/usr/bin/env bash
# Clean, reproducible end-to-end run of HalfPass on Stellar testnet.
#
#   SOURCE=alice bash scripts/demo.sh
#
# Deploys a NEW verifier with Caatinga (the contract ID is written to
# caatinga.artifacts.json, never copied by hand), registers the issuer root and
# the events, then exercises accepted and rejected claims. Spends testnet XLM
# only. The key comes from the ceremony in docs/CEREMONY.md (one human contributor so far):
# keep it on testnet until independent contributors have joined.
set -euo pipefail
cd "$(dirname "$0")/.."
SOURCE="${SOURCE:-alice}"
NET="${NETWORK:-testnet}"
hp() { npx tsx scripts/halfpass.ts "$@"; }
step() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
expect_fail() { if "$@"; then echo "UNEXPECTED SUCCESS: $*"; exit 1; fi; }

step "0. Pre-flight: toolchain, identity, network protocol"
npx ctg doctor --network "$NET" --source "$SOURCE"

step "1. Holders + issuer: credentials and the published Merkle tree (off-chain)"
hp issue

step "2. Circuit: compile, reuse the imported ceremony, embed the verification key in the contract"
npx ctg zk build main --embed-vk
npx ctg estimate verify main --network "$NET"
hp sync-web

step "3. Contract: build and deploy with Caatinga"
npx ctg build verifier
# --force: always a NEW contract ID. Without it ctg skips contracts already in
# caatinga.artifacts.json, and the next steps would hit that existing contract.
npx ctg deploy verifier --network "$NET" --source "$SOURCE" --force

step "4. Organizer: publish the issuer root and register every event"
ROOT=$(node -p 'require("./issuer/public/tree.json").root')
npx ctg invoke verifier.set_root --network "$NET" --source "$SOURCE" --no-resolve-aliases -- --root "$ROOT"
for ID in $(node -p 'Object.keys(require("./issuer/public/events.json")).join(" ")'); do
  CUTOFF=$(node -p "require('./issuer/public/events.json')['$ID'].cutoff")
  npx ctg invoke verifier.create_event --network "$NET" --source "$SOURCE" --no-resolve-aliases -- --event_id "$ID" --cutoff "$CUTOFF"
done

step "5. ana (student) proves locally; Caatinga verifies it; she claims"
hp input ana 1
npx ctg zk prove main
npx ctg zk invoke main --embed-vk --network "$NET" --source "$SOURCE"
hp claim --source "$SOURCE" --network "$NET"

step "6. Replaying the same proof -> #6 AlreadyClaimed"
expect_fail hp claim --source "$SOURCE" --network "$NET"

step "7. Forging a public signal -> #7 InvalidProof"
expect_fail hp claim --tamper --source "$SOURCE" --network "$NET"

step "8. joao (68) and lucia (exactly 60 on the event day) claim"
for H in joao lucia; do
  hp input "$H" 1
  npx ctg zk prove main
  hp claim --source "$SOURCE" --network "$NET"
done

step "9. maria (36) and pedro (60 one day too late) cannot even produce a proof"
for H in maria pedro; do
  hp input "$H" 1
  if npx ctg zk prove main >/dev/null 2>&1; then echo "UNEXPECTED: proof for $H"; exit 1; fi
  echo "✔ $H: witness generation refused (eligibility constraint)"
done

step "10. On-chain state"
npx ctg read verifier.claims --network "$NET" --no-resolve-aliases -- --event_id 1
npx ctg status --network "$NET"
echo
echo "Every claim attempt above is recorded in evidence/claims/."
echo "Web app: npm run relayer  (terminal 1)  +  npm run dev  (terminal 2)"
