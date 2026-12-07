import { explorer, type ChainState, type ClaimRecord } from "../lib/api";
import { ago, short, ticketCode } from "../lib/format";

export function Registry({ state, claims, highlight }: { state: ChainState | null; claims: ClaimRecord[] | null; highlight?: string }) {
  const name = (id: number) => state?.events.find((e) => e.id === id)?.name ?? `Event ${id}`;
  const link = explorer(state?.network ?? "testnet");
  return (
    <section className="card registry" aria-labelledby="registry-title">
      <header className="card__head">
        <div>
          <p className="eyebrow">Public claim registry</p>
          <h2 id="registry-title">What the blockchain knows</h2>
        </div>
        <span className="pill">{claims ? `${claims.length} claims` : "loading…"}</span>
      </header>
      <p className="muted">
        Every accepted proof emits a <code>claimed</code> event. No name, no birth date, no category: only an
        unlinkable nullifier, the issuer root it was checked against and the transaction.
      </p>
      {claims && claims.length === 0 ? <p className="empty">No claims yet.</p> : null}
      <ol className="registry__list">
        {(claims ?? []).map((c) => (
          <li key={c.nullifier} className={c.nullifier === highlight ? "is-new" : undefined}>
            <div className="registry__event">
              {name(c.eventId)}
              <span className="registry__code mono">{ticketCode(c.nullifier)}</span>
            </div>
            <div className="registry__row">
              <span className="mono" title={c.nullifier}>
                nullifier {short(c.nullifier, 10, 6)}
              </span>
              <a className="mono" href={link.tx(c.txHash)} target="_blank" rel="noreferrer">
                tx {short(c.txHash, 6, 4)} ↗
              </a>
              <span className="muted">
                ledger {c.ledger} · {ago(c.at)}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
