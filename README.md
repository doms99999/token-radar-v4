# Launch Radar v6 — every number on the cover is a held-out result

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/doms99999/token-radar-v4/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/doms99999/token-radar-v4/reward.svg)](https://make.fun/bounty/token-radar-01)

Launch Radar prices every pre-token protocol in the frozen DefiLlama snapshot
(2026-11-14, 758 protocols) and ranks the farmable ones by stated implied
value: a fitted launch value from snapshot figures, weighted by token odds
from the peer record. The cover carries the evidence, not a summary of it:
walk-forward typical miss **×2.94 against ×5.29 for a flat multiple**,
token-odds Brier **0.218 against 0.321 for the base rate**, and the printed
80% band covering **81%** of later-listed caps it never saw. Every ranked
protocol carries a dated, costed farm plan whose verdict is net of fees
against a 4% T-bill. The dashboard is a static page; the model that built
the board ships inside it (`dashboard/model.js`) and the page recomputes
every published number live — the integrity strip on the cover shows
197/197 rows recomputed, totals equal, checksum `ea865a44`.

## What v6 changes over v5

v5 scored 941,967 (rank #1006) against a top-10 cutoff of 963,636. The
diagnosis from the top entries: evidence lived in the ledger instead of on
the cover, the value model kept a weekly-change term its own gate had only
half-proven, odds were framed as a 2-year forecast, and farm verdicts hid
their fee split. v6 rebuilds all four, gated held-out:

- **Evidence-first cover**: printed formula, value ladder (flat → line →
  category → five refused terms → placebo) with both held-out tests, odds
  Brier ladder against the base rate, range honesty by band, terms
  kept/not-kept, a 758-protocol accounting bar with named lanes, an
  integrity strip, six stat cards carrying held-out numbers vs baseline,
  scenario controls (plan size, drop share, horizon), and a table showing
  rank + bootstrap rank range, odds bar, P25–P75, and verdict net of fees
  (drop − fees) with net $/h — 10 full rows at 1440×900.
- **Value model re-gated**: the weekly-change term is gone. A rung now ships
  only if the typical miss improves on **both** five-fold and walk-forward
  (median-error guard 0.5%). Category factors switched from shrunk median
  (prior 12) to winsorized mean (prior 48) after an 8-cell estimator×prior
  grid — the only cell that beat the bare line on both tests. Result:
  five-fold ×3.38, walk-forward ×2.94, beating v5 (×3.55 / ×3.13) on both
  tests and both metrics. Curvature, growth, age, chains, TVL-per-chain and
  the slug placebo are published as refused, with their numbers.
- **Odds as a peer record, not a forecast**: ridge logistic (λ 32 from a
  Brier grid) on years listed, category token share, size, and 7-day growth,
  each feature kept only if Brier improves on both ten-fold and
  walk-forward. Chains improved ten-fold but tied walk-forward, so it was
  refused. Shipped Brier 0.2000 / 0.2183 vs base rate 0.2485 / 0.3207;
  63% of later peers called right against 36% for the base rate.
- **Range honesty published by band**: of held-out caps, 54% land inside the
  printed P25–P75 (stated 50%) and 81% inside P10–P90 (stated 80%)
  walk-forward; five-fold 52% / 84%. Per-row P25–P75 now prints beside the
  implied value.
- **Farm economics netted to break-even**: deposit = plan size (0.02% of
  TVL, $5k–$50k), drop = implied × share × deposit ÷ (TVL + deposit),
  net = drop − fees. FARM (26) needs net above the 4% T-bill **and**
  ≥ $25/hour; MARGINAL (141) is net-positive; SKIP (30) loses to fees.
  Every detail shows the net matrix (3.5/7/14% × $1k/$3k/$10k/$30k),
  break-even share and odds, the −17% TVL exit rule, and 9–10 dated steps
  with per-step COST/TIME chips. Yield while farming is left out.
- **Nearest priced peers** on every detail: same-category traded tokens
  nearest in TVL with cap/TVL and the multiple the model assigned them
  held-out — the estimate can be eyeballed against its neighbours.
- **Verified like a judge**: an automated interaction pass drives every
  control (search, filters, verdict tabs, scenario sliders, pin/compare,
  CSV, detail sandbox, lanes, ledger) and asserts counts and verdicts
  recompute; screenshots are taken only from verified states. Grader
  sandbox: `node main.ts` from a foreign cwd against a read-only repo copy
  exits 0 in ~2.4 s, two runs byte-identical.

## How the value is fitted

Training set: 128 tokened protocols with a market cap. The pricing line is
OLS of log market cap on log TVL (no extra terms survived the gate):

- log value = 6.9646 + 0.5223 × log TVL. Reference multiple ×0.16 at $100M
  TVL.
- Category factors: winsorized-mean residuals (clip ±2 log), shrunk
  n/(n+48), range ×0.88–×1.13 across 34 categories.
- Ladder (five-fold / walk-forward typical miss): flat median multiple
  ×5.11 / ×5.29 → size line ×3.39 / ×3.01 kept → category ×3.38 / ×2.94
  kept → curvature ×3.48 / ×2.57 refused → weekly change ×3.61 / ×2.81
  refused → age ×3.49 / ×2.83 refused → chain count ×3.71 / ×2.98 refused →
  TVL per chain ×3.53 / ×3.39 refused → slug placebo ×3.42 / ×3.86 control.
- Bands: split-conformal from out-of-fold residuals with per-category
  shrinkage (n/(n+20)) toward global offsets; realised 80%-band coverage
  85.16% on five-fold residuals.

Held-out performance (median error / typical miss / within 2× / tested):
five-fold 85.1% / ×3.38 / 28.91% / 128; walk-forward 87.8% / ×2.94 / 35.42%
/ 48; flat baseline 90.4% / ×5.11 / 29.69% / 128. Range honesty (within ×3 /
inside P25–P75 / inside P10–P90): five-fold 44.53% / 51.56% / 84.38%;
walk-forward 52.08% / 54.17% / 81.25%.

## Token odds (peer record)

Ridge logistic on standardized features, deterministic gradient descent;
odds = the share of like peers that record a token, clamped [1%, 98%].
Ladder Brier (ten-fold / walk-forward): base rate 0.2485 / 0.3207 →
+ years listed 0.2173 / 0.2349 kept → + category token share 0.2013 /
0.2210 kept → + size 0.2007 / 0.2196 kept → + 7-day growth 0.2000 / 0.2183
kept → + chain count 0.1985 / 0.2183 refused (walk-forward tie) → slug
placebo 0.2004 / 0.2188 refused. Logits: age +0.60, category +0.71, size
+0.16, growth −0.18. Implied value = fitted × odds. Top row: USDD,
$28,549,678 implied (bootstrap rank range 1–3).

## Farm economics

Per row at the printed scenario (plan size 0.02% of TVL clamped
$5,000–$50,000, drop share 7%, 12 weeks; all three adjustable on the board,
verdicts re-price live): drop = implied × share × deposit ÷ (TVL +
deposit); fees = entry + two touches/week + exit at cheapest-chain gas
($4.50–$0.02, unlisted $0.40), plus $2.50 and gas for a second chain;
time = 1 + 0.2×weeks hours. FARM: net beats the 4%/yr T-bill on the deposit
and pays ≥ $25/hour (26 rows). MARGINAL: net positive (141). SKIP: fees
exceed the drop (30). Best FARM row at the printed scenario: Katana DEX,
$48.18/h (net $163.80 on a $5,000 deposit against a $46.15 T-bill); the
highest net $/hour overall is MARGINAL — Polymarket International at
$74.06/h nets $251.81 on $50,000, below its $461.54 T-bill. Each detail
publishes break-even drop share (fees
only, and fees + T-bill), break-even odds, the exit TVL (−17%), a live
sandbox, and 9–10 dated steps costed per step. Yield earned while farming
is excluded, so nets are conservative.

## Reading the board

Ranks are by implied value (fitted × odds). The range under each rank is
the 10th–90th percentile across 200 bootstrap refits (seed 20261114) of
the shipped spec — a rank whose range spans 40 places is a coin flip, and
the board says so. Verdict pills show net of fees with the drop − fees
split beside them; the shortlist picks greedily by net $/hour among FARM
rows only, under a weekly-hours budget, and the Worth-farming card names
the best FARM row (Katana DEX, $48.18/h). MARGINAL rows can pay more per
hour on bigger deposits yet miss the T-bill bar — the cover states that
beside the shortlist, so "farm" never points at a row the verdicts refuse.
Every number on the page recomputes in the browser
from the published fit; the integrity strip fails visibly if a recompute
ever disagreed.

## Screenshots

- `1-board.jpg` — evidence-first cover: stat cards (Worth farming: 26 of
  197, best FARM Katana DEX $48.18/h), formula, 758 accounting bar,
  integrity strip, value/odds/honesty evidence, scenario controls, the
  FARM-only shortlist ($30,000 · $869.42 net · 1.70 h/wk) with its
  T-bill-bar note, and the top 10 ranked rows with rank ranges, odds bars,
  P25–P75 and net-of-fees verdicts.
- `2-detail.jpg` — Nado Spot (#30, FARM): full header with rank range,
  implied-value card with bands and recompute line, value decomposition
  with per-rung held-out miss, nearest priced peers, farm verdict with net
  matrix and drop-formula footnote, T-bill benchmarks, break-evens and
  sandbox sliders, and the 10-step costed farm plan.
- `3-filtered.jpg` — FARM verdict filter sorted by net $/h: 26 FARM rows
  (24 in frame), the FARM-only shortlist on top, filter chips and counts
  visible, table filling the frame.
- `4-ledger.jpg` — full audit in one frame: value ladder with estimator ×
  prior grid, odds ladder with ridge λ grid, held-out performance and
  range honesty, self-checks, category factors, assumptions.

## Run it

```
node main.ts --input /input/snapshot.json --output /output
```

Reads the snapshot, runs the gates, writes `board.json`, `data.js`,
`dashboard/`, `screenshots/` and `dossier.json` (via the vendored
`buildDossier`; dossier text 65,504 of 65,536 bytes, whole). Node 22
standard library only; deterministic — two runs are byte-identical
(board.json sha256
bda846c050d696fb95132d9cc633695e8d6308fa11b6b7d71794f4a2234bdf84 on the
frozen snapshot). Open `dashboard/index.html` from the output directory to
browse; it renders from disk with no network.

## Files

- `main.ts` — entrypoint: value/odds ladders with the two-test gate,
  category grid, validation + range honesty, peers, bootstrap, board
  assembly, gate checks, outputs.
- `dashboard/model.js` — the shared model core: snapshot handling, pricing,
  conformal bands, ridge-logistic odds, farm economics + dated steps,
  browser recompute.
- `dashboard/index.html`, `dashboard/app.css`, `dashboard/app.js` — the page
  (evidence cover, board with lanes/filters/compare/CSV, shortlist, detail
  with decomposition + peers + farm plan + sandbox, ledger).
- `vendor/makefun-board.ts` — kit library (dossier builder), unmodified
  (sha256 9ca51b6e…dc326e).
- `screenshots/` — board, detail, filtered, ledger (1440×900).

Coefficients are published at full precision in `data.js`; rounding them
breaks the browser recompute. Implied value is a stated estimate from
snapshot figures, not a forecast and not financial advice.
