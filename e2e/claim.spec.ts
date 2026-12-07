// The full holder journey in a real browser: load a credential, prove in the
// page, submit, and see the contract's verdict. The relayer is replaced by a
// mock that applies the contract's checks (root, event, cutoff, nullifier,
// Groth16 pairing with the verification key the contract embeds), so a proof
// the page produces is accepted here only if it would verify on-chain.
import { test, expect, devices, type Page, type Request } from "@playwright/test";
import { readFileSync } from "node:fs";
import * as snarkjs from "snarkjs";

const read = (p: string) => JSON.parse(readFileSync(new URL(`../public/${p}`, import.meta.url), "utf8"));
const VK = read("zk/verification_key.json");
const TREE = read("issuer/tree.json");
const EVENTS: Record<string, { name: string; date: number; cutoff: number }> = read("issuer/events.json");
const wallet = (name: string) => read(`demo-wallets/${name}.json`);

interface Relayer {
  spent: Set<string>;
  claims: { eventId: number; nullifier: string; root: string; ledger: number; at: string; txHash: string }[];
  requests: Request[];
}

async function mockRelayer(page: Page, opts: { offline?: boolean } = {}): Promise<Relayer> {
  const r: Relayer = { spent: new Set(), claims: [], requests: [] };
  page.on("request", (req) => r.requests.push(req));
  // Hermetic: no Stellar RPC, explorer or other network traffic.
  await page.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  if (opts.offline) {
    await page.route("**/api/**", (route) => route.fulfill({ status: 502, body: "{}" }));
    return r;
  }
  const state = () => ({
    network: "testnet",
    contractId: "CC4XNCSBJEGE7J5SQMUXXY2XBRUQZ53PI3SDSUQDPEIS4ZXYLONJWAIZ",
    relayer: "GTEST",
    version: 2,
    root: TREE.root,
    events: Object.entries(EVENTS).map(([id, e]) => ({
      id: Number(id),
      ...e,
      onchainCutoff: e.cutoff,
      claims: r.claims.filter((c) => c.eventId === Number(id)).length,
    })),
  });
  await page.route("**/api/state", (route) => route.fulfill({ json: state() }));
  await page.route("**/api/claims", (route) => route.fulfill({ json: { claims: [...r.claims].reverse() } }));
  await page.route("**/api/claim", async (route) => {
    const { proof, publicSignals: s } = route.request().postDataJSON();
    const reject = (code: number, error: string) => route.fulfill({ status: 422, json: { status: "rejected", code, error } });
    const ev = EVENTS[s[2]];
    if (s[1] !== TREE.root) return reject(4, "WrongRoot");
    if (!ev) return reject(3, "UnknownEvent");
    if (Number(s[3]) !== ev.cutoff) return reject(5, "WrongCutoff");
    if (r.spent.has(s[0])) return reject(6, "AlreadyClaimed");
    if (!(await snarkjs.groth16.verify(VK, s, proof))) return reject(7, "InvalidProof");
    r.spent.add(s[0]);
    const txHash = (BigInt(s[0]) % 16n ** 64n).toString(16).padStart(64, "0");
    r.claims.push({ eventId: Number(s[2]), nullifier: s[0], root: s[1], ledger: 1000 + r.claims.length, at: new Date().toISOString(), txHash });
    return route.fulfill({ json: { status: "accepted", nullifier: s[0], txHash, ledger: 1000 + r.claims.length } });
  });
  return r;
}

async function pick(page: Page, holder: string, eventId: number) {
  await page.getByLabel("Demo credential").selectOption(holder);
  await page.getByLabel("Event").selectOption(String(eventId));
}
const proveButton = (page: Page) => page.getByRole("button", { name: /Generate proof|Prove again/ });
const claimButton = (page: Page) => page.getByRole("button", { name: "Claim on-chain" });

test.afterAll(async () => {
  const curve = await (snarkjs as any).curves.getCurveFromName("bls12381");
  await curve.terminate();
});

test("landing page shows the live contract, events and how it works", async ({ page }) => {
  await mockRelayer(page);
  await page.goto("/");
  await expect(page.getByTestId("network-status")).toHaveText(/Live on testnet, contract v2/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Half price.*No ID at the door/);
  await expect(page.getByLabel("Event").locator("option")).toHaveCount(Object.keys(EVENTS).length);
  await expect(page.getByRole("heading", { name: "What the blockchain knows" })).toBeVisible();
  await expect(claimButton(page)).toBeDisabled();
});

test("student proves in the browser, the claim is accepted and appears in the registry", async ({ page }) => {
  const relayer = await mockRelayer(page);
  await page.goto("/");
  await pick(page, "ana", 1);
  await expect(page.getByTestId("precheck")).toHaveText(/eligible as a student/);
  await proveButton(page).click();
  await expect(page.getByTestId("proof")).toContainText("Valid proof", { timeout: 30_000 });
  await expect(page.getByTestId("proof")).toContainText("against the contract VK");
  await claimButton(page).click();
  const ticket = page.getByTestId("ticket");
  await expect(ticket).toContainText("Accepted by the Soroban contract");
  await expect(ticket).toContainText(EVENTS["1"].name.split(" — ")[0]);
  expect(relayer.spent.size).toBe(1);
  const code = (await page.getByTestId("ticket-code").innerText()).trim();
  await expect(page.getByTestId("registry-row").first()).toContainText(code);
  await expect(page.getByTestId("step-4")).toHaveClass(/step--done/);
});

