# Interface design

The app is built around one object people already understand: a **paper ticket from a
São João box office**. That ticket is the subject (cultural events in Brazil's Northeast), the
output of the flow, and the memorable element of the page. Everything around it stays quiet.

![The live ticket, stamped MEIA after the contract accepted the claim](screenshot-ticket.png)

## Concept

- **The live ticket** sits next to the flow and fills in step by step: event, then the sealed
  proof, then the verdict. When the Soroban contract accepts a claim, a red rubber stamp reading
  **MEIA · 50% off** lands on it. This is the page's only orchestrated animation, and it plays
  only in response to the contract's answer. A refused claim is stamped **VOID**, with the
  contract's error code. A ticket already granted stays stamped when a replay is refused.
- The **ticket code** (`5MKW-KYD4`) is derived from the nullifier. It matches a row in the
  public registry, yet nobody can tell whose it is.
- **The flow is a real sequence**, so it is numbered and joined by a rail. Each step shows its
  state: next, done (✓) or failed (!).
- **"What the blockchain knows"** is a plain table, so the contrast is clear: the holder saw
  their whole credential, and the chain holds only an event, a nullifier and a transaction.

## Tokens

| Token | Hex | Role |
| --- | --- | --- |
| Night | `#1C2340` | page: the indigo night sky of the June festivals |
| Paper | `#F1D27A` | the ticket and primary buttons: cordel booklet paper, with a printed grain |
| Ink | `#22201C` | text on paper: woodcut ink |
| Stamp | `#C2372B` | the MEIA / VOID stamp, errors, the ticket's sun |
| Mandacaru | `#7BC48A` | success, data that stays on the device |
| Soft | `#B4B8D4` | secondary text on night |

| Type | Use | Why |
| --- | --- | --- |
| Alfa Slab One | headlines, ticket event, stamp | wood-type poster lettering of the festival posters and cordel covers |
| Atkinson Hyperlegible | body | designed by the Braille Institute for low vision; part of the audience is 60+ |
| JetBrains Mono | hashes and field elements only | they are data, not labels |

Fonts are self-hosted through `@fontsource`, so the app makes no third-party font requests. That
fits a privacy product.

One decorative flourish: a string of festa junina pennants across the top, drawn once in SVG.

## What was deliberately avoided

The direction followed Anthropic's `frontend-design` skill: write a plan, check it against the
generic defaults, build, then critique from screenshots. The previous UI was the textbook
default, and these traits were removed:

- a near-black page with one bright accent;
- an ALL-CAPS eyebrow above every heading, and "A · B · C" meta strings;
- big-number stat cards;
- identical rounded cards for every section;
- a single headline word highlighted in color.

## Quality floor

Checked against Vercel's Web Interface Guidelines:

- a skip link, and a visible `:focus-visible` ring on every control;
- `prefers-reduced-motion` disables the stamp and the spinners;
- only `transform` and `opacity` are animated, and no `transition: all`;
- `tabular-nums` for counts and codes, `text-wrap: balance` on headings;
- `color-scheme: dark`, a `theme-color` meta, and explicit colors on native `<select>`;
- labels on every control, `aria-live` on the ticket and the progress, and `role="alert"` on errors;
- the layout stacks at 980 px and 600 px, and the ticket straightens on small screens.

The 9 Playwright tests in `e2e/` drive this exact UI (desktop and a 360 px phone), including the stamp, the replay and the
privacy check.
