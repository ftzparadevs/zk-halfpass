import { useCallback, useEffect, useState } from "react";
import { ClaimFlow } from "./components/ClaimFlow";
import { ContractCard } from "./components/ContractCard";
import { Registry } from "./components/Registry";
import { explorer, fetchClaims, fetchState, type ChainState, type ClaimRecord } from "./lib/api";

/** Festa junina pennant string: the one decorative flourish, drawn once across the top. */
function Bandeirinhas() {
  const colors = ["#C2372B", "#F1D27A", "#4E9A5B", "#3E6FB0", "#E58A3A"];
  const n = 36;
  return (
    <svg className="bandeirinhas" viewBox={`0 0 ${n * 40} 34`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`M0 4 Q ${n * 20} 14 ${n * 40} 4`} stroke="#F3EBDD" strokeOpacity="0.35" fill="none" />
      {Array.from({ length: n }, (_, i) => {
        const x = i * 40 + 6;
        const y = 4 + 10 * (1 - ((2 * (i + 0.5)) / n - 1) ** 2) * 0.9;
        return <path key={i} d={`M${x} ${y} L${x + 28} ${y} L${x + 14} ${y + 22} Z`} fill={colors[i % colors.length]} />;
      })}
    </svg>
  );
}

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

  const intro = (
    <section className="hero" aria-labelledby="hero-title">
      <h1 id="hero-title">
        Half price.
        <br />
        No ID at the door.
      </h1>
      <p className="hero__lead">
        In Brazil, students and people over 60 have a legal right to pay half for concerts, cinema and festivals: the{" "}
        <i lang="pt-BR">meia-entrada</i>. Today you prove it by handing over an ID with your name, tax number and birth date.
      </p>
      <p className="hero__lead">
        HalfPass proves the right and nothing else. Your browser makes a zero-knowledge proof, and a Stellar smart contract checks
        it, once per person per event.
      </p>
      {totalClaims ? (
        <p className="hero__proof">
          <strong>{totalClaims}</strong> tickets claimed on Stellar testnet so far, with no personal data on-chain.
        </p>
      ) : null}
    </section>
  );

  return (
    <>
      <a className="skip" href="#claim">
        Skip to the claim
      </a>
      <Bandeirinhas />
      <div className="app">
        <header className="topbar">
          <a className="brand" href="/" aria-label="HalfPass home">
            <span className="brand__mark" aria-hidden="true">
              ½
            </span>
            HalfPass
          </a>
          <div className="topbar__meta">
            <span className={`status ${state ? "status--live" : stateError ? "status--down" : ""}`} data-testid="network-status" role="status">
              <span className="status__dot" aria-hidden="true" />
              {state ? `Live on ${state.network}, contract v${state.version}` : stateError ? "Relayer offline. Start it with npm run relayer." : "Connecting…"}
            </span>
            {state ? (
              <a className="topbar__link" href={explorer(state.network).contract(state.contractId)} target="_blank" rel="noreferrer">
                View contract
              </a>
            ) : null}
          </div>
        </header>

        <main>
          <ClaimFlow
            state={state}
            intro={intro}
            onClaimed={(claim) => {
              setHighlight(claim.nullifier);
              setState(
                (st) => st && { ...st, events: st.events.map((e) => (e.id === claim.eventId ? { ...e, claims: e.claims + 1 } : e)) }
              );
              // Show it at once; the relayer's next answer (indexed events) confirms it.
              setClaims((c) => (c?.some((x) => x.nullifier === claim.nullifier) ? c : [claim, ...(c ?? [])]));
              setTimeout(() => void refresh(), 500);
              setTimeout(() => void refresh(), 8000);
            }}
          />

          <section className="ledger" aria-labelledby="ledger-title">
            <div className="ledger__intro">
              <h2 id="ledger-title">What the blockchain knows</h2>
              <p>
                Every accepted proof leaves one public record: an event, a one-time nullifier and a transaction. No name, no birth
                date, no category, and nothing that links two claims to the same person.
              </p>
            </div>
            <Registry state={state} claims={claims} highlight={highlight} />
            <ContractCard state={state} error={stateError} />
          </section>
        </main>

        <footer className="footer">
          <p>HalfPass, built with Caatinga for the Caatinga Bounties Zero-Knowledge &amp; Privacy track. GPL-3.0.</p>
          <p>
            Testnet demo with a single-party development trusted setup. Read <code>docs/THREAT_MODEL.md</code> before any production
            use.
          </p>
        </footer>
      </div>
    </>
  );
}