test("forged nullifier is rejected with InvalidProof, then the honest claim passes and a replay fails", async ({ page }) => {
  const relayer = await mockRelayer(page);
  await page.goto("/");
  await pick(page, "joao", 2);
  await proveButton(page).click();
  await expect(page.getByTestId("proof")).toBeVisible({ timeout: 30_000 });

  await page.getByLabel("Attack demo: forge the nullifier").check();
  await claimButton(page).click();
  await expect(page.getByTestId("rejection")).toContainText("Error #7 InvalidProof");
  await expect(page.getByTestId("ticket")).toHaveCount(0);
  expect(relayer.spent.size).toBe(0);

  await page.getByLabel("Attack demo: forge the nullifier").uncheck();
  await claimButton(page).click();
  await expect(page.getByTestId("ticket")).toBeVisible();

  await claimButton(page).click();
  await expect(page.getByTestId("rejection")).toContainText("Error #6 AlreadyClaimed");
  await expect(page.getByTestId("ticket"), "the ticket already granted stays valid").toBeVisible();
  expect(relayer.spent.size).toBe(1);
});

test("an ineligible holder cannot even produce a proof", async ({ page }) => {
  await mockRelayer(page);
  await page.goto("/");
  await pick(page, "maria", 1);
  await expect(page.getByTestId("precheck")).toHaveText(/not eligible/);
  await proveButton(page).click();
  await expect(page.getByTestId("proof-error")).toContainText("not eligible for this event", { timeout: 30_000 });
  await expect(claimButton(page)).toBeDisabled();
});

test("age boundary: pedro turns 60 the day after event 1, but is 60 by event 3", async ({ page }) => {
  await mockRelayer(page);
  await page.goto("/");
  await pick(page, "pedro", 1);
  await proveButton(page).click();
  await expect(page.getByTestId("proof-error")).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Event").selectOption("3");
  await proveButton(page).click();
  await expect(page.getByTestId("proof")).toContainText("Valid proof", { timeout: 30_000 });
  await claimButton(page).click();
  await expect(page.getByTestId("ticket")).toContainText(EVENTS["3"].name.split(" — ")[0]);
});

test("privacy: the secret, birth date and category never leave the browser", async ({ page }) => {
  const relayer = await mockRelayer(page);
  await page.goto("/");
  // joao (born 1958): his birth date differs from every public cutoff, so any
  // occurrence in traffic would be a leak. (lucia's equals event 1's cutoff.)
  const w = wallet("joao");
  await pick(page, "joao", 1);
  await page.getByRole("button", { name: "Reveal" }).click();
  await proveButton(page).click();
  await expect(page.getByTestId("proof")).toBeVisible({ timeout: 30_000 });
  await claimButton(page).click();
  await expect(page.getByTestId("ticket")).toBeVisible();

  const sent = relayer.requests
    .filter((r) => !/\/demo-wallets\//.test(r.url())) // the demo picker loads the file itself
    .map((r) => `${r.url()} ${r.postData() ?? ""}`);
  const claim = sent.find((s) => s.includes("/api/claim "));
  expect(claim, "the claim was sent").toBeTruthy();
  for (const s of sent) {
    expect(s).not.toContain(w.secret);
    expect(s).not.toContain(String(w.birthDate));
  }
  // The claim body carries exactly the proof and the four public signals.
  const body = JSON.parse(claim!.slice(claim!.indexOf(" ") + 1));
  expect(Object.keys(body).sort()).toEqual(["proof", "publicSignals"]);
  expect(body.publicSignals).toHaveLength(4);
});

test("a malformed credential file is refused with a clear message", async ({ page }) => {
  await mockRelayer(page);
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles({
    name: "evil.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ secret: "0xdead", birthDate: 1, category: 9, leafIndex: 0 })),
  });
  await expect(page.locator(".alert--error")).toContainText("credential.secret");
  await expect(proveButton(page)).toBeDisabled();
  await page.locator('input[type="file"]').setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("not json") });
  await expect(page.locator(".alert--error")).toContainText("not valid JSON");
});

test("relayer offline is reported, not hidden", async ({ page }) => {
  await mockRelayer(page, { offline: true });
  await page.goto("/");
  await expect(page.getByTestId("network-status")).toHaveText(/Relayer offline/);
});

test.describe("phone (360 px, touch)", () => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["Galaxy S8"];
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  test("full claim works with no horizontal scroll, fonts loaded and 24 px touch targets", async ({ page }) => {
    await mockRelayer(page);
    await page.goto("/");
    await pick(page, "ana", 1);
    await proveButton(page).tap();
    await expect(page.getByTestId("proof")).toContainText("Valid proof", { timeout: 30_000 });
    await claimButton(page).tap();
    await expect(page.getByTestId("ticket")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const r = await page.evaluate(() => ({
      W: document.documentElement.clientWidth,
      scrollW: document.documentElement.scrollWidth,
      fonts: ["Alfa Slab One", "Atkinson Hyperlegible", "JetBrains Mono"].every((f) => document.fonts.check(`16px "${f}"`)),
      small: [...document.querySelectorAll("button, select, a, label.toggle, label.button")]
        .filter((e) => {
          const b = e.getBoundingClientRect();
          return b.width > 0 && b.height < 24;
        })
        .map((e) => (e.textContent ?? "").trim().slice(0, 30)),
    }));
    expect(r.scrollW, "no horizontal scroll").toBeLessThanOrEqual(r.W);
    expect(r.fonts, "self-hosted fonts loaded").toBe(true);
    expect(r.small, "touch targets under 24 px").toEqual([]);
  });
});
