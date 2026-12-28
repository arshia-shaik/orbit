# Design system

Light-first and data-dense, aiming for calm, credible observability-product polish. Tokens live in
`apps/web/src/app/globals.css` and are exposed to Tailwind v4 through `@theme`.

## Surfaces and ink

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#080D18` | `#F4F6FA` | page |
| `--surface` | `#0F1729` | `#FFFFFF` | cards (the chart surface the palette is validated against) |
| `--surface-2/3` | `#131D31` / `#172235` | `#F7F9FC` / `#EEF2F7` | insets, hover, elevated |
| `--text` / `--text-2` | `#F4F7FC` / `#C4CFDD` | `#0B1220` / `#3D4B60` | primary / secondary ink |
| `--muted` / `--faint` | `#93A4BA` / `#5F708A` | `#66768D` / `#93A1B5` | labels, metadata |
| `--accent` | `#36D6C6` | `#0E9F91` | primary action, focus, "downstream" |
| `--accent-2` | `#6C8EFF` | `#3E63DD` | AI / investigation, "upstream", evidence IDs |

## Data colours (validated)

Categorical slots (order matters), checked with a CVD and contrast validator against `--surface`:

| Slot | Dark | Light | Result |
|---|---|---|---|
| series-1 (blue) | `#5A7BF0` | `#2A78D6` | dark: all gates PASS (worst adjacent CVD ΔE 14.4, normal-vision ΔE 20.5); light: PASS (ΔE 16.0 / 16.8) |
| series-2 (teal) | `#14A090` | `#0F8F7F` | |
| series-3 (violet) | `#A764E6` | `#7C4FD6` | |

The brand tones (`#36D6C6`, `#6C8EFF`) were **too light** for the dark chart band and failed
validation, so the chart steps are darker versions of the same hues. Brand tones are kept for UI chrome.

**Status colours** (dark: good `#22B892`, warning `#FAB219`, serious `#EC835A`, critical `#D03B3B`;
light: good `#0F8A6C`) are reserved for state. Good was moved from pure green (`#0CA30C`) to a bluish green
because the validator measured pure green at ΔE 4.1 from critical for deuteranopes; `#22B892` clears ≥ 9.4
against every other status colour. Warning ↔ serious remain close (ΔE 13.6 normal vision), which is
why every status colour ships with an icon and a label. They are never series colours and always carry an **icon + label**
(`SeverityBadge`, `HealthBadge`, the severity bars). Severity → status mapping: Critical → critical,
High → serious, Medium → warning, Low → neutral.

## Chart rules applied
* One y-axis per chart; time on the x-axis is the business date.
* Thin bars with rounded data-ends, square baselines; 1px surface strokes between stacked segments.
* 2px lines, ≥3px point markers with a surface ring; recessive gridlines; values in text tokens.
* A legend whenever there are 2+ series; single-series charts are named by their title.
* Hover tooltips on every chart, plus direct labels where a chart is a ranked list (severity bars, health meter).

## Visual language: "orbit"
* **Professional, not decorative.** Light theme by default (dark is a toggle). Cards are solid surfaces with a fine 1 px border and a barely-there shadow. There are no gradients, glows, blurred colour blobs, backdrop blur or cursor spotlights: hierarchy comes from type, spacing and layout. (An earlier "glass and aurora" look was dropped after feedback that it read as busy and AI-generated.)
* **Type.** Space Grotesk for display (page titles, hero verdicts and big numbers, -0.02em tracking); Geist for UI text; Geist Mono for identifiers. Headings use plain ink.
* **Colour means state.** Teal is the single brand accent (`#0b8579` in light, chosen so white button text passes contrast). Status colours appear only on things that have a status, always with an icon and a label: a failed lineage node gets a red border and a faint red fill, the current lifecycle step a solid fill.
* **Motion.** KPI numbers count up from their previous value, and the hero verdict re-animates when the incident count changes. Under `prefers-reduced-motion`, infinite animations (orbits, particles, flowing dashes) are switched off entirely, not just shortened.

