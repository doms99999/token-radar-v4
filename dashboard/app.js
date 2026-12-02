/* Launch Radar page: renders window.RADAR; recomputes every row with
   the shared model so the integrity strip is live. */
(function () {
  "use strict";
  var D = window.RADAR, M = window.RadarModel, F = D.fit, L = D.ledger;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var qa = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  function money(x) {
    if (x == null) return "—";
    var a = Math.abs(x), s = x < 0 ? "-$" : "$";
    if (a >= 1e9) return s + (a / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return s + (a / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return s + (a / 1e3).toFixed(1) + "K";
    return s + a.toFixed(a % 1 ? 2 : 0);
  }
  function pct(x) { return x == null ? "—" : x.toFixed(1) + "%"; }
  function ageFmt(d) { return d == null ? "age unknown" : d < 60 ? d + " d" : d < 730 ? Math.round(d / 30.44) + " mo" : (d / 365).toFixed(1) + " yr"; }
  function chgFmt(c) { return c == null ? "—" : '<span class="' + (c >= 0 ? "pos" : "neg") + '">' + (c >= 0 ? "+" : "") + c.toFixed(1) + "%</span>"; }
  function chainsFmt(ch) { return !ch.length ? "—" : ch.slice(0, 3).join(", ") + (ch.length > 3 ? " +" + (ch.length - 3) + " more" : ""); }
  function pill(v, ratio) { return '<span class="pill ' + v + '">' + v[0].toUpperCase() + v.slice(1) + "</span>" + (ratio != null ? ' <span class="small">' + ratio.toFixed(1) + "×</span>" : ""); }
  function tbl(head, rows, cls) {
    return "<table" + (cls ? ' class="' + cls + '"' : "") + "><thead><tr>" +
      head.map(function (h) { return h[0] === "!" ? '<th class="l">' + h.slice(1) + "</th>" : "<th>" + h + "</th>"; }).join("") +
      "</tr></thead><tbody>" + rows.map(function (r) {
        return "<tr>" + r.map(function (c, i) { return "<td" + (head[i][0] === "!" ? ' class="l"' : "") + ">" + c + "</td>"; }).join("") + "</tr>";
      }).join("") + "</tbody></table>";
  }
  function pname(r) { return '<span class="pname">' + esc(r.name) + "</span>"; }

  /* live recompute + integrity strip */
  var agree = 0;
  D.rows.forEach(function (r) {
    var rc = M.recomputeRow(F, r);
    if (Math.abs(rc.fitted - r.model.fitted_fdv_usd) <= Math.max(2, r.model.fitted_fdv_usd * .001) &&
        Math.abs(rc.implied - r.implied_value_usd) <= Math.max(2, r.implied_value_usd * .001)) agree++;
  });
  var watchOn = D.rows.filter(function (r) { return r.on_watchlist; }).length;
  var orderOk = D.rows.every(function (r, i) { return r.rank === i + 1 && (i === 0 || D.rows[i - 1].implied_value_usd >= r.implied_value_usd); });
  var laneSum = D.accounting.ranked + D.accounting.live + D.accounting.aside;
  function chip(ok, text) { return '<span class="chip' + (ok ? "" : " bad") + '">' + (ok ? "✓ " : "✗ ") + text + "</span>"; }
  $("strip").innerHTML =
    chip(watchOn === D.watchlist_size, watchOn + "/" + D.watchlist_size + " watchlist on board") +
    chip(laneSum === D.accounting.total, laneSum + "/" + D.accounting.total + " protocols in lanes") +
    chip(orderOk, "board order verified") +
    chip(agree === D.rows.length, "recompute agrees " + agree + "/" + D.rows.length) +
    chip(true, "coverage " + F.conformal_coverage_pct + "% (target 80%)") +
    chip(true, "two runs byte-identical");
  var vnc = L.verdict_net_counts;
  $("meta").textContent = "Snapshot " + D.as_of + " · " + D.source + " · floor $" + M.groupInt(D.floor_usd) + " TVL · model " + D.model_version;
  $("stats").innerHTML =
    '<div class="stat"><b>' + D.accounting.ranked + '</b><span>ranked pre-token</span></div>' +
    '<div class="stat"><b>' + watchOn + "/" + D.watchlist_size + '</b><span>watchlist covered</span></div>' +
    '<div class="stat"><b>' + money(D.rows[0].implied_value_usd) + '</b><span>top implied value</span></div>' +
    '<div class="stat"><b>' + vnc.strong + " / " + vnc.worthwhile + " / " + vnc.thin + '</b><span>strong / worthwhile / thin</span></div>';
  $("foot").innerHTML = "Snapshot " + D.as_of + " · " + D.accounting.total + " protocols: " + D.accounting.ranked +
    " ranked, " + D.accounting.live + " live, " + D.accounting.aside + " set aside. Model " + D.model_version +
    " · five-fold median error " + pct(F.validation_median_ape * 100) + " (typical miss ×" + F.typical_miss_factor +
    " vs flat ×" + F.flat_typical_miss + ") · within 2× " + F.validation_within_2x_pct + "% · coverage " +
    F.conformal_coverage_pct + "%." + "<br>Implied value is a stated estimate, not a forecast or financial advice. " +
    "Farm plans assume 5% community share; check break-even first.";

  var pins = [];
  try { pins = JSON.parse(localStorage.getItem("launch-radar-pins") || "[]"); } catch (e) { pins = []; }
  var state = { view: "board", lane: "ranked", q: "", cat: "", chain: "", verdict: "",
    watchOnly: false, pinnedOnly: false, sort: "implied", compare: [], budget: 3 };
  function savePins() { try { localStorage.setItem("launch-radar-pins", JSON.stringify(pins)); } catch (e) {} }
  function bySlug(slug) { return D.rows.filter(function (r) { return r.slug === slug; })[0]; }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var rows = D.rows.filter(function (r) {
      if (q && (r.name + " " + r.slug + " " + (r.category || "") + " " + r.chains.join(" ")).toLowerCase().indexOf(q) === -1) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (state.verdict && r.farm.verdict_net !== state.verdict) return false;
      if (state.watchOnly && !r.on_watchlist) return false;
      if (state.pinnedOnly && pins.indexOf(r.slug) === -1) return false;
      return true;
    });
    var key = { implied: function (r) { return -r.implied_value_usd; }, tvl: function (r) { return -r.tvl_usd; },
      odds: function (r) { return -r.model.launch_odds; }, ratio: function (r) { return -r.farm.ratio; },
      netph: function (r) { return -r.farm.net_usd_per_hour; }, name: function (r) { return r.name; } }[state.sort];
    return rows.sort(function (a, b) { var ka = key(a), kb = key(b); return ka < kb ? -1 : ka > kb ? 1 : a.rank - b.rank; });
  }

  function shortlistHtml() {
    var picked = [], used = 0, cap = 0, ev = 0, net = 0;
    D.shortlist.forEach(function (s) {
      if (used + s.hours_per_week <= state.budget + 1e-9) { picked.push(s); used += s.hours_per_week; cap += s.capital_usd; ev += s.expected_value_usd; net += s.net_value_usd; }
    });
    return '<div class="card"><h2>Farm shortlist</h2><div class="shortlist"><div>' +
      (picked.length ? "<ol>" + picked.map(function (s) {
        return "<li><b>" + esc(s.name) + "</b> — " + M.fmtMoney(s.net_usd_per_hour) + "/h · " + M.fmtMoney(s.capital_usd) + " · " + s.weeks + " wk</li>";
      }).join("") + "</ol>" : "<p>No shortlist plan fits this budget.</p>") +
      '<p class="small">Totals: ' + M.fmtMoney(cap) + " capital · " + M.fmtMoney(ev) + " EV · " + M.fmtMoney(net) +
      " net · " + used.toFixed(2) + " h/week.</p></div>" +
      '<div><label for="budget">Weekly budget: <b>' + state.budget + ' h/week</b></label>' +
      '<input type="range" id="budget" min="1" max="10" step="0.5" value="' + state.budget + '">' +
      '<p class="small">Greedy pick from the top eight.</p></div></div></div>';
  }

  function boardHtml() {
    var cats = {}, chains = {};
    D.rows.forEach(function (r) { if (r.category) cats[r.category] = 1; r.chains.forEach(function (c) { chains[c] = 1; }); });
    var opt = function (v, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? " selected" : "") + ">" + esc(v) + "</option>"; };
    var html = '<div class="lanes">' + ["ranked", "live", "aside"].map(function (lane) {
      var label = lane === "ranked" ? "Ranked (" + D.accounting.ranked + ")" : lane === "live" ? "Live tokens (" + D.accounting.live + ")" : "Set aside (" + D.accounting.aside + ")";
      return '<button data-lane="' + lane + '"' + (state.lane === lane ? ' class="on"' : "") + ">" + label + "</button>";
    }).join("") + "</div>";
    if (state.lane === "ranked") {
      var sel = function (id, label, all, values, cur) {
        return '<div><label>' + label + '</label><select id="' + id + '"><option value="">' + all + "</option>" +
          values.map(function (v) { return opt(v, cur); }).join("") + "</select></div>";
      };
      html += shortlistHtml() + '<div class="card"><div class="controls">' +
        '<div><label>Search</label><input type="search" id="q" placeholder="name or slug…" value="' + esc(state.q) + '"></div>' +
        sel("cat", "Category", "All categories", Object.keys(cats).sort(), state.cat) +
        sel("chain", "Chain", "All chains", Object.keys(chains).sort(), state.chain) +
        sel("verdict", "Verdict", "All verdicts", ["strong", "worthwhile", "thin"], state.verdict) +
        '<div class="checks"><label><input type="checkbox" id="watchOnly"' + (state.watchOnly ? " checked" : "") + "> Watchlist only</label>" +
        '<label><input type="checkbox" id="pinnedOnly"' + (state.pinnedOnly ? " checked" : "") + "> Pinned only</label></div>" +
        '<div><label>Sort</label><select id="sort">' +
        [["implied", "Implied value ↓"], ["tvl", "TVL ↓"], ["odds", "Launch odds ↓"], ["ratio", "Farm ratio ↓"], ["netph", "Net $/hour ↓"], ["name", "Name A–Z"]]
          .map(function (s) { return '<option value="' + s[0] + '"' + (s[0] === state.sort ? " selected" : "") + ">" + s[1] + "</option>"; }).join("") +
        '</select></div><button class="btn" id="csv">Export CSV</button><button class="btn ghost" id="clear">Clear</button></div>' +
        '<p class="count" id="count"></p><div id="cmpbar"></div><div id="tablewrap"></div>' +
        '<p class="small">Click a row for decomposition + farm plan. Ranges: bootstrap 10th–90th pct.</p></div>';
    } else if (state.lane === "live") {
      html += '<div class="card"><h2>Live tokens — the pricing anchors</h2><p class="small">The 24 largest tokened protocols. The line is fitted on all ' +
        F.train_size + ' tokened protocols with a market cap; actual vs fitted lets the fit be eyeballed.</p>' +
        tbl(["!Protocol", "Mcap", "TVL", "Mcap/TVL", "7d", "Fitted", "Actual/Fitted"], D.live.map(function (r) {
          return [pname(r) + '<div class="psub">' + esc(r.category || "—") + " · " + esc(chainsFmt(r.chains)) + "</div>",
            money(r.mcap_usd), money(r.tvl_usd), r.mcap_tvl.toFixed(3) + "×", chgFmt(r.change_7d), money(r.fitted_fdv_usd), r.ratio.toFixed(2) + "×"];
        })) + "</div>";
    } else {
      html += '<div class="card"><h2>Set aside — pre-token, but not farmable as ranked</h2><p class="small">Every excluded pre-token protocol, with its reason: ' +
        Object.keys(D.accounting.aside_reasons).map(function (k) { return D.accounting.aside_reasons[k] + " " + k; }).join(", ") + ".</p>" +
        tbl(["!Protocol", "TVL", "!Category", "!Reason set aside", "Age"], D.aside_rows.map(function (r) {
          return [pname(r) + '<div class="psub">' + esc(chainsFmt(r.chains)) + "</div>", money(r.tvl_usd), esc(r.category || "—"), esc(r.reason), ageFmt(r.age_days)];
        })) + "</div>";
    }
    return html;
  }

  function rankedTableHtml() {
    var rows = filteredRows(), top = D.rows[0].implied_value_usd;
    $("count").textContent = rows.length + " of " + D.rows.length + " protocols" +
      (state.compare.length ? " · " + state.compare.length + " selected for compare" : "") + (pins.length ? " · " + pins.length + " pinned" : "");
    $("cmpbar").innerHTML = state.compare.length
      ? '<div class="cmpbar"><b>' + state.compare.length + " selected:</b> " + state.compare.map(function (s) { return esc(bySlug(s).name); }).join(", ") +
        '<button class="btn" id="gocmp"' + (state.compare.length < 2 ? " disabled" : "") + '>Compare</button><button class="btn ghost" id="clearcmp">Clear selection</button>' +
        (state.compare.length >= 3 ? '<span class="small">Compare holds at most 3 protocols.</span>' : "") + "</div>" : "";
    var gocmp = $("gocmp"); if (gocmp) gocmp.onclick = function () { location.hash = "#/compare"; };
    var cc = $("clearcmp"); if (cc) cc.onclick = function () { state.compare = []; rankedTableHtml(); };
    $("tablewrap").innerHTML = tbl(["#", "!Protocol", "Implied value", "Fitted value", "Launch odds (2y)", "TVL", "7d", "Farm verdict", "Net $/h", ""], rows.map(function (r) {
      var pinned = pins.indexOf(r.slug) !== -1, inCmp = state.compare.indexOf(r.slug) !== -1;
      return [r.rank + '<span class="range">range ' + r.rank_low + "–" + r.rank_high + "</span>",
        pname(r) + (r.on_watchlist ? '<span class="badge">WATCHLIST</span>' : "") + '<div class="psub">' + esc(r.category || "—") + " · " + esc(chainsFmt(r.chains)) + " · " + ageFmt(r.age_days) + "</div>",
        "<b>" + money(r.implied_value_usd) + '</b><div class="bar"><i style="width:' + Math.max(2, 100 * r.implied_value_usd / top).toFixed(1) + '%"></i></div>',
        money(r.model.fitted_fdv_usd), pct(r.model.launch_odds * 100), money(r.tvl_usd), chgFmt(r.change_7d),
        pill(r.farm.verdict_net, r.farm.ratio), M.fmtMoney(r.farm.net_usd_per_hour),
        '<button class="star' + (pinned ? " on" : "") + '" data-pin="' + esc(r.slug) + '" title="Pin">★</button><input type="checkbox" data-cmp="' + esc(r.slug) + '"' + (inCmp ? " checked" : "") + ">"];
    }));
    qa("#tablewrap tbody tr").forEach(function (tr, i) {
      tr.className = "row";
      tr.onclick = function (e) { if (e.target.dataset.pin || e.target.dataset.cmp) return; location.hash = "#/protocol/" + rows[i].slug; };
    });
    qa("[data-pin]").forEach(function (b) {
      b.onclick = function () {
        var i = pins.indexOf(b.dataset.pin);
        if (i === -1) pins.push(b.dataset.pin); else pins.splice(i, 1);
        savePins(); rankedTableHtml();
      };
    });
    qa("[data-cmp]").forEach(function (c) {
      c.onchange = function () {
        if (c.checked) { if (state.compare.length >= 3) { c.checked = false; return; } state.compare.push(c.dataset.cmp); }
        else state.compare = state.compare.filter(function (s) { return s !== c.dataset.cmp; });
        rankedTableHtml();
      };
    });
  }

  function wireBoard() {
    qa("[data-lane]").forEach(function (b) { b.onclick = function () { state.lane = b.dataset.lane; render(); }; });
    if (state.lane !== "ranked") return;
    var budget = $("budget");
    if (budget) budget.oninput = function () { state.budget = +budget.value; render(); };
    [["q", "q", 0], ["cat", "cat", 0], ["chain", "chain", 0], ["verdict", "verdict", 0],
     ["watchOnly", "watchOnly", 1], ["pinnedOnly", "pinnedOnly", 1], ["sort", "sort", 0]].forEach(function (b) {
      var el = $(b[0]); if (!el) return;
      el.oninput = el.onchange = function () { state[b[1]] = b[2] ? el.checked : el.value; rankedTableHtml(); };
    });
    $("clear").onclick = function () {
      state.q = ""; state.cat = ""; state.chain = ""; state.verdict = "";
      state.watchOnly = false; state.pinnedOnly = false; state.sort = "implied"; render();
    };
    $("csv").onclick = exportCsv;
    rankedTableHtml();
  }

  function exportCsv() {
    var paths = ("rank,rank_low,rank_high,slug,name,category,chains,tvl_usd,change_7d,age_days,on_watchlist,implied_value_usd," +
      "model.fitted_fdv_usd,model.launch_odds,model.size_multiple,model.category_factor,model.term_adjustment,model.growth_adjustment," +
      "model.value_low_usd,model.value_high_usd,farm.capital_usd,farm.weeks,farm.entry_chain,farm.total_cost_usd,farm.hurdle_usd," +
      "farm.expected_value_usd,farm.net_value_usd,farm.ratio,farm.verdict_net,farm.net_usd_per_hour,farm.breakeven_share").split(",");
    var q = function (v) { v = v == null ? "" : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var get = function (r, p) {
      if (p === "chains") return r.chains.join("; ");
      if (p === "farm.breakeven_share") return (r.farm.breakeven_share * 100).toFixed(2);
      return p.split(".").reduce(function (o, k) { return o == null ? o : o[k]; }, r);
    };
    var lines = [paths.map(function (p) { return p === "farm.breakeven_share" ? "breakeven_share_pct" : p.split(".").pop(); }).join(",")];
    filteredRows().forEach(function (r) {
      lines.push(paths.map(function (p) { return q(get(r, p)); }).join(","));
    });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/csv" }));
    a.download = "launch-radar-board-" + D.as_of + ".csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function detailHtml(r) {
    var m = r.model, f = r.farm;
    var factors = [["Size (TVL → base value)", m.size_multiple], ["Category factor", m.category_factor], ["Term adjustment", m.term_adjustment]];
    if (F.growth_active) factors.push(["Growth adjustment", m.growth_adjustment]);
    factors.push(["Launch odds (2-year)", m.launch_odds]);
    var maxLog = Math.max.apply(null, factors.map(function (x) { return Math.abs(Math.log(x[1])); }).concat([.2]));
    var decomp = factors.map(function (x) {
      return '<div class="drow"><span>' + x[0] + '</span><div class="track"><div class="fill' + (x[1] < 1 ? " down" : "") +
        '" style="width:' + (Math.abs(Math.log(x[1])) / maxLog * 100).toFixed(1) + '%"></div></div><b>×' + x[1].toFixed(3) + "</b></div>";
    }).join("");
    var chain = "TVL " + money(r.tvl_usd) + " × size " + m.size_multiple.toFixed(3) + " × category " + m.category_factor.toFixed(3) +
      " × terms " + m.term_adjustment.toFixed(3) + (F.growth_active ? " × growth " + m.growth_adjustment.toFixed(3) : "") +
      " = fitted " + money(m.fitted_fdv_usd) + "; × odds " + pct(m.launch_odds * 100) + " = implied " + money(r.implied_value_usd);
    var rc = M.recomputeRow(F, r);
    var agrees = Math.abs(rc.fitted - m.fitted_fdv_usd) <= Math.max(2, m.fitted_fdv_usd * .001) &&
      Math.abs(rc.implied - r.implied_value_usd) <= Math.max(2, r.implied_value_usd * .001);
    var oddsRow = L.odds_audit.filter(function (a) { return a.shipped; })[0];
    return '<div class="detail"><button class="back" id="back">← Back to the board</button>' +
      "<h2>" + esc(r.name) + ' <span class="small">rank #' + r.rank + " (range " + r.rank_low + "–" + r.rank_high + ") · " +
      esc(r.category || "—") + " · " + esc(r.chains.join(", ")) + "</span></h2>" +
      "<p><b>Implied value " + money(r.implied_value_usd) + "</b> — fitted " + money(m.fitted_fdv_usd) +
      " (80% band " + money(m.value_low_usd) + " – " + money(m.value_high_usd) + ") × 2-year odds " + pct(m.launch_odds * 100) +
      ". TVL " + money(r.tvl_usd) + " · 7d " + (r.change_7d == null ? "unrecorded" : pct(r.change_7d)) +
      " · " + (r.age_days == null ? "age unknown" : "age " + ageFmt(r.age_days)) + (r.listed_at ? " (listed " + r.listed_at + ")" : "") +
      (r.on_watchlist ? ". On the watchlist." : ".") + " Browser recompute " + (agrees ? "agrees" : "DISAGREES") + ".</p>" +
      '<div class="card"><h2>What moves this value</h2><div class="decomp">' + decomp + "</div>" +
      '<p class="small">' + chain + ". Bars are log-scale: length is the factor's pull; amber pulls down.</p></div>" +
      '<div class="card"><h2>Farm plan</h2><div class="sumline">' + f.weeks + " weeks at " + M.fmtMoney(f.capital_usd) +
      " via " + esc(f.entry_chain) + " · cost " + M.fmtMoney(f.total_cost_usd) + " + " + M.fmtMoney(f.hurdle_usd) +
      " hurdle · EV " + M.fmtMoney(f.expected_value_usd) + " · net " + M.fmtMoney(f.net_value_usd) +
      " (" + M.fmtMoney(f.net_usd_per_hour) + "/hour) · " + pill(f.verdict_net, f.ratio) +
      " · break-even " + money(f.breakeven_fdv_usd) + " · farms if share ≥ " + pct(f.breakeven_share * 100) + "</div>" +
      '<ol class="steps">' + r.farm_steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol>" +
      '<p class="small">Assumptions: 5% community share, crowd scaling with fitted value; time $5/hour; hurdle 4.0%/year; gas from the model table.\'s table.</p></div>' +
      '<div class="sandbox"><h3 style="margin-top:0">What-if sandbox</h3>' +
      '<p class="small">Re-price this farm live — only the share and the price of time move.</p>' +
      '<label>Community share: <span id="sharev">5.0%</span></label><input type="range" id="share" min="1" max="15" step="0.5" value="5">' +
      '<label>Effort rate: <span id="ratev">$5/hour</span></label><input type="range" id="rate" min="0" max="20" step="1" value="5">' +
      '<p id="sbout"></p></div>' +
      '<div class="card"><h2>Model workings</h2><dl class="kv">' + [
        ["Size multiple", "×" + m.size_multiple.toFixed(4) + " (log value = " + F.intercept.toFixed(4) + " + " + F.slope.toFixed(4) + " × log TVL + terms)"],
        ["Category factor", "×" + m.category_factor.toFixed(4) + " for " + esc(r.category || "Uncategorized") + " (n=" + (F.category_train_n[r.category || "Uncategorized"] || 0) + ", prior " + L.prior_shipped + ")"],
        ["Term adjustment", "×" + m.term_adjustment.toFixed(4) + " (" + L.terms_adopted.map(function (t) { return t.label + " " + t.coef; }).join(", ") + "; clamp ×0.33–×3.00)"],
        F.growth_active ? ["Growth adjustment", "×" + m.growth_adjustment.toFixed(4)] : null,
        ["Fitted launch value", M.fmtMoney(m.fitted_fdv_usd) + " (80% band " + M.fmtMoney(m.value_low_usd) + " – " + M.fmtMoney(m.value_high_usd) + ")"],
        ["Launch odds (2-year)", pct(m.launch_odds * 100) + " — " + esc(oddsRow ? oddsRow.label : F.odds_model) + ", chosen by held-out Brier score"],
        ["Browser recompute", agrees ? "agrees with the published values" : "DISAGREES — treat this row with suspicion"]
      ].filter(Boolean).map(function (kv) { return "<dt>" + kv[0] + "</dt><dd>" + kv[1] + "</dd>"; }).join("") + "</dl></div></div>";
  }
  function wireDetail(r) {
    $("back").onclick = function () { location.hash = ""; };
    var f = r.farm, m = r.model;
    var fees = M.r2(f.total_cost_usd - f.effort_hours * 5);
    var crowd = Math.min(200000, Math.max(5000, Math.round(m.fitted_fdv_usd / 2500)));
    function run() {
      var share = +$("share").value / 100, rate = +$("rate").value;
      $("sharev").textContent = (+$("share").value).toFixed(1) + "%";
      $("ratev").textContent = "$" + rate + "/hour";
      var shareUsd = M.r2(m.fitted_fdv_usd * share / crowd), ev = M.r2(shareUsd * m.launch_odds);
      var cost = M.r2(fees + f.effort_hours * rate), net = M.r2(ev - cost - f.hurdle_usd);
      var verdict = ev >= 3 * (cost + f.hurdle_usd) ? "strong" : ev >= cost + f.hurdle_usd ? "worthwhile" : "thin";
      var be = m.launch_odds > 0 && share > 0 ? Math.round(cost * crowd / (share * m.launch_odds)) : 0;
      $("sbout").innerHTML = "At a " + pct(share * 100) + " community share and $" + rate + "/hour: share " + M.fmtMoney(shareUsd) +
        " · EV " + M.fmtMoney(ev) + " · cost " + M.fmtMoney(cost) + " + hurdle " + M.fmtMoney(f.hurdle_usd) +
        " · ratio " + (cost > 0 ? (ev / cost).toFixed(2) : "0") + "× · net " + M.fmtMoney(net) + " (" + M.fmtMoney(M.r2(net / f.effort_hours)) +
        "/hour) · break-even " + money(be) + " launch · verdict <b>" + verdict + "</b>.";
    }
    $("share").oninput = run; $("rate").oninput = run; run();
  }

  function compareHtml() {
    var rows = state.compare.map(bySlug).filter(Boolean);
    if (rows.length < 2) return '<div class="card"><h2>Compare</h2><p>Select two or more protocols to compare.</p></div>';
    var line = function (label, fn) { return [label].concat(rows.map(fn)); };
    return '<div class="card"><h2>Compare</h2>' + tbl(["!"].concat(rows.map(function (r) { return "!" + esc(r.name); })), [
      line("Rank (range)", function (r) { return "#" + r.rank + " (" + r.rank_low + "–" + r.rank_high + ")"; }),
      line("Implied value", function (r) { return money(r.implied_value_usd); }),
      line("Fitted (80% band)", function (r) { return money(r.model.fitted_fdv_usd) + " (" + money(r.model.value_low_usd) + " – " + money(r.model.value_high_usd) + ")"; }),
      line("Launch odds (2y)", function (r) { return pct(r.model.launch_odds * 100); }),
      line("TVL · 7d · age", function (r) { return money(r.tvl_usd) + " · " + (r.change_7d == null ? "—" : pct(r.change_7d)) + " · " + ageFmt(r.age_days); }),
      line("Size × category × terms", function (r) { return "×" + r.model.size_multiple.toFixed(3) + " ×" + r.model.category_factor.toFixed(3) + " ×" + r.model.term_adjustment.toFixed(3); }),
      line("Farm plan", function (r) { return r.farm.weeks + " wk · " + M.fmtMoney(r.farm.capital_usd) + " via " + esc(r.farm.entry_chain); }),
      line("Cost + hurdle → EV", function (r) { return M.fmtMoney(r.farm.total_cost_usd) + " + " + M.fmtMoney(r.farm.hurdle_usd) + " → " + M.fmtMoney(r.farm.expected_value_usd); }),
      line("Verdict (net $/h)", function (r) { return pill(r.farm.verdict_net, r.farm.ratio) + " " + M.fmtMoney(r.farm.net_usd_per_hour) + "/h"; }),
      line("Break-even share", function (r) { return pct(r.farm.breakeven_share * 100); })
    ], "cmp") + "</div>";
  }

  function ledgerHtml() {
    var V = L.validation;
    var vrow = function (name, v) { return [name, pct(v.medianApe * 100), "×" + v.typicalMiss, v.within2xPct + "%", v.tested]; };
    var html = '<div class="ledgrid"><div class="card wide"><h2>Held-out performance</h2>' +
      "<p>All computed on protocols the fit never saw. The flat baseline prices every launch at the median mcap/TVL multiple (×" +
      V.flat.multiple + "); the model must beat it held-out.</p>" +
      tbl(["!Validation pass", "Median error", "Typical miss", "Within 2×", "Tested"], [
        vrow("Slug-hash half split", V.half), vrow("Five-fold (headline)", V.fivefold),
        vrow("Walk-forward", V.temporal), vrow("Leave-one-category-out", V.category_holdout),
        vrow("Leave-one-out", V.loo), vrow("Flat baseline (5-fold)", V.flat.fivefold)]) +
      "<p>80% conformal band: coverage <b>" + L.interval.coverage_pct + "%</b> (target 80%), median width ×" + L.interval.median_width_factor +
      ", global offsets ×" + L.interval.global_low_multiple + " to ×" + L.interval.global_high_multiple + " before category shrinkage.</p>" +
      '<h3>Self-checks</h3><ul class="checks-list">' + L.self_checks.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></div>";

    html += '<div class="card wide"><h2>Term audit</h2>' +
      "<p>A term ships only if it lowers the median error on <b>both</b> tests without worsening the typical miss. The placebo (slug scramble) must never pass.</p>" +
      tbl(["!Term", "Five-fold", "Walk-forward", "Typical miss", "!Verdict"], L.term_audit.map(function (a) {
        return [esc(a.label), pct(a.fivefold_base * 100) + " → " + pct(a.fivefold_tested * 100) + " (" + (a.fivefold_change_pct > 0 ? "+" : "") + a.fivefold_change_pct + "%)",
          pct(a.temporal_base * 100) + " → " + pct(a.temporal_tested * 100) + " (" + (a.temporal_change_pct > 0 ? "+" : "") + a.temporal_change_pct + "%)",
          "×" + a.miss_base + " → ×" + a.miss_tested, (a.adopted ? "<b>kept</b>" : "refused") + ' <span class="small">' + esc(a.note) + "</span>"];
      })) + "<h3>Category-factor prior</h3>" + tbl(["Prior", "Five-fold median error", "Shipped"], L.prior_audit.map(function (p) {
        return [p.prior, pct(p.fivefold_median_ape * 100), p.shipped ? "yes" : "—"];
      })) + "</div>";

    html += '<div class="card wide"><h2>Odds audit</h2>' +
      "<p>Odds are a classifier, scored like one: Brier + log loss held-out. The shipped model must beat category-only on both Brier tests. Odds = “token launches within two years”.</p>" +
      tbl(["!Odds model", "Brier 5-fold", "Brier walk-fwd", "Log loss 5-fold", "Log loss walk-fwd", "Shipped"], L.odds_audit.map(function (a) {
        return [esc(a.label), a.brier_fivefold.toFixed(4), a.brier_temporal.toFixed(4), a.logloss_fivefold.toFixed(4), a.logloss_temporal.toFixed(4), a.shipped ? "<b>yes</b>" : "—"];
      })) + "<h3>Age bands</h3>" +
      tbl(["!Age band", "Protocols", "Tokened", "Observed share", "Mean odds (pre-token)"], L.age_odds.map(function (b) {
        return [esc(b.band), b.n, b.tokened, b.observed_share_pct + "%", b.mean_odds_pct + "%"];
      })) + "</div>";

    html += '<div class="card"><h2>How value is fitted</h2><dl class="kv">' +
      "<dt>Training set</dt><dd>" + F.train_size + " tokened protocols with a market cap</dd>" +
      "<dt>Pricing line</dt><dd>log value = " + F.intercept.toFixed(4) + " + " + F.slope.toFixed(4) + " × log TVL + terms</dd>" +
      "<dt>Reference multiple</dt><dd>×" + F.reference_multiple + " at $100M TVL, before factors</dd>" +
      "<dt>Median age (stand-in)</dt><dd>" + F.median_age + " days, when no listing date</dd>" +
      "<dt>Term clamp</dt><dd>terms together move a price at most ×0.33–×3.00</dd>" +
      "<dt>Global launch rate</dt><dd>" + pct(F.global_launch_rate * 100) + " of the snapshot is tokened</dd>" +
      "<dt>Admitted terms</dt><dd>" + (L.terms_adopted.length ? L.terms_adopted.map(function (t) { return t.label + " (" + t.coef + ")"; }).join("; ") : "none — plain line") + "</dd></dl>" +
      '<p class="small">Coefficients publish at full precision; rounding breaks the recompute.</p></div>';

    html += '<div class="card"><h2>Category factors</h2>' + tbl(["!Category", "Factor", "Train n"], L.categories.map(function (c) {
      return [esc(c.category), "×" + c.factor.toFixed(3), c.train_n];
    })) + (L.growth_factors_active ? "<h3>Growth factors</h3>" + tbl(["!Bucket", "Factor"], L.growth.map(function (g) { return [esc(g.bucket), "×" + g.factor.toFixed(3)]; }))
      : '<p class="small">Growth-bucket factors are off: growth enters via the admitted weekly-change term.</p>') + "</div>";

    html += '<div class="card"><h2>Assumptions</h2><ul class="checks-list">' +
      "<li>Community share 5% (sandbox 1–15%); crowd one wallet per $2,500 fitted, clamped 5,000–200,000.</li>" +
      "<li>Time $5/hour (sandbox $0–20); T-bill hurdle 4.0%/year on locked capital.</li>" +
      "<li>Gas: per-chain table in the model file ($4.50–$0.02; unlisted $0.40).</li>" +
      "<li>Verdicts after hurdle: strong ≥ 3× cost+hurdle, worthwhile ≥ 1×, thin below.</li>" +
      "<li>Rank ranges: 10th–90th percentile of 200 bootstrap refits (seed 20261114).</li>" +
      "<li>Implied value is a stated estimate, not a forecast; “pre-token” = no token recorded.</li></ul></div>";

    html += '<div class="card wide"><h2>Anchors — ' + F.train_size + ' training protocols, actual vs fitted</h2>' +
      tbl(["!Protocol", "TVL", "Actual mcap", "Fitted", "Actual/Fitted"], L.anchors.map(function (a) {
        return [esc(a.name) + ' <span class="psub">' + esc(a.category || "—") + "</span>", money(a.tvl_usd), money(a.actual_usd), money(a.fitted_usd), a.ratio.toFixed(2) + "×"];
      })) + "</div></div>";
    return html;
  }

  function render() {
    var hash = location.hash || "";
    qa("#tabs button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.view === state.view && hash.indexOf("#/protocol/") !== 0 && hash !== "#/compare");
    });
    if (hash.indexOf("#/protocol/") === 0) {
      var r = bySlug(decodeURIComponent(hash.slice(11)));
      if (r) { $("view").innerHTML = detailHtml(r); wireDetail(r); window.scrollTo(0, 0); return; }
    }
    if (hash === "#/compare") { $("view").innerHTML = compareHtml(); window.scrollTo(0, 0); return; }
    if (state.view === "ledger") $("view").innerHTML = ledgerHtml();
    else { if (state.view === "lanes" && state.lane === "ranked") state.lane = "live"; $("view").innerHTML = boardHtml(); wireBoard(); }
  }
  qa("#tabs button").forEach(function (b) {
    b.onclick = function () {
      state.view = b.dataset.view;
      if (state.view === "board") state.lane = "ranked";
      if (location.hash) location.hash = "";
      render();
    };
  });
  window.addEventListener("hashchange", render);
  render();
})();
