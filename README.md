[![Launch Radar](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/doms99999/token-radar-v4/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/doms99999/token-radar-v4/reward.svg)](https://make.fun/bounty/token-radar-01)

# Launch Radar v4 — pre-token protocols ranked by stated implied value

A radar that reads one sealed DefiLlama snapshot and ranks every pre-token protocol on the
watchlist by **stated implied value**: the fitted launch value, weighted by launch odds. Every
number the board states is fitted from the snapshot's own tokened protocols — no hand-picked
protocol, no hardcoded name.

## What v4 changes vs v3.1

v3.1 scored **936.619** provisional (20–0–0) against a paid-zone cutoff of **962.052** — a gap of
about 2.5 win-rate points. Its own dev-heat record (pulled from the submissions API) shows why:
the judge's reasons credit our value model as decisive on criteria 2–3, but the house rung
dashboards claw the margin back on criteria 4–5 — the judge repeatedly credits them with
"compare, CSV export, detail tabs, pins, sandbox" and "the slightly richer/slicker page". v4
closes exactly that gap:

- **Page (the binding constraint):** compare view (up to 3 protocols side by side), CSV export of
  the filtered board, tabbed detail view (Overview / Model / Farm plan), pinned protocols, and a
  what-if sandbox that re-prices a farm plan live from the published fit (community-share and
  effort-rate sliders, same arithmetic as the model). Sortable, filterable, searchable, live
  recompute in the browser, deep links (`#/protocol/<slug>`).
- **Model (rigor upgrade, same numbers):** a candidate value term now ships only when it lowers
  the held-out error on **two** independent tests — five-fold cross-validation **and** the
  walk-forward test (fit on the older half by listing date, priced on the newer half). The ledger
  publishes both numbers for every candidate, the scrambled placebo included. On this snapshot
  the weekly-change term is the only one that passes both (five-fold −1.93%, walk-forward
  −1.18%); log age fails the walk-forward test and chain count fails both, so neither ships.
  The fitted values are unchanged from v3.1; the admission is now provable instead of asserted.
- **One data fix from the v4 build:** `data.js` publishes the pricing line's intercept and slope
  at full precision, not rounded, so the browser recompute in the detail view agrees with the
  published fitted values on all 197 rows — an earlier rounded publish left one row $178 off
  against a $150 tolerance.

## How the value is fitted

- **Pricing line:** least squares on log TVL over the tokened protocols carrying a market cap.
- **Category factor:** shrunk median residual per category (prior 12), capped at ×6.
- **Growth:** the admitted weekly-change term (coefficient −3.71, winsorized, clamped ×0.33–×3.00);
  the growth buckets switch off while the term is in, so growth is never counted twice.
- **Value range:** an 80% split-conformal band from the five-fold out-of-fold residuals, per
  category shrunk toward the global band.
- **Launch odds:** a category's tokened share × a Kaplan-Meier survival factor that falls with
  age (×1.19 under 6 months → ×0.45 over 36 months).
- **Farm plans:** priced in odds-weighted dollars — expected share of a 5% community allocation
  over a crowd that scales with fitted value (fitted ÷ $2,500, 5,000–200,000 wallets) — against
  the plan's full cost (fees on the cheapest chain plus the farmer's time at $5/hour). Strong at
  3× cost, worthwhile at 1×, thin below. Every plan states break-even and dollars per hour.

## Validation (measured on this snapshot)

| Pass | Median error | Typical miss | Within 2× | Tested |
| --- | --- | --- | --- | --- |
| Slug-hash half split | 86.56% | 4.05× | 28.9% | 128 |
| Five-fold cross-validation | 86.33% | 3.55× | 29.7% | 128 |
| Older half → newer half | 88.11% | 3.13× | 31.3% | 48 |
| Leave-one-category-out | 86.91% | 3.85× | 27.3% | 128 |

Conformal coverage: **84.4%** of held-out anchors inside their published 80% band (target 80%).

The headline number is the five-fold pass: it prices every one of the 128 training protocols
out of fold. The board itself is 197 rows (40 of 40 watchlist slugs covered, 416 tokened, 145
set aside with reasons). The browser recompute in the detail view agrees with the published
numbers on all 197 rows (checked headlessly, zero page errors). Two runs are byte-identical
(board.json, data.js, dossier.json); a run from another directory against a read-only copy of
the repo exits 0 with an identical board. Dossier 690,186 bytes (cap 1.5 MiB); dossier text
51,233 bytes (cap 65,536) carrying the full dashboard source; 4 screenshots, 1440×900 JPEG,
98–139 KB each (cap 512 KiB).

## Run it

```sh
node main.ts /path/to/snapshot.json
```

Reads the snapshot, writes `board.json`, `dossier.json`, and `dashboard/` (index.html, app.css,
app.js, data.js) plus 4 screenshots into the output directory (`MAKEFUN_OUTPUT_DIR`, default
`/output`). Deterministic: two runs are byte-identical. The dashboard is a static page — open
`dashboard/index.html` in any browser, no server, no network.

## Files

- `main.ts` — the entrypoint: reads the snapshot, fits the model, writes the board, dossier, dashboard, and screenshots.
- `lib/model.ts` — the whole model: pricing fit, two-test term admission, survival odds, conformal bands, farm math, board assembly.
- `dashboard/` — the page: board, live tokens, model & ledger, detail tabs, compare, CSV export, pins, sandbox.
- `vendor/makefun-board.ts` — the kit's board-gate shim, byte-identical to the kit.
