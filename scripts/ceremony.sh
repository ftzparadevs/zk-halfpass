#!/usr/bin/env bash
# Multi-party Groth16 ceremony for the HalfPass circuit (BLS12-381), sealed with
# a public randomness beacon: the hash of a Stellar mainnet ledger announced
# (committed and pushed) before it closed. See docs/CEREMONY.md.
#
#   bash scripts/ceremony.sh phase1                 new powers of tau + first contribution
#   bash scripts/ceremony.sh contribute1 "<name>"   another phase-1 contribution (optional)
#   bash scripts/ceremony.sh seal1 <ledger>         phase-1 beacon, prepare phase 2, groth16 setup
#   bash scripts/ceremony.sh contribute2 "<name>"   phase-2 contribution (at least one)
#   bash scripts/ceremony.sh seal2 <ledger>         phase-2 beacon, export the key, ctg zk import-ceremony
#
# Each contribution's entropy comes from /dev/urandom and is never written to disk.
set -euo pipefail
cd "$(dirname "$0")/.."
POWER=12                      # 2^12 >= 2 x 2757 constraints (same rule as ctg zk build)
W=ceremony/work               # intermediate files (gitignored)
T=ceremony/transcript         # verification logs (committed)
R1CS=.artifacts/zk/main/main.r1cs
mkdir -p "$W" "$T"
snark() { npx snarkjs "$@"; }
entropy() { head -c 64 /dev/urandom | base64 -w0; }
latest() { ls "$W"/$1 2>/dev/null | sort | tail -1; }
next() { printf '%s/%s_%04d.%s' "$W" "$1" "$(( $(ls "$W"/$1_*."$2" 2>/dev/null | wc -l) ))" "$2"; }
beacon() {
  local h
  h=$(curl -fsS "https://horizon.stellar.org/ledgers/$1" | python3 -c 'import json,sys; print(json.load(sys.stdin)["hash"])') \
    || { echo "Ledger $1 is not closed yet (or Horizon is unreachable). Try again in a few seconds." >&2; exit 1; }
  echo "Stellar mainnet ledger $1 hash: $h" >&2
  echo "$h"
}

case "${1:-}" in
  phase1)
    [ -z "$(latest 'pot_*.ptau')" ] || { echo "phase 1 already started in $W" >&2; exit 1; }
    snark powersoftau new bls12-381 "$POWER" "$W/pot_0000.ptau" -v
    snark powersoftau contribute "$W/pot_0000.ptau" "$W/pot_0001.ptau" --name="${2:-HalfPass author}" -e="$(entropy)" -v
    ;;
  contribute1)
    in=$(latest 'pot_*.ptau'); out=$(next pot ptau)
    snark powersoftau contribute "$in" "$out" --name="${2:?name}" -e="$(entropy)" -v
    ;;
  seal1)
    h=$(beacon "${2:?ledger}")
    in=$(latest 'pot_*.ptau')
    snark powersoftau beacon "$in" "$W/pot_beacon.ptau" "$h" 10 --name="Stellar mainnet ledger $2" -v
    snark powersoftau prepare phase2 "$W/pot_beacon.ptau" "$W/pot${POWER}_final.ptau" -v
    snark powersoftau verify "$W/pot${POWER}_final.ptau" 2>&1 | tee "$T/phase1-verify.log"
    snark groth16 setup "$R1CS" "$W/pot${POWER}_final.ptau" "$W/zkey_0000.zkey"
    ;;
  contribute2)
    in=$(latest 'zkey_*.zkey'); out=$(next zkey zkey)
    snark zkey contribute "$in" "$out" --name="${2:?name}" -e="$(entropy)" -v
    ;;
  seal2)
    h=$(beacon "${2:?ledger}")
    in=$(latest 'zkey_*.zkey')
    mkdir -p "$W/final"
    snark zkey beacon "$in" "$W/final/circuit_final.zkey" "$h" 10 --name="Stellar mainnet ledger $2" -v
    snark zkey export verificationkey "$W/final/circuit_final.zkey" "$W/final/verification_key.json"
    cp "$W/pot${POWER}_final.ptau" "$W/final/"
    snark zkey verify "$R1CS" "$W/final/pot${POWER}_final.ptau" "$W/final/circuit_final.zkey" 2>&1 | tee "$T/phase2-verify.log"
    npx ctg zk import-ceremony main --ceremony "$W/final" \
      --ceremony-name "HalfPass BLS12-381 ceremony (Stellar beacon)" \
      --participants "$(grep -c 'contribution #' "$T/phase2-verify.log" || echo 1)" \
      --source-url "https://github.com/ftzparadevs/zk-halfpass/tree/main/ceremony"
    npx ctg zk verify-ceremony main 2>&1 | tee "$T/ctg-verify-ceremony.log"
    ;;
  *) sed -n '2,13p' "$0"; exit 1 ;;
esac
