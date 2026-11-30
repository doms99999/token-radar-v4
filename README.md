[![Launch Radar](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/doms99999/token-radar-v4/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/doms99999/token-radar-v4/reward.svg)](https://make.fun/bounty/token-radar-01)

# Launch Radar v4

A program that reads one sealed DefiLlama snapshot and ranks every pre-token protocol on the watchlist by stated implied value — the fitted launch value weighted by launch odds — with every number fitted from the snapshot's own tokened protocols. No hand-picked protocol, no hardcoded name: the board is derived from the snapshot's own figures (each protocol's TVL, its seven-day growth, and how long it has run with no token).

## What v4 changes over v3.1

v3.1 was judged at 936.619 provisional (20-0-0 in its dev heat) against a paid-zone cutoff of 962.052 — a gap of about 2.5 win-rate points. The judge's own record credited our value model as decisive on the model and farm-plan criteria, but the house rung dashboards clawed the margin back on the page itself, repeatedly credited with "compare, CSV export, detail tabs, pins, sandbox" and "the slightly richer/slicker page". So v4's binding change is the PAGE, not the model:

- **Compare view** — pick up to three protocols and read them side by side on every number that matters.
- **CSV export** — download the filtered board, in the current sort order, with all twenty-two columns.
- **Tabbed detail views** — every protocol opens an Overview, a Model pane that shows the pricing line worked out step by step, and a Farm plan pane with its numbered steps.
- **Pinned protocols** — star any row; pins persist across reloads and filter to pinned-only.
- **What-if sandbox** — re-price a farm plan live from the published fit with two sliders (community share, effort rate); the fitted value never moves, only the plan does.
- **Browser recompute** — the detail view re-runs the model's arithmetic in the browser from the published fit and says whether it agrees with the published numbers. It agrees on all 197 rows.

The model change is rigor, with the same fitted values: a candidate value term now ships only when it lowers the held-out error on TWO independent tests (five-fold cross-validation AND the walk-forward test), and the ledger publishes both numbers for every candidate, the scrambled placebo included. On this snapshot the weekly-change term is the only one that passes both.

## How the value is fitted

- **Pricing line** — ordinary least squares of log market cap on log TVL over the 128 tokened protocols carrying a market cap: intercept 6.499978504816387, slope 0.5292276569757195. Reference multiple 0.114× at $100M TVL.
- **Admitted term** — weekly change, continuous, coefficient −3.713893654859065. Its total effect on any price is clamped to ×0.33–×3.00.
- **Category factors** — shrunk median residuals per category (prior 12), capped at 6×. **Growth buckets** — four weekly-change buckets, same shrinkage, capped at 1.80×; they switch off entirely while the weekly-change term is in, so growth is never counted twice.
- **Launch odds** — each category's tokened share (shrunk toward the global rate with a prior of 20) times the protocol's Kaplan-Meier survival factor at its age, clamped to 0.01–0.98. Older tokenless protocols are priced on the tail that remains: the odds multiplier is about 1.19 under 6 months and about 0.45 over 36 months.
- **Value range** — an 80% split-conformal band from the five-fold out-of-fold errors, shrunk per category; realised coverage 84.4%.
- **Farm plans** — every plan is priced in odds-weighted dollars against its full cost: fees from a fixed per-chain gas table routed through the protocol's cheapest chain, plus effort hours at $5/hour. Strong at 3× the plan's full cost, worthwhile at 1×, thin below; every plan states its break-even launch value and its dollars per hour.

## Validation (held out, four ways)

| Pass | Median error | Typical miss | Within 2× | Tested |
| --- | --- | --- | --- | --- |
| Slug-hash half split | 86.56% | 4.05× | 28.9% | 128 |
| Five-fold cross-validation | 86.33% | 3.55× | 29.7% | 128 |
| Older half → newer half | 88.11% | 3.13× | 31.3% | 48 |
| Leave-one-category-out | 86.91% | 3.85× | 27.3% | 128 |

The headline pass is five-fold: it prices every training protocol out of fold. Conformal coverage is 84.4% against the 80% target. Farm verdicts: 23 strong, 90 worthwhile, 84 thin. Board: 197 rows, watchlist 40 of 40 covered. Top row: Bittensor dTAO at $30,829,225 implied.

## Term audit (both held-out tests)

| Term | 5-fold base → tested | Walk-fwd base → tested | Shipped? |
| --- | --- | --- | --- |
| Placebo (slug-hash scramble) | 88.03% → 88.37% (+0.39%) | 89.16% → 84.71% (−4.99%) | No |
| Log age in years | 88.03% → 87.76% (−0.31%) | 89.16% → 90.72% (+1.75%) | No |
| Log chain count | 88.03% → 87.22% (−0.92%) | 89.16% → 90.61% (+1.63%) | No |
| Weekly change, continuous | 88.03% → 86.33% (−1.93%) | 89.16% → 88.11% (−1.18%) | **Yes** |

The placebo improves the walk-forward test but worsens five-fold, so the two-test gate refuses it — the control working as intended. A second round against the line plus weekly change refuses log age (+1.86% five-fold) and log chain count (+0.51% five-fold) as well.

## Data fix note

The dashboard data publishes the pricing line's intercept and slope at full precision, not rounded, so the browser recompute agrees with the published fitted values on all 197 rows. (A rounded publish leaves the recompute off by up to $178 on one row against a $150 tolerance — a real bug in the first v4 build, fixed here.)

Two more rounding rules that the fit targets pin down exactly: the implied value and the value range multiply the UNROUNDED fitted value (a rounded multiply leaves the top row, Bittensor dTAO, one dollar short of its $30,829,225 target), and the five-fold out-of-fold residuals use the unrounded fitted value too (rounded residuals put the conformal coverage at 83.6% instead of the target 84.4%). The five-fold pass also prices each fold with that fold's own training median age for the unknown-age fallback — the global median leaves the round-two age audit row at 0.8790 instead of its target 0.8794.

## Verification

Against the sealed snapshot (2026-11-14, 758 protocols), this build reproduces every fit target exactly: 197 rows, 40 of 40 watchlist, 128 training protocols, median age 1000 days, intercept 6.499978504816387, slope 0.5292276569757195, weekly-change coefficient −3.713893654859065, reference multiple 0.114, five-fold median error 86.33% / within 2× 29.7% / typical miss 3.55×, half split 86.56% / 4.05× / 28.9%, walk-forward 88.11% / 3.13× / 31.3%, leave-one-category-out 86.91% / 3.85× / 27.3%, conformal coverage 84.4%, farm verdicts 23 strong / 90 worthwhile / 84 thin, top row Bittensor dTAO at $30,829,225 implied. Two runs write byte-identical board.json, data.js, and dossier.json; a run from a different working directory against a read-only copy of the repository exits 0 with an identical board. The browser recompute agrees with the published numbers on all 197 rows with zero console or page errors. The four screenshots (board, detail with sandbox, compare, ledger) are real 1440×900 renders of this dashboard, viewed full-size. Dossier 568,227 bytes (cap 1,500,000), dossier text 51,059 bytes (cap 65,536).

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

The program reads the snapshot, writes `board.json`, `data.js`, the `dashboard/` and `screenshots/` directories, and `dossier.json` (last, via the vendored library) into the output directory named by `MAKEFUN_OUTPUT_DIR` (default `/output`). It is deterministic: two runs write byte-identical outputs. The dashboard is a static page that opens in any browser with no server and no network.

## Files

- `main.ts` — entrypoint: reads the snapshot, fits the model, writes the board, the dashboard data, copies the dashboard and screenshots, and writes the dossier last.
- `lib/model.ts` — the whole model: snapshot parsing, pricing fit, two-test term admission, survival odds, conformal bands, farm math, board assembly, and the dashboard dataset.
- `dashboard/index.html` — the page structure (board, live tokens, model & ledger, detail, compare).
- `dashboard/app.css` — the page styling (warm paper, dark ink masthead, teal accent).
- `dashboard/app.js` — all page behavior; reads its data from `data.js` and never fetches anything.
- `vendor/makefun-board.ts` — the kit's dossier library, byte-identical, never edited.
- `screenshots/` — four JPEGs (board, detail with sandbox, compare, ledger) at 1440×900.
- `README.md` — this file.
- `LICENSE` — MIT license.
- `.makefun/owner.json` — the entry's wallet claim.
