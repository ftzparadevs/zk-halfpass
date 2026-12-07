import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CATEGORY, FR_MODULUS, SIGNAL, isEligible, type Credential } from "../../shared/halfpass";
import { explorer, submitClaim, type ChainState, type ClaimRecord, type ClaimResult } from "../lib/api";
import { formatDate, initials, short } from "../lib/format";
import { parseCredential, proveEligibility, type ProofBundle, type ProveProgress } from "../lib/prover";
import { isClaimedOnChain } from "../caatinga";
import { Ticket } from "./Ticket";

type LoadedCredential = Credential & { holder?: string; profile?: string };
type Phase = "idle" | "proving" | "proved" | "submitting" | "done";
type StepState = "todo" | "active" | "done" | "error";

export const ERROR_HELP: Record<string, string> = {
  AlreadyClaimed: "This credential was already used for this event. A nullifier can be spent only once.",
  InvalidProof: "The Groth16 pairing check failed: the proof does not match these public signals.",
  WrongRoot: "The proof was built against an old or foreign issuer tree.",
  WrongCutoff: "The proof used an age threshold different from the one the organizer registered.",
  UnknownEvent: "This event is not registered on-chain.",
  AlreadyInFlight: "A claim with this nullifier is being submitted right now.",
};

function Step({ n, title, subtitle, state, children }: { n: number; title: string; subtitle?: string; state: StepState; children: ReactNode }) {
  return (
    <div className={`step step--${state}`} data-testid={`step-${n}`}>
      <div className="step__rail">
        <div className="step__num" aria-hidden>
          {state === "done" ? "✓" : state === "error" ? "!" : n}
        </div>
      </div>
      <div className="step__body">
        <h3>{title}</h3>
        {subtitle ? <p className="muted">{subtitle}</p> : null}
        {children}
      </div>
    </div>
  );
}

const STAGES: { key: ProveProgress["stage"]; label: string }[] = [
  { key: "download", label: "Load circuit and proving key" },
  { key: "prove", label: "Compute witness and Groth16 proof" },
  { key: "verify", label: "Verify locally with the contract's key" },
];

