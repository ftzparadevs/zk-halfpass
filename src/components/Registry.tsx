import { explorer, type ChainState, type ClaimRecord } from "../lib/api";
import { ago, short, ticketCode } from "../lib/format";

export function Registry({ state, claims, highlight }: { state: ChainState | null; claims: ClaimRecord[] | null; highlight?: string }) {
  const name = (id: number) => (state?.events.find((e) => e.id === id)?.name ?? `Event ${id}`).split(" — ")[0];
  const link = explorer(state?.network ?? "testnet");
  return (
    <div className="registry" aria-label="Public claim registry">
      <p className="registry__count">
        {claims ? `${claims.length} ${claims.length === 1 ? "claim" : "claims"}, newest first` : "Loading claims…"}
      </p>
      {claims && claims.length === 0 ? <p className="empty">No claims yet. Be the first: claim a ticket above.</p> : null}
      <div className="registry__scroll">
        <table className="registry__table">
          <thead>
            <tr>
              <th scope="col">Event</th>
              <th scope="col">Ticket code</th>
              <th scope="col" className="col-null">Nullifier</th>
              <th scope="col">Transaction</th>
              <th scope="col">When</th>
            </tr>
          </thead>
          <tbody>
            {(claims ?? []).map((c) => (
              <tr key={c.nullifier} className={c.nullifier === highlight ? "is-new" : undefined} data-testid="registry-row">
                <td>{name(c.eventId)}</td>
                <td className="mono code">{ticketCode(c.nullifier)}</td>
                <td className="mono col-null" title={c.nullifier}>
                  {short(c.nullifier, 8, 6)}
                </td>
                <td>
                  <a className="mono" href={link.tx(c.txHash)} target="_blank" rel="noreferrer">
                    {short(c.txHash, 6, 4)}
                  </a>
                </td>
                <td className="num">{ago(c.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
