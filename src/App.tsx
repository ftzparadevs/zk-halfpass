import { useCallback, useEffect, useState } from "react";
import { ClaimFlow } from "./components/ClaimFlow";
import { ContractCard } from "./components/ContractCard";
import { Registry } from "./components/Registry";
import { explorer, fetchClaims, fetchState, type ChainState, type ClaimRecord } from "./lib/api";

const HOW = [
  { icon: "🏛️", title: "Issuer attests", text: "A student union or city hall adds a hashed credential to a Merkle tree and publishes only the root." },
  { icon: "🔐", title: "You prove, privately", text: "Your browser proves “I am in the tree and I am a student or 60+”, with no name, no birth date and no category." },
  { icon: "⛓️", title: "Soroban verifies", text: "The contract checks the Groth16 proof on-chain and burns a nullifier, so each person gets one ticket per event." },
];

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
    fetchClaims()
      // Keep just-accepted claims that are newer than this (possibly stale) answer.
      .then((rows) =>
        setClaims((prev) => [
          ...(prev ?? []).filter((p) => p.ledger > (rows[0]?.ledger ?? 0) && !rows.some((r) => r.nullifier === p.nullifier)),
          ...rows,
        ])
      )
      .catch(() => setClaims((c) => c ?? []));
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  // The registry (claimed events, v1 included) is the public record; counters are the fallback.
  const totalClaims = claims?.length ?? state?.events.reduce((n, e) => n + e.claims, 0);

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
        <nav className="topbar__meta" aria-label="Status">
          <span className={`status ${state ? "status--live" : stateError ? "status--down" : ""}`} data-testid="network-status">
            <span className="status__dot" aria-hidden />
            {state ? `${state.network} · contract v${state.version}` : stateError ? "relayer offline" : "connecting…"}
          </span>
          {state ? (
            <a className="pill" href={explorer(state.network).contract(state.contractId)} target="_blank" rel="noreferrer">
              View contract ↗
            </a>
          ) : null}
        </nav>
      </header>

      <section className="hero">
        <p className="eyebrow">Zero-knowledge · Soroban · built with Caatinga</p>
        <h2>
          Prove your right to a <em>meia-entrada</em>.
          <br />
          Reveal nothing else.
        </h2>
        <p className="hero__lead">
          In Brazil, students and people aged 60+ pay half price for culture and events. Today that means showing an ID with
          your name, tax number, birth date and school. HalfPass replaces it with a zero-knowledge proof that a Soroban contract
          verifies on-chain, once per person per event.
        </p>
        <ul className="stats" aria-label="Key facts">
          <li>
            <strong>~0.6 s</strong>
            <span>proof in your browser</span>
          </li>
          <li>
            <strong>0</strong>
            <span>personal data on-chain</span>
          </li>
          <li>
            <strong>1</strong>
            <span>ticket per person per event</span>
          </li>
          <li>
            <strong>{totalClaims ?? "–"}</strong>
            <span>claims verified on testnet</span>
          </li>
        </ul>
      </section>

      <section className="how" aria-label="How it works">
        {HOW.map((h, i) => (
          <div className="how__item" key={h.title}>
            <span className="how__icon" aria-hidden>
              {h.icon}
            </span>
            <div>
              <h3>
                <span className="how__n">{i + 1}</span> {h.title}
              </h3>
              <p>{h.text}</p>
            </div>
          </div>
        ))}
      </section>

      <main className="grid">
        <div className="col">
          <ClaimFlow
            state={state}
            onClaimed={(claim) => {
              setHighlight(claim.nullifier);
              setState((st) =>
                st && { ...st, events: st.events.map((e) => (e.id === claim.eventId ? { ...e, claims: e.claims + 1 } : e)) }
              );
              // Show it at once; the relayer's next answer (indexed events) confirms it.
              setClaims((c) => (c?.some((x) => x.nullifier === claim.nullifier) ? c : [claim, ...(c ?? [])]));
              setTimeout(() => void refresh(), 500);
              setTimeout(() => void refresh(), 8000);
            }}
          />
        </div>
        <div className="col col--sticky">
          <ContractCard state={state} error={stateError} />
          <Registry state={state} claims={claims} highlight={highlight} />
        </div>
      </main>

      <footer className="footer">
        <p>
          HalfPass · Caatinga Bounties, Zero-Knowledge &amp; Privacy track · GPL-3.0
        </p>
        <p className="muted">
          Testnet demo with a single-party development trusted setup. Read <code>docs/THREAT_MODEL.md</code> before any production
          use.
        </p>
      </footer>
    </div>
  );
}