function ProvingPanel({ progress }: { progress: ProveProgress }) {
  const at = STAGES.findIndex((s) => s.key === progress.stage);
  return (
    <ol className="stages" aria-live="polite">
      {STAGES.map((s, i) => (
        <li key={s.key} className={i < at ? "is-done" : i === at ? "is-active" : undefined}>
          <span className="stages__dot" aria-hidden />
          {s.label}
          {i === at && s.key === "download" && progress.fraction !== undefined ? (
            <span className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.fraction * 100)}>
              <span style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function ClaimFlow({ state, onClaimed }: { state: ChainState | null; onClaimed: (claim: ClaimRecord) => void }) {
  const [demoWallets, setDemoWallets] = useState<{ name: string; profile: string }[]>([]);
  const [cred, setCred] = useState<LoadedCredential | null>(null);
  const [credError, setCredError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [eventId, setEventId] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<ProveProgress>({ stage: "download" });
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
    if (state && eventId === null && state.events.length) setEventId(state.events[state.events.length - 1].id);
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
    if (file.size > 64 * 1024) return setCredError("This file is too large to be a credential.");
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
      const b = await proveEligibility(cred, event.id, event, setProgress);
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
    setResult(null);
    const signals = [...bundle.publicSignals];
    if (tamper) signals[SIGNAL.NULLIFIER] = String((BigInt(signals[SIGNAL.NULLIFIER]) + 1n) % FR_MODULUS);
    const r = await submitClaim(bundle.proof, signals);
    setResult(r);
    setPhase("done");
    if (r.status === "accepted") {
      setSpent(true);
      onClaimed({
        eventId: Number(signals[SIGNAL.EVENT_ID]),
        nullifier: r.nullifier,
        root: signals[SIGNAL.ROOT],
        ledger: r.ledger ?? 0,
        at: new Date().toISOString(),
        txHash: r.txHash,
      });
    }
  }

  const link = explorer(state?.network ?? "testnet");
  const busy = phase === "proving" || phase === "submitting";
  const accepted = result?.status === "accepted" ? result : null;

  const s1: StepState = cred ? "done" : credError ? "error" : "active";
  const s2: StepState = !cred ? "todo" : event ? "done" : "active";
  const s3: StepState = !cred || !event ? "todo" : bundle ? "done" : proofError ? "error" : "active";
  const s4: StepState = !bundle ? "todo" : accepted ? "done" : result && result.status !== "accepted" ? "error" : "active";

  return (
    <section className="card flow" aria-labelledby="flow-title">
      <header className="card__head">
        <div>
          <p className="eyebrow">Holder · runs entirely in your browser</p>
          <h2 id="flow-title">Claim a half-price ticket</h2>
        </div>
        <span className="pill pill--ghost">no wallet needed</span>
      </header>

      <Step n={1} title="Load your credential" subtitle="Issued by a student union or city hall. It never leaves this device." state={s1}>
        <div className="row">
          <label className="button button--ghost">
            <span aria-hidden>⤒</span> Import credential file
            <input type="file" accept="application/json,.json" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
          </label>
          {demoWallets.length ? (
            <select aria-label="Demo credential" value={cred?.holder ?? ""} onChange={(e) => void loadDemo(e.target.value)}>
              <option value="" disabled>
                or pick a testnet demo holder…
              </option>
              {demoWallets.map((w) => (
                <option key={w.name} value={w.name}>
                  {w.name} · {w.profile}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        {credError ? <p className="alert alert--error">{credError}</p> : null}
        {cred ? (
          <div className="private" data-testid="credential">
            <div className="private__head">
              <span className="avatar" aria-hidden>
                {initials(cred.holder ?? "?")}
              </span>
              <div>
                <strong>{cred.holder ?? "Credential"}</strong>
                <span className="muted small"> · stored only in this tab</span>
              </div>
              <button type="button" className="link" onClick={() => setRevealed((v) => !v)} aria-pressed={revealed}>
                {revealed ? "Hide" : "Reveal"}
              </button>
            </div>
            <dl className="facts facts--tight">
              <dt>Secret</dt>
              <dd className="mono">{revealed ? short(cred.secret, 10, 6) : "••••••••••••••••"}</dd>
              <dt>Birth date</dt>
              <dd>{revealed ? formatDate(cred.birthDate) : "•• ••• ••••"}</dd>
              <dt>Category</dt>
              <dd>{revealed ? (cred.category === CATEGORY.STUDENT ? "Student" : "General public") : "••••••"}</dd>
              <dt>Credential slot</dt>
              <dd>{revealed ? `#${cred.leafIndex} of 256` : "••"}</dd>
            </dl>
          </div>
        ) : null}
      </Step>

      <Step n={2} title="Choose the event" state={s2}>
        <select aria-label="Event" value={eventId ?? ""} onChange={(e) => { setEventId(Number(e.target.value)); reset(); }} disabled={!state}>
          {state?.events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name} · {formatDate(e.date)}
            </option>
          ))}
        </select>
        {event ? (
          <p className="muted small">
            Half price for students, or anyone born on or before <strong>{formatDate(event.cutoff)}</strong> (60+ on the event day).
          </p>
        ) : null}
        {cred && event && eligible !== null ? (
          <p className={eligible ? "hint hint--ok" : "hint hint--warn"} data-testid="precheck">
            {eligible
              ? `Local pre-check: eligible as ${cred.category === CATEGORY.STUDENT ? "a student" : "a senior"}.`
              : "Local pre-check: not eligible. Try anyway, and the circuit itself will refuse to produce a proof."}
          </p>
        ) : null}
      </Step>

      <Step n={3} title="Generate the zero-knowledge proof" subtitle="Groth16 over BLS12-381, computed on this device. Nothing is sent while proving." state={s3}>
        <button type="button" className="button" onClick={() => void prove()} disabled={!cred || !event || busy}>
          {phase === "proving" ? <span className="spinner">Proving…</span> : bundle ? "Prove again" : "Generate proof"}
        </button>
        {phase === "proving" ? <ProvingPanel progress={progress} /> : null}
        {proofError ? (
          <p className="alert alert--error" role="alert" data-testid="proof-error">
            {proofError}
          </p>
        ) : null}
        {bundle ? (
          <div className="proof" data-testid="proof">
            <div className="metrics">
              <div>
                <strong>{(bundle.timings.witnessAndProofMs / 1000).toFixed(2)} s</strong>
                <span>proof generated</span>
              </div>
              <div>
                <strong>{bundle.timings.verifyMs.toFixed(0)} ms</strong>
                <span>verified locally</span>
              </div>
              <div>
                <strong>{bundle.locallyVerified ? "valid" : "INVALID"}</strong>
                <span>against the contract VK</span>
              </div>
            </div>
            <div className="disclosure">
              <div className="disclosure__col disclosure__col--private">
                <h4>🔒 Stays on this device</h4>
                <ul>
                  <li>Your secret</li>
                  <li>Your birth date</li>
                  <li>Student or not</li>
                  <li>Which credential is yours</li>
                </ul>
              </div>
              <div className="disclosure__col disclosure__col--public">
                <h4>🌐 Goes on-chain</h4>
                <dl className="facts facts--tight">
                  <dt>nullifier</dt>
                  <dd className="mono" title={bundle.publicSignals[0]}>{short(bundle.publicSignals[0], 10, 6)}</dd>
                  <dt>root</dt>
                  <dd className="mono" title={bundle.publicSignals[1]}>{short(bundle.publicSignals[1], 10, 6)}</dd>
                  <dt>eventId</dt>
                  <dd className="mono">{bundle.publicSignals[2]}</dd>
                  <dt>cutoff</dt>
                  <dd className="mono">{bundle.publicSignals[3]}</dd>
                </dl>
              </div>
            </div>
            {spent === true && phase !== "done" ? (
              <p className="hint hint--warn">Read from the contract via Caatinga: this nullifier is already spent, so a claim will be rejected.</p>
            ) : null}
          </div>
        ) : null}
      </Step>

      <Step n={4} title="Claim on Stellar" subtitle="The relayer pays the fee, so your account is never linked to the claim. The contract re-checks everything." state={s4}>
        <div className="row">
          <button type="button" className="button button--accent" onClick={() => void submit()} disabled={!bundle || busy}>
            {phase === "submitting" ? <span className="spinner">Verifying on Stellar…</span> : "Claim on-chain"}
          </button>
          <label className={`toggle${tamper ? " toggle--on" : ""}`}>
            <input type="checkbox" checked={tamper} onChange={(e) => setTamper(e.target.checked)} disabled={!bundle || busy} />
            Attack demo: forge the nullifier
          </label>
        </div>
        {accepted && event ? (
          <Ticket
            event={event}
            nullifier={accepted.nullifier}
            txHash={accepted.txHash}
            ledger={accepted.ledger}
            txUrl={link.tx(accepted.txHash)}
          />
        ) : null}
        {result?.status === "rejected" ? (
          <div className="alert alert--error" role="alert" data-testid="rejection">
            <strong>
              Rejected by the contract: {result.code !== null ? `Error #${result.code} ` : ""}
              {result.error}
            </strong>
            <p>{ERROR_HELP[result.error] ?? result.detail ?? ""}</p>
          </div>
        ) : null}
        {result?.status === "error" ? (
          <div className="alert alert--error" role="alert">
            Relayer error: {result.error}
          </div>
        ) : null}
      </Step>
    </section>
  );
}
