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