## Signature surfaces
* **Orbit map (Mission Control hero).** Every lineage asset is a satellite on the ring of its layer: sources on the outside, BI dashboards closest to the core. Its colour is the backend-computed health. Failed assets pulse, at-risk assets glow amber, and particles stream inward along the spokes as data does. The core ring shows the healthy-asset ratio. Hovering pauses the orbit and shows the asset and its status in the core; clicking opens it in the Lineage Explorer. A per-layer ledger beside it repeats every state with an icon and a label, so the map is never the only carrier of status.
* **Lifecycle stepper.** One icon per state. A gradient progress rail fills to the furthest state reached in the audit trail, and the current step pulses (it turns green when resolved).
* **Guided demo dock.** A floating narrator showing an 8-segment progress bar, the step title and what is actually happening. It is presenter-paced: each step runs as fast as the API allows, then pauses on a "Next: <next step>" button (the right arrow or Page Down also advances, so a presentation clicker works). It turns amber and waits at human approval, which is click-only, then shows end-to-end time, detection latency and rows accounted, all read from API responses. Page data is refreshed at every pause so the screen being explained is always current.
* **Architecture diagram.** Two lanes (data plane / control plane) with the *held* path (critical, dashed) and the *approved fix* path (good, dashed). Dashes on data-plane edges travel downstream. Selecting a node shows its guarantees and source files.

* **Incident posture strip.** Above the incident table: open, critical + high open, resolved, median time to resolve (detected → verified fix) and median detection latency. It is computed in the browser from the persisted incident records (the API's 200-row page; the caption says when that is a sample), so it adds no new metric source.

* **The four questions (AI Governance).** The gateway's ten technical steps are presented as four questions anyone can follow (Is AI needed? Is the data safe to send? Is it allowed and affordable? Can we trust the answer?), each with live pass/stop counts. Every log row carries a one-sentence "why" derived from where the chain stopped; the details panel groups the steps under the same four questions. The policy file and model registry are shown together as plain-language "rules".
* **Gate chain (AI Governance, superseded by the four questions).** Ten gates in order, each counting how many decisions passed it and how many it stopped. A gate that stopped requests glows in its verdict colour (accent for a cost-saving skip, critical for a deny or failure), and outcome chips sum the ledger. The decision trace beside the ledger is a vertical stepper; gates after the stopping point render dashed as "not reached", so a trace never implies a check ran when it didn't.

* **Volume evidence chart.** For a volume anomaly, the failed-check evidence shows the source's published history as neutral bars, the expected range as a faint good-tone band, a dashed median and the held batch in critical, all read from the check's own payload. The caption states the decision rule (|z| > 3.5 and ≥ 20% change), so the chart explains why it fired.

## Responsive rules
* Dense tables (incidents, pipelines) switch to a card list below `md` (768 px) instead of scrolling sideways. Status, severity and the recent-run strip stay visible on a phone.
* The lineage minimap is hidden below `md`, where it would cover the graph.

## Copy rules
* **Plain language first.** The Overview has to make sense to someone who has never heard of a data contract. It says what ORBIT does in one sentence, gives the status as a verdict ("Your data is healthy", "1 problem needs your attention") and offers one obvious next action. Engineer vocabulary (pass rates, detection latency, durations) lives in the collapsed **Detailed metrics** section and on the detail pages.
* Incident categories show plain names (Duplicate records, Partial delivery, Broken references…); the enum stays in the API. Layers are called sources → raw → cleaned → jobs → reports → dashboards, with a tooltip for each. The activity feed names actors ("Fix engine", "You") and drops internal IDs, which remain in the audit API.
* The sidebar uses task names: Monitor / Respond / Learn & configure, "Data map" (lineage), "How it works" (architecture).
* A page description is one sentence that says what the page is for. Mechanism detail lives in the page itself (cards, tooltips, the Architecture page) and in `docs/`.

## Interaction patterns
* Server-computed `allowed_actions` drive the incident action bar; buttons never offer refused actions.
* Every destructive or authorising action (approve, reject, resolve, reset) opens a dialog that records a justification.
* Skeletons for loading, explicit empty states with a next step, and error states that show the API's error code and how to start the backend.
* `Ctrl/⌘ K` command palette for pages, incidents and assets; a live activity popover from the audit stream.
* Pages fade/rise in on navigation (280 ms); the hero tiles stagger in with a spring.
* Respects `prefers-reduced-motion`: every animation above collapses to an instant change.
