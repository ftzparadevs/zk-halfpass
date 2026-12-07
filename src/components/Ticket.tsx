import type { EventInfo } from "../../shared/halfpass";
import { formatDate, short, ticketCode } from "../lib/format";

/** The "half-price ticket" the holder gets once the contract accepts the claim. */
export function Ticket({ event, nullifier, txHash, ledger, txUrl }: { event: EventInfo; nullifier: string; txHash: string; ledger?: number; txUrl: string }) {
  return (
    <div className="ticket" role="status" data-testid="ticket">
      <div className="ticket__main">
        <p className="ticket__badge">MEIA-ENTRADA · 50% OFF</p>
        <h4>{event.name}</h4>
        <p className="muted">{formatDate(event.date)}</p>
        <p className="ticket__ok">✔ Accepted by the Soroban contract</p>
        <a className="mono small" href={txUrl} target="_blank" rel="noreferrer">
          tx {short(txHash, 10, 8)} ↗
        </a>
        {ledger ? <span className="muted small"> · ledger {ledger}</span> : null}
      </div>
      <div className="ticket__stub">
        <span className="muted small">ticket code</span>
        <strong className="mono">{ticketCode(nullifier)}</strong>
        <span className="muted small">derived from the nullifier, so it is anonymous</span>
      </div>
    </div>
  );
}
