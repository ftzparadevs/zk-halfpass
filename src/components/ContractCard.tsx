import { explorer, type ChainState } from "../lib/api";
import { formatDate, short } from "../lib/format";

export function ContractCard({ state, error }: { state: ChainState | null; error: string | null }) {
  if (error) {
    return (
      <section className="card">
        <p className="eyebrow">Contract</p>
        <p className="alert alert--error">{error}</p>
      </section>
    );
  }
  if (!state) return <section className="card skeleton" aria-busy="true" />;
  const link = explorer(state.network);
  return (
    <section className="card" aria-labelledby="contract-title">
      <header className="card__head">
        <div>
          <p className="eyebrow">Soroban contract · deployed with Caatinga</p>
          <h2 id="contract-title">Verifier v{state.version}</h2>
        </div>
        <span className="pill pill--ok">{state.network}</span>
      </header>
      <dl className="facts">
        <dt>Contract ID</dt>
        <dd>
          <a className="mono" href={link.contract(state.contractId)} target="_blank" rel="noreferrer">
            {short(state.contractId, 8, 6)} ↗
          </a>
        </dd>
        {state.wasmHash ? (
          <>
            <dt>WASM hash</dt>
            <dd className="mono">{short(state.wasmHash, 8, 6)}</dd>
          </>
        ) : null}
        <dt>Issuer root</dt>
        <dd className="mono" title={state.root ?? ""}>{state.root ? short(state.root, 10, 6) : "not set"}</dd>
        <dt>Proof system</dt>
        <dd>Groth16 · BLS12-381 · embedded VK</dd>
      </dl>
      <table className="events">
        <thead>
          <tr>
            <th>Event</th>
            <th>Date</th>
            <th>Seniors born by</th>
            <th>Claims</th>
          </tr>
        </thead>
        <tbody>
          {state.events.map((e) => (
            <tr key={e.id}>
              <td>{e.name}</td>
              <td>{formatDate(e.date)}</td>
              <td>{e.onchainCutoff ? formatDate(e.onchainCutoff) : <span className="warn">not on-chain</span>}</td>
              <td className="num">{e.claims}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
