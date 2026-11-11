# Design system

Dark-first and data-dense, aiming for calm, credible observability-product polish. Tokens live in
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

**Status colours** (good `#0CA30C`, warning `#FAB219`, serious `#EC835A`, critical `#D03B3B`) are
reserved for state. They are never series colours and always carry an **icon + label**
(`SeverityBadge`, `HealthBadge`, the severity bars). Severity → status mapping: Critical → critical,
High → serious, Medium → warning, Low → neutral.

## Chart rules applied
* One y-axis per chart; time on the x-axis is the business date.
* Thin bars with rounded data-ends, square baselines; 1px surface strokes between stacked segments.
* 2px lines, ≥3px point markers with a surface ring; recessive gridlines; values in text tokens.
* A legend whenever there are 2+ series; single-series charts are named by their title.
* Hover tooltips on every chart, plus direct labels where a chart is a ranked list (severity bars, health meter).

## Signature surfaces
* **Platform hero (Mission Control).** A one-sentence verdict whose ambient glow follows platform state, plus a *data-flow map*: one tile per lineage asset, grouped by stage (sources → raw → curated → models → marts → BI). Tile colour is the backend-computed health, and each tile has a tooltip naming the asset and its status. Connectors between stages turn amber and animate when risk is flowing through them.
* **Guided demo dock.** A floating narrator showing an 8-segment progress bar, the step title and what is actually happening. It turns amber and waits at human approval, then shows end-to-end time, detection latency and rows accounted, all read from API responses.
* **Architecture diagram.** Two lanes (data plane / control plane) with the *held* path (critical, dashed) and the *approved fix* path (good, dashed). Dashes on data-plane edges travel downstream. Selecting a node shows its guarantees and source files.

## Interaction patterns
* Server-computed `allowed_actions` drive the incident action bar; buttons never offer refused actions.
* Every destructive or authorising action (approve, reject, resolve, reset) opens a dialog that records a justification.
* Skeletons for loading, explicit empty states with a next step, and error states that show the API's error code and how to start the backend.
* `Ctrl/⌘ K` command palette for pages, incidents and assets; a live activity popover from the audit stream.
* Pages fade/rise in on navigation (280 ms); the hero tiles stagger in with a spring.
* Respects `prefers-reduced-motion`: every animation above collapses to an instant change.
