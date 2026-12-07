import type { EventInfo } from "../../shared/halfpass";
import type { ClaimResult } from "../lib/api";
import { formatDate, short, ticketCode } from "../lib/format";

export type TicketStage = "blank" | "event" | "proving" | "sealed" | "checking" | "accepted" | "rejected";

interface Props {
  stage: TicketStage;
  holder?: string;
  event?: (EventInfo & { id: number }) | null;
  nullifier?: string;
  result?: ClaimResult | null;
  txUrl?: string;
}

/** A small woodcut-style Caatinga sun, drawn as a single path so it prints like ink. */
function Sun() {
  const rays = Array.from({ length: 12 }, (_, i) => {
    const a = (i * Math.PI) / 6;
    const [x1, y1, x2, y2] = [24 + Math.cos(a) * 13, 24 + Math.sin(a) * 13, 24 + Math.cos(a) * 21, 24 + Math.sin(a) * 21];
    return `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }).join("");
  return (
    <svg className="ticket__sun" viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">
      <circle cx="24" cy="24" r="9" fill="currentColor" />
      <path d={rays} stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const STATUS: Record<TicketStage, string> = {
  blank: "Load a credential to start.",
  event: "Waiting for your proof.",
  proving: "Sealing the proof on this device…",
  sealed: "Proof sealed. Ready to claim.",
  checking: "The contract is checking it on Stellar…",
  accepted: "Accepted by the Soroban contract",
  rejected: "Refused by the contract",
};

/** The live ticket: fills in as the holder moves through the flow, stamped when the contract accepts. */
export function Ticket({ stage, holder, event, nullifier, result, txUrl }: Props) {
  const [title, city] = (event?.name ?? "").split(" — ");
  const accepted = result?.status === "accepted" ? result : null;
  const rejected = result?.status === "rejected" ? result : null;
  return (
    <article
      className={`ticket ticket--${stage}`}
      data-testid={accepted ? "ticket" : undefined}
      aria-label="Your ticket"
      aria-live="polite"
    >
      <div className="ticket__body">
        <header className="ticket__head">
          <Sun />
          <div>
            <p className="ticket__kind">Admit one</p>
            <p className="ticket__brand">HalfPass</p>
          </div>
        </header>

        {event ? (
          <>
            <h3 className="ticket__event">{title}</h3>
            <p className="ticket__meta">
              {city ? `${city}, ` : ""}
              {formatDate(event.date)}
            </p>
          </>
        ) : (
          <>
            <span className="ticket__blank ticket__blank--lg" />
            <span className="ticket__blank" />
          </>
        )}

        <dl className="ticket__fields">
          <dt>Holder</dt>
          <dd>{holder ? "Anonymous" : "—"}</dd>
          <dt>Entitlement</dt>
          <dd>{event ? "Half price: student or 60+" : "—"}</dd>
          <dt>Proof</dt>
          <dd className="mono">{nullifier ? short(nullifier, 8, 6) : "—"}</dd>
        </dl>

        <p className={`ticket__status${accepted ? " is-ok" : rejected ? " is-bad" : ""}`}>
          {STATUS[stage]}
          {rejected ? `: Error #${rejected.code ?? "?"} ${rejected.error}` : ""}
        </p>
        {accepted && txUrl ? (
          <p className="ticket__tx">
            <a className="mono" href={txUrl} target="_blank" rel="noreferrer">
              Transaction {short(accepted.txHash, 8, 6)}
            </a>
            {accepted.ledger ? <span>, ledger {accepted.ledger}</span> : null}
          </p>
        ) : null}

        {accepted ? (
          <span className="stamp" aria-hidden="true">
            Meia
            <small>50% off</small>
          </span>
        ) : null}
        {rejected ? (
          <span className="stamp stamp--void" aria-hidden="true">
            Void
          </span>
        ) : null}
      </div>

      <footer className="ticket__stub">
        <span>Ticket code</span>
        <strong className="mono" data-testid={accepted ? "ticket-code" : undefined}>
          {accepted ? ticketCode(accepted.nullifier) : "····-····"}
        </strong>
        <span>{accepted ? "Derived from the nullifier. Nobody can tell it is yours." : "Issued when the contract accepts."}</span>
      </footer>
    </article>
  );
}
