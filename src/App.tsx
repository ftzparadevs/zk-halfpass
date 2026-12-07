import { useCallback, useEffect, useState } from "react";
import { ClaimFlow } from "./components/ClaimFlow";
import { ContractCard } from "./components/ContractCard";
import { Registry } from "./components/Registry";
import { fetchClaims, fetchState, type ChainState, type ClaimRecord } from "./lib/api";

export default function App() {
  const [state, setState] = useState<ChainState | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [claims, setClaims] = useState<ClaimRecord[] | null>(null);
  const [highlight, setHighlight] = useState<string | undefined>();

  const refresh = useCallback(async () => {
    try {
      setState(await fetchState());
      setStateError(null);
    } catch (e) {
      setStateError((e as Error).message);
    }
    fetchClaims().then(setClaims).catch(() => setClaims((c) => c ?? []));
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark" aria-hidden>
            ½
          </span>
          <div>
            <h1>HalfPass</h1>
            <p>Anonymous half-price tickets on Stellar</p>
          </div>
        </div>
        <nav className="topbar__meta">
          <span className="pill">Zero-knowledge · Soroban · Caatinga</span>
        </nav>
      </header>

      <section className="hero">
        <h2>
          Prove you have the right to a <em>meia-entrada</em>.<br />
          Reveal nothing else.
        </h2>
        <p>
          In Brazil, students and people aged 60+ pay half price for culture and events. Today that means handing over your
          ID: name, tax number, birth date, school. HalfPass replaces it with a zero-knowledge proof that a Soroban contract
          checks on-chain, once per person per event.
        </p>
      </section>

      <main className="grid">
        <div className="col">
          <ClaimFlow
            state={state}
            onClaimed={(n) => {
              setHighlight(n);
              // The RPC event index lags a ledger or two behind.
              setTimeout(() => void refresh(), 500);
              setTimeout(() => void refresh(), 8000);
            }}
          />
        </div>
        <div className="col">
          <ContractCard state={state} error={stateError} />
          <Registry state={state} claims={claims} highlight={highlight} />
        </div>
      </main>

      <footer className="footer">
        Testnet demo with a development trusted setup. See <code>docs/THREAT_MODEL.md</code> before any production use.
      </footer>
    </div>
  );
}
