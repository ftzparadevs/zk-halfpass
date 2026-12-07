import { useEffect, useMemo, useState } from "react";
import { CATEGORY, FR_MODULUS, SIGNAL, isEligible, type Credential } from "../../shared/halfpass";
import { explorer, submitClaim, type ChainState, type ClaimResult } from "../lib/api";
import { formatDate, short } from "../lib/format";
import { parseCredential, proveEligibility, type ProofBundle } from "../lib/prover";
import { isClaimedOnChain } from "../caatinga";

type LoadedCredential = Credential & { holder?: string; profile?: string };
type Phase = "idle" | "proving" | "proved" | "submitting" | "done";

const ERROR_HELP: Record<string, string> = {
  AlreadyClaimed: "This credential was already used for this event. The nullifier is spent forever.",
  InvalidProof: "The pairing check failed: the proof does not match these public signals.",
  WrongRoot: "The proof was built against an old or foreign issuer tree.",
  WrongCutoff: "The proof used an age threshold different from the one the organizer registered.",
  UnknownEvent: "This event is not registered on-chain.",
  AlreadyInFlight: "A claim with this nullifier is being submitted right now.",
};

export function ClaimFlow({ state, onClaimed }: { state: ChainState | null; onClaimed: (nullifier: string) => void }) {
  const [demoWallets, setDemoWallets] = useState<{ name: string; profile: string }[]>([]);
  const [cred, setCred] = useState<LoadedCredential | null>(null);
  const [credError, setCredError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [eventId, setEventId] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [bundle, setBundle] = useState<ProofBundle | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [spent, setSpent] = useState<boolean | null>(null);
  const [tamper, setTamper] = useState(false);
  const [result, setResult] = useState<ClaimResult | null>(null);

  useEffect(() => {
    fetch("/demo-wallets/index.json")
      .then((r) => (r.ok ? r.json() : []))
      .then(setDemoWallets)
      .catch(() => setDemoWallets([]));
  }, []);

  useEffect(() => {
    if (state && eventId === null && state.events.length) setEventId(state.events[0].id);
  }, [state, eventId]);

  const event = state?.events.find((e) => e.id === eventId) ?? null;
  const eligible = useMemo(() => (cred && event ? isEligible(cred, event.cutoff) : null), [cred, event]);

  function reset() {
    setPhase("idle");
    setBundle(null);
    setProofError(null);
    setResult(null);
    setSpent(null);
    setTamper(false);
  }

  function loadCredential(raw: unknown, label?: string) {
    try {
      const c = parseCredential(raw);
      setCred({ ...c, holder: c.holder ?? label });
      setCredError(null);
      setRevealed(false);
      reset();
    } catch (e) {
      setCred(null);
      setCredError((e as Error).message);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    try {
      loadCredential(JSON.parse(await file.text()), file.name.replace(/\.json$/, ""));
    } catch {
      setCredError("This file is not valid JSON.");
    }
  }

  async function loadDemo(name: string) {
    if (!name) return;
    const res = await fetch(`/demo-wallets/${encodeURIComponent(name)}.json`);
    loadCredential(await res.json(), name);
  }

  async function prove() {
    if (!cred || !event) return;
    reset();
    setPhase("proving");
    try {
      const b = await proveEligibility(cred, event.id, event);
      setBundle(b);
      setPhase("proved");
      isClaimedOnChain(b.publicSignals[SIGNAL.NULLIFIER]).then(setSpent).catch(() => setSpent(null));
    } catch (e) {
      setProofError((e as Error).message);
      setPhase("idle");
    }
  }

  async function submit() {
    if (!bundle) return;
    setPhase("submitting");
    const signals = [...bundle.publicSignals];
    if (tamper) signals[SIGNAL.NULLIFIER] = String((BigInt(signals[SIGNAL.NULLIFIER]) + 1n) % FR_MODULUS);
    const r = await submitClaim(bundle.proof, signals);
    setResult(r);
    setPhase("done");
    if (r.status === "accepted") {
      setSpent(true);
      onClaimed(r.nullifier);
    }
  }

  const link = explorer(state?.network ?? "testnet");
  const busy = phase === "proving" || phase === "submitting";

  return (
    <section className="card flow" aria-labelledby="flow-title">
      <header className="card__head">
        <div>
          <p className="eyebrow">Holder · runs entirely in your browser</p>
          <h2 id="flow-title">Claim a half-price ticket</h2>
        </div>
      </header>

      {/* 1. credential */}
      <div className="step">
        <div className="step__num">1</div>
        <div className="step__body">
          <h3>Load your credential</h3>
          <p className="muted">Issued by a student union or city hall. It stays on this device.</p>
          <div className="row">
            <label className="button button--ghost">
              Import credential file
              <input type="file" accept="application/json,.json" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
            </label>
            {demoWallets.length ? (
              <select aria-label="Demo credential" defaultValue="" onChange={(e) => void loadDemo(e.target.value)}>
                <option value="" disabled>
                  or pick a testnet demo holder…
                </option>
                {demoWallets.map((w) => (
                  <option key={w.name} value={w.name}>
                    {w.name}: {w.profile}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
          {credError ? <p className="alert alert--error">{credError}</p> : null}
          {cred ? (
            <div className="private">
              <div className="private__head">
                <span>
                  🔒 Private to this device{cred.holder ? <> · <strong>{cred.holder}</strong></> : null}
                </span>
                <button type="button" className="link" onClick={() => setRevealed((v) => !v)}>
                  {revealed ? "hide" : "reveal"}
                </button>
              </div>
              <dl className="facts facts--tight">
                <dt>Secret</dt>
                <dd className="mono">{revealed ? short(cred.secret, 10, 6) : "••••••••••••"}</dd>
                <dt>Birth date</dt>
                <dd>{revealed ? formatDate(cred.birthDate) : "••••••"}</dd>
                <dt>Category</dt>
                <dd>{revealed ? (cred.category === CATEGORY.STUDENT ? "Student" : "General public") : "••••••"}</dd>
                <dt>Leaf</dt>
                <dd>{revealed ? `#${cred.leafIndex} of 256` : "••"}</dd>
              </dl>
            </div>
          ) : null}
        </div>
      </div>

      {/* 2. event */}
      <div className="step">
        <div className="step__num">2</div>
        <div className="step__body">
          <h3>Choose the event</h3>
          <select aria-label="Event" value={eventId ?? ""} onChange={(e) => { setEventId(Number(e.target.value)); reset(); }} disabled={!state}>
            {state?.events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}: {formatDate(e.date)}
              </option>
            ))}
          </select>
          {event ? (
            <p className="muted">
              Eligible: students, or anyone born on or before <strong>{formatDate(event.cutoff)}</strong> (60+ on the event day).
            </p>
          ) : null}
          {cred && event && eligible !== null ? (
            <p className={eligible ? "hint hint--ok" : "hint hint--warn"}>
              {eligible
                ? `Local pre-check: eligible as ${cred.category === CATEGORY.STUDENT ? "a student" : "a senior"}.`
                : "Local pre-check: not eligible. You can still try, and the circuit will refuse to produce a proof."}
            </p>
          ) : null}
        </div>
      </div>

      {/* 3. prove */}
      <div className="step">
        <div className="step__num">3</div>
        <div className="step__body">
          <h3>Generate the zero-knowledge proof</h3>
          <p className="muted">Groth16 over BLS12-381, computed here. Nothing is sent while proving.</p>
          <button type="button" className="button" onClick={() => void prove()} disabled={!cred || !event || busy}>
            {phase === "proving" ? <span className="spinner">Proving…</span> : "Generate proof"}
          </button>
          {proofError ? <p className="alert alert--error">{proofError}</p> : null}
          {bundle ? (
            <div className="proof">
              <p className="hint hint--ok">
                ✔ Proof generated in {(bundle.timings.witnessAndProofMs / 1000).toFixed(2)} s · verified locally with the contract's
                key in {bundle.timings.verifyMs.toFixed(0)} ms
              </p>
              <p className="muted small">This is everything that will be made public:</p>
              <table className="signals">
                <tbody>
                  <tr>
                    <th>nullifier</th>
                    <td className="mono">{short(bundle.publicSignals[0], 14, 8)}</td>
                    <td className="muted">one-time tag for this event, unlinkable to you</td>
                  </tr>
                  <tr>
                    <th>root</th>
                    <td className="mono">{short(bundle.publicSignals[1], 14, 8)}</td>
                    <td className="muted">the issuer's published credential tree</td>
                  </tr>
                  <tr>
                    <th>eventId</th>
                    <td className="mono">{bundle.publicSignals[2]}</td>
                    <td className="muted">which event</td>
                  </tr>
                  <tr>
                    <th>cutoff</th>
                    <td className="mono">{bundle.publicSignals[3]}</td>
                    <td className="muted">the age rule, pinned by the contract</td>
                  </tr>
                </tbody>
              </table>
              {spent === true && phase !== "done" ? (
                <p className="hint hint--warn">Read from the contract: this nullifier is already spent. Submitting will be rejected.</p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* 4. submit */}
      <div className="step">
        <div className="step__num">4</div>
        <div className="step__body">
          <h3>Submit through the relayer</h3>
          <p className="muted">No wallet needed: the relayer pays the fee, so your account is never linked to the claim.</p>
          <div className="row">
            <button type="button" className="button button--accent" onClick={() => void submit()} disabled={!bundle || busy}>
              {phase === "submitting" ? <span className="spinner">Verifying on Stellar…</span> : "Claim on-chain"}
            </button>
            <label className="toggle">
              <input type="checkbox" checked={tamper} onChange={(e) => setTamper(e.target.checked)} disabled={!bundle || busy} />
              Attack demo: forge the nullifier
            </label>
          </div>
          {result?.status === "accepted" ? (
            <div className="alert alert--ok">
              <strong>Claim accepted by the contract.</strong> Half-price ticket unlocked.
              <br />
              <a className="mono" href={link.tx(result.txHash)} target="_blank" rel="noreferrer">
                tx {short(result.txHash, 10, 8)} ↗
              </a>
              {result.ledger ? <span className="muted"> · ledger {result.ledger}</span> : null}
            </div>
          ) : null}
          {result?.status === "rejected" ? (
            <div className="alert alert--error">
              <strong>
                Rejected by the contract: {result.code !== null ? `#${result.code} ` : ""}
                {result.error}
              </strong>
              <br />
              {ERROR_HELP[result.error] ?? result.detail ?? ""}
            </div>
          ) : null}
          {result?.status === "error" ? <div className="alert alert--error">Relayer error: {result.error}</div> : null}
        </div>
      </div>
    </section>
  );
}
