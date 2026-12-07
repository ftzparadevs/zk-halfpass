import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CATEGORY, FR_MODULUS, SIGNAL, isEligible, type Credential } from "../../shared/halfpass";
import { explorer, submitClaim, type ChainState, type ClaimRecord, type ClaimResult } from "../lib/api";
import { formatDate, initials, short } from "../lib/format";
import { parseCredential, proveEligibility, type ProofBundle, type ProveProgress } from "../lib/prover";
import { isClaimedOnChain } from "../caatinga";
import { Ticket, type TicketStage } from "./Ticket";

type LoadedCredential = Credential & { holder?: string; profile?: string };
type Phase = "idle" | "proving" | "proved" | "submitting" | "done";
type StepState = "todo" | "active" | "done" | "error";

export const ERROR_HELP: Record<string, string> = {
  AlreadyClaimed: "This credential was already used for this event. Each nullifier can be spent once.",
  InvalidProof: "The pairing check failed: this proof does not match these public values.",
  WrongRoot: "The proof was built against an old or unknown issuer list.",
  WrongCutoff: "The proof used an age threshold the organizer did not register.",
  UnknownEvent: "This event is not registered on-chain.",
  AlreadyInFlight: "A claim with this nullifier is being submitted right now. Wait a few seconds.",
};

function Step({ n, title, hint, state, children }: { n: number; title: string; hint?: string; state: StepState; children: ReactNode }) {
  return (
    <li className={`step step--${state}`} data-testid={`step-${n}`}>
      <span className="step__num" aria-hidden="true">
        {state === "done" ? "✓" : state === "error" ? "!" : n}
      </span>
      <div className="step__body">
        <h3>{title}</h3>
        {hint ? <p className="step__hint">{hint}</p> : null}
        {children}
      </div>
    </li>
  );
}

const STAGES: { key: ProveProgress["stage"]; label: string }[] = [
  { key: "download", label: "Load the circuit and proving key" },
  { key: "prove", label: "Compute the witness and the Groth16 proof" },
  { key: "verify", label: "Check it with the contract's verification key" },
];

