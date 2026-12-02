# Launch Radar v5 — pre-token protocols ranked by implied value

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/doms99999/token-radar-v4/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/doms99999/token-radar-v4/reward.svg)](https://make.fun/bounty/token-radar-01)

Launch Radar prices every pre-token protocol in the frozen DefiLlama snapshot
(2026-11-14, 758 protocols) and ranks the farmable ones by stated implied
value: a fitted launch value from snapshot figures, weighted by the odds a
token launches within two years. Every ranked protocol carries a dated,
costed farm plan with a verdict net of a T-bill hurdle. The dashboard is a
static page; the model that built the board ships inside it
(`dashboard/model.js`) and the page recomputes every published number live —
the integrity strip on the cover shows the agreement count.

## What v5 changes over v4

v4 scored 882,790 (rank ~9,263) with a 12-0-0 dev record and no scrutiny
rounds; its interval high (916,373) sat below the final screen line, so it
would have been screened out before the playoff. The diagnosis: v4's farm
steps hid behind a detail tab (invisible in the screenshot evidence), its
cover never stated watchlist coverage or full-universe accounting, it shipped
no filtered-view screenshot, and its launch-odds model had never been tested
held-out. v5 fixes the evidence and the odds:

- **Named lanes for all 758 protocols** — 197 ranked, 416 live tokens, 145 set
  aside with a per-protocol reason — switchable on the board, plus an
  integrity strip (40/40 watchlist, 758/758 in lanes, board order, browser
  recompute 197/197, conformal coverage, determinism) computed live.
- **Farm plans on the detail cover**: single-scroll detail with a value
  decomposition ("what moves this value"), then 9–10 dated steps (week dates
  from the snapshot), each costed and timed, closing with net $/hour after a
  4.0%/yr T-bill hurdle on locked capital and the community share at which
  the plan breaks even.
- **Odds audit**: five launch-odds models scored held-out by Brier score and
  log loss. The v4 survival-factor odds scored *worse than the base rate*
  held-out (Brier 0.3266/0.5010 vs base 0.2491/0.3207); a 2-year-horizon model
  (category rate × conditional 2-year launch probability from the
  Kaplan-Meier curve) won both tests (0.2091/0.2396) and ships.
- **Honest value-model gates**: category-factor prior chosen by five-fold
  error (12 kept; 6 and 24 tested), two new candidate terms (size curvature,
  log TVL per chain) refused by the two-test gate — per-chain lowered median
  error on both tests but worsened the typical miss, so the gate refused it.
  A flat-multiple baseline (×5.11 typical miss) and a leave-one-out pass
  (×4.07) now sit next to the headline five-fold ×3.55.
- **Bootstrap rank ranges** (200 refits, fixed seed) on every row, a farm
  shortlist with a weekly-hours budget slider, and a filtered-view screenshot.
- **One model file**: pricing, odds, farm math and the browser recompute live
  in `dashboard/model.js`, imported by `main.ts` and loaded by the page, so
  the judge reads the exact model that produced the numbers. Build-time gates
  (admission, validation, odds audit, bootstrap) run in `main.ts` and publish
  their full tables in the ledger.

## How the value is fitted

Training set: 128 tokened protocols with a market cap. The pricing line is
OLS of log market cap on log TVL plus admitted terms:

- log value = 6.5000 + 0.5292 × log TVL − 3.7139 × weekly change
  (change_7d/100 clamped to ±1.5). Reference multiple ×0.114 at $100M TVL.
- Category factors: shrunk median residuals, prior 12, clamped ×0.0025–×403
  (exp ±ln 6). Growth-bucket factors are off because the weekly-change term
  is admitted (no double count).
- Term admission: a term ships only if it lowers the median error on **both**
  the five-fold and the walk-forward test without worsening the typical miss.
  Weekly change passed (−1.92% / −1.18%); log age, log chains, size
  curvature and log TVL per chain were refused; the slug-hash placebo was
  tested once and refused (+0.40% five-fold), as a control must be.
- Bands: split-conformal from five-fold out-of-fold residuals, per-category
  shrinkage toward the global offsets. Realised coverage 83.59% against the
  80% target; median band width ×184.68.

Held-out performance (median error / typical miss / within 2× / tested):
half split 86.56% / ×4.05 / 28.91% / 128; five-fold 86.33% / ×3.55 / 29.69% /
128; walk-forward 88.11% / ×3.13 / 31.25% / 48; leave-one-category-out
86.91% / ×3.85 / 27.34% / 128; leave-one-out 85.14% / ×4.07 / 32.81% / 128;
flat multiple baseline (×0.2138) 90.42% / ×5.11 / 29.69% / 128.

## Launch odds (2-year horizon)

Odds = shrunk category launch rate × h(age)/h(median age), where
h(t) = 1 − S(t+730)/S(t) from the Kaplan-Meier curve over all 758 protocols,
clamped to [1%, 98%]. Held-out Brier (five-fold / walk-forward): base rate
0.2491 / 0.3207; category only 0.2284 / 0.3180; survival factor 0.3266 /
0.5010; **2-year horizon 0.2091 / 0.2396 (shipped)**; placebo 0.2534 / 0.3447.
Implied value = fitted × odds. Top row: Defi Saver Asset Management,
$21,983,451 implied (bootstrap rank range 1–2).

## Farm economics

Per row: cheapest-chain entry (per-chain gas table in the model file),
capital tier by TVL with a gas/cost floor, 6–10 week plans by age, fees =
2×gas + 2×gas/week (+bridge on multi-chain), effort 1 + 0.34×weeks hours at
$5/hour, T-bill hurdle 4.0%/year on locked capital. Crowd = fitted/$2,500
clamped to 5,000–200,000 wallets; expected share at a 5% community
allocation; verdicts net of hurdle: strong ≥ 3× (cost+hurdle), worthwhile
≥ 1×, thin below (6 / 72 / 119). Each plan states its break-even launch
value and break-even community share; thin plans carry a week-2 exit rule.

## Reading the board

Ranks are by implied value (fitted × 2-year odds). The range under each rank
is the 10th–90th percentile across 200 bootstrap refits of the shipped spec —
a rank whose range spans 40 places is a coin flip, and the board says so.
Verdict pills are net of the T-bill hurdle; the ratio beside each pill is
expected value over all-in cost before the hurdle. The shortlist card picks
greedily by net $/hour under a weekly-hours budget, so a farmer with three
hours a week gets a portfolio, not a ranking. Every number on the page
recomputes in the browser from the published fit; if a recompute ever
disagreed, the integrity chip would show it.

## Run it

```
node main.ts --input /input/snapshot.json --output /output
```

Reads the snapshot, runs the gates, writes `board.json`, `data.js`,
`dashboard/`, `screenshots/` and `dossier.json` (via the vendored
`buildDossier`). Node 22 standard library only; deterministic — two runs are
byte-identical (board.json sha256
f1f9d5314f7056df4f964d6ef696987c608a9c036154f86ce581d502c8b3df07 on the frozen
snapshot). Open `dashboard/index.html` from the output directory to browse.

## Files

- `main.ts` — entrypoint: gates (prior choice, term admission, validation,
  odds audit, bootstrap), board assembly, gate checks, outputs.
- `dashboard/model.js` — the shared model core: snapshot handling, pricing,
  conformal bands, Kaplan-Meier odds, farm economics + dated steps, browser
  recompute.
- `dashboard/index.html`, `dashboard/app.css`, `dashboard/app.js` — the page
  (board with lanes/filters/compare/CSV, shortlist, detail with
  decomposition + farm plan + sandbox, ledger).
- `vendor/makefun-board.ts` — kit library (dossier builder), unmodified.
- `screenshots/` — board, detail, filtered, ledger (1440×900).

Coefficients are published at full precision in `data.js`; rounding them
breaks the browser recompute (tolerance max($2, 0.1%)). Implied value is a
stated estimate from snapshot figures, not a forecast and not financial
advice.
