import { explorer, type ChainState } from "../lib/api";
import { formatDate, short } from "../lib/format";

export function ContractCard({ state, error }: { state: ChainState | null; error: string | null }) {
  if (error) {
    return (
      <aside className="contract">
        <h3>The contract</h3>
        <p className="alert alert--error">{error}</p>
      </aside>
    );
  }
  if (!state) return <aside className="contract contract--loading" aria-busy="true" />;
  const link = explorer(state.network);
  return (
    <aside className="contract" aria-labelledby="contract-title">
      <h3 id="contract-title">The contract</h3>
      <p>Deployed and upgraded with Caatinga. The verification key is compiled into it, so nobody can swap it.</p>
      <dl className="contract__facts">
        <dt>Address</dt>
        <dd>
          <a className="mono" href={link.contract(state.contractId)} target="_blank" rel="noreferrer">
            {short(state.contractId, 6, 6)}
          </a>
        </dd>
        <dt>Version</dt>
        <dd>v{state.version}</dd>
        {state.wasmHash ? (
          <>
            <dt>WASM hash</dt>
            <dd className="mono">{short(state.wasmHash, 8, 6)}</dd>
          </>
        ) : null}
        <dt>Issuer root</dt>
        <dd className="mono" title={state.root ?? ""}>
          {state.root ? short(state.root, 8, 6) : "not set"}
        </dd>
        <dt>Proof system</dt>
        <dd>Groth16 on BLS12-381</dd>
      </dl>
      <table className="contract__events">
        <caption>Events and their age rule</caption>
        <thead>
          <tr>
            <th scope="col">Event</th>
            <th scope="col">60+ if born by</th>
            <th scope="col" className="num">
              Claims
            </th>
          </tr>
        </thead>
        <tbody>
          {state.events.map((e) => (
            <tr key={e.id}>
              <td>
                {e.name.split(" — ")[0]}
                <span>{formatDate(e.date)}</span>
              </td>
              <td>{e.onchainCutoff ? formatDate(e.onchainCutoff) : <span className="warn">not on-chain</span>}</td>
              <td className="num">{e.claims}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </aside>
  );
}