function ProvingPanel({ progress }: { progress: ProveProgress }) {
  const at = STAGES.findIndex((s) => s.key === progress.stage);
  return (
    <ol className="stages" aria-live="polite">
      {STAGES.map((s, i) => (
        <li key={s.key} className={i < at ? "is-done" : i === at ? "is-active" : undefined}>
          <span className="stages__dot" aria-hidden="true" />
          {s.label}
          {i === at && s.key === "download" && progress.fraction !== undefined ? (
            <span className="bar" role="progressbar" aria-label="Download progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.fraction * 100)}>
              <span style={{ transform: `scaleX(${progress.fraction})` }} />
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function ClaimFlow({ state, onClaimed, intro }: { state: ChainState | null; onClaimed: (claim: ClaimRecord) => void; intro: ReactNode }) {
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
  // The ticket once granted: a later replay is refused, but this ticket stays valid.
  const [granted, setGranted] = useState<Extract<ClaimResult, { status: "accepted" }> | null>(null);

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
    setGranted(null);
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
      setCredError(`This file is not a valid credential: ${(e as Error).message}.`);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 64 * 1024) return setCredError("This file is too large to be a credential. Pick the .json file your issuer gave you.");
    try {
      loadCredential(JSON.parse(await file.text()), file.name.replace(/\.json$/, ""));
    } catch {
      setCredError("This file is not valid JSON. Pick the .json file your issuer gave you.");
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
      setGranted(r);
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
  const accepted = granted;

  const s1: StepState = cred ? "done" : credError ? "error" : "active";
  const s2: StepState = !cred ? "todo" : event ? "done" : "active";
  const s3: StepState = !cred || !event ? "todo" : bundle ? "done" : proofError ? "error" : "active";
  const s4: StepState = !bundle ? "todo" : result && result.status !== "accepted" ? "error" : accepted ? "done" : "active";

  const ticketStage: TicketStage = accepted
    ? "accepted"
    : result?.status === "rejected"
      ? "rejected"
      : phase === "submitting"
        ? "checking"
        : bundle
          ? "sealed"
          : phase === "proving"
            ? "proving"
            : cred && event
              ? "event"
              : "blank";

  return (
    <div className="stage">
      <div className="stage__main">
        {intro}
        <section className="flow" aria-labelledby="flow-title" id="claim">
          <h2 id="flow-title" className="flow__title">
            Claim your half-price ticket
          </h2>
          <p className="flow__lead">Four steps. Everything personal stays in this browser tab.</p>
          <ol className="steps">
            <Step n={1} title="Load your credential" hint="The file your student union or city hall issued. It never leaves this device." state={s1}>
              <div className="row">
                <label className="button button--quiet">
                  Import credential file
                  <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} />
                </label>
                {demoWallets.length ? (
                  <select aria-label="Demo credential" value={cred?.holder ?? ""} onChange={(e) => void loadDemo(e.target.value)}>
                    <option value="" disabled>
                      Or try a testnet demo holder…
                    </option>
                    {demoWallets.map((w) => (
                      <option key={w.name} value={w.name}>
                        {w.name}: {w.profile}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
              {credError ? (
                <p className="alert alert--error" role="alert">
                  {credError}
                </p>
              ) : null}
              {cred ? (
                <div className="vault" data-testid="credential">
                  <div className="vault__head">
                    <span className="avatar" aria-hidden="true">
                      {initials(cred.holder ?? "?")}
                    </span>
                    <p>
                      <strong>{cred.holder ?? "Your credential"}</strong>
                      <span>Kept in this tab only</span>
                    </p>
                    <button type="button" className="link" onClick={() => setRevealed((v) => !v)} aria-pressed={revealed}>
                      {revealed ? "Hide" : "Reveal"}
                    </button>
                  </div>
                  <dl className="vault__facts">
                    <dt>Secret</dt>
                    <dd className="mono">{revealed ? short(cred.secret, 10, 6) : "••••••••••••"}</dd>
                    <dt>Birth date</dt>
                    <dd>{revealed ? formatDate(cred.birthDate) : "•• ••• ••••"}</dd>
                    <dt>Category</dt>
                    <dd>{revealed ? (cred.category === CATEGORY.STUDENT ? "Student" : "General public") : "••••••"}</dd>
                  </dl>
                </div>
              ) : null}
            </Step>

            <Step n={2} title="Choose the event" state={s2}>
              <select
                aria-label="Event"
                value={eventId ?? ""}
                onChange={(e) => {
                  setEventId(Number(e.target.value));
                  reset();
                }}
                disabled={!state}
              >
                {state?.events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}, {formatDate(e.date)}
                  </option>
                ))}
              </select>
              {event ? (
                <p className="step__hint">
                  Half price for students, and for anyone born on or before <strong>{formatDate(event.cutoff)}</strong>.
                </p>
              ) : null}
              {cred && event && eligible !== null ? (
                <p className={`note ${eligible ? "note--ok" : "note--warn"}`} data-testid="precheck">
                  {eligible
                    ? `Looks eligible as ${cred.category === CATEGORY.STUDENT ? "a student" : "a senior"}. The proof will confirm it.`
                    : "This credential looks not eligible. You can still try: the circuit itself will refuse."}
                </p>
              ) : null}
            </Step>

            <Step n={3} title="Make the zero-knowledge proof" hint="Groth16 on BLS12-381, computed on this device. Nothing is sent while proving." state={s3}>
              <button type="button" className="button" onClick={() => void prove()} disabled={!cred || !event || busy}>
                {phase === "proving" ? "Proving…" : bundle ? "Prove again" : "Generate proof"}
              </button>
              {phase === "proving" ? <ProvingPanel progress={progress} /> : null}
              {proofError ? (
                <p className="alert alert--error" role="alert" data-testid="proof-error">
                  {proofError}
                </p>
              ) : null}
              {bundle ? (
                <div className="proof" data-testid="proof">
                  <p className="proof__summary">
                    <strong>{bundle.locallyVerified ? "Valid proof" : "Invalid proof"}</strong>, made in{" "}
                    {(bundle.timings.witnessAndProofMs / 1000).toFixed(2)}&nbsp;s and checked against the contract VK in{" "}
                    {bundle.timings.verifyMs.toFixed(0)}&nbsp;ms.
                  </p>
                  <div className="disclosure">
                    <div className="disclosure__private">
                      <h4>Stays on this device</h4>
                      <ul>
                        <li>Your secret</li>
                        <li>Your birth date</li>
                        <li>Whether you are a student</li>
                        <li>Which credential is yours</li>
                      </ul>
                    </div>
                    <div className="disclosure__public">
                      <h4>Goes on-chain</h4>
                      <dl>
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
                    <p className="note note--warn">The contract says this nullifier is already spent, so a claim will be refused.</p>
                  ) : null}
                </div>
              ) : null}
            </Step>

            <Step n={4} title="Claim it on Stellar" hint="A relayer pays the fee, so no wallet of yours is ever linked to the claim. The contract re-checks everything." state={s4}>
              <div className="row">
                <button type="button" className="button button--primary" onClick={() => void submit()} disabled={!bundle || busy}>
                  {phase === "submitting" ? "Checking on Stellar…" : "Claim on-chain"}
                </button>
                <label className={`toggle${tamper ? " toggle--on" : ""}`}>
                  <input type="checkbox" checked={tamper} onChange={(e) => setTamper(e.target.checked)} disabled={!bundle || busy} />
                  Attack demo: forge the nullifier
                </label>
              </div>
              {result?.status === "rejected" ? (
                <div className="alert alert--error" role="alert" data-testid="rejection">
                  <strong>
                    Refused by the contract: {result.code !== null ? `Error #${result.code} ` : ""}
                    {result.error}
                  </strong>
                  <p>{ERROR_HELP[result.error] ?? result.detail ?? ""}</p>
                </div>
              ) : null}
              {result?.status === "error" ? (
                <p className="alert alert--error" role="alert">
                  The relayer could not reach Stellar ({result.error}). Try again in a moment.
                </p>
              ) : null}
            </Step>
          </ol>
        </section>
      </div>

      <aside className="stage__ticket" aria-label="Ticket preview">
        <Ticket
          stage={ticketStage}
          holder={cred?.holder}
          event={event}
          nullifier={bundle?.publicSignals[SIGNAL.NULLIFIER]}
          result={accepted ?? result}
          txUrl={accepted ? link.tx(accepted.txHash) : undefined}
        />
      </aside>
    </div>
  );
}
