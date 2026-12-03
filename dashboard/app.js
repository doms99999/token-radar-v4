/* Launch Radar page: renders window.RADAR, recomputes rows live. */
(function(){
"use strict";
var D=window.RADAR,M=window.RadarModel,F=D.fit,L=D.ledger;
var $=function(id){return document.getElementById(id);};
var esc=function(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});};
var qa=function(sel){return Array.prototype.slice.call(document.querySelectorAll(sel));};
function money(x){if(x==null)return"—";var a=Math.abs(x),s=x<0?"-$":"$";
if(a>=1e9)return s+(a/1e9).toFixed(2)+"B";if(a>=1e6)return s+(a/1e6).toFixed(1)+"M";
if(a>=1e3)return s+(a/1e3).toFixed(1)+"K";return s+a.toFixed(a%1?2:0);}
function pct(x){return x==null?"—":x.toFixed(1)+"%";}
function ageFmt(d){return d==null?"unknown":d<60?d+" d":d<730?Math.round(d/30.44)+" mo":(d/365).toFixed(1)+" yr";}
function chgFmt(c){return c==null?"—":'<span class="'+(c>=0?"pos":"neg")+'">'+(c>=0?"+":"")+c.toFixed(1)+"%</span>";}
function chainsFmt(ch){return!ch.length?"—":ch[0]+(ch.length>1?" +"+(ch.length-1):"");}
var VL={strong:"FARM",worthwhile:"MARGINAL",thin:"SKIP"};
function pill(v){return'<span class="pill '+v+'">'+VL[v]+"</span>";}
function tbl(head,rows,cls){return"<table"+(cls?' class="'+cls+'"':"")+"><thead><tr>"+
head.map(function(h){return h[0]==="!"?'<th class="l">'+h.slice(1)+"</th>":"<th>"+h+"</th>";}).join("")+
"</tr></thead><tbody>"+rows.map(function(r){return"<tr>"+r.map(function(c,i){return"<td"+(head[i][0]==="!"?' class="l"':"")+">"+c+"</td>";}).join("")+"</tr>";}).join("")+"</tbody></table>";}

var sc={planPct:.0002,share:.07,weeks:12};
function farmOf(r){return M.farmEconomics({tvl:r.tvl_usd,chains:r.chains,ageDays:r.age_days},r.model.fitted_fdv_usd,r.model.launch_odds,sc);}
function verdictCounts(){var c={strong:0,worthwhile:0,thin:0};D.rows.forEach(function(r){c[farmOf(r).verdict_net]++;});return c;}

/* integrity strip: live recompute checks */
var agree=0;
D.rows.forEach(function(r){var rc=M.recomputeRow(F,r);
if(Math.abs(rc.fitted-r.model.fitted_fdv_usd)<=Math.max(2,r.model.fitted_fdv_usd*.001)&&
Math.abs(rc.implied-r.implied_value_usd)<=Math.max(2,r.model.fitted_fdv_usd*.00006))agree++;});
var watchOn=D.rows.filter(function(r){return r.on_watchlist;}).length;
var orderOk=D.rows.every(function(r,i){return r.rank===i+1&&(i===0||D.rows[i-1].implied_value_usd>=r.implied_value_usd);});
var laneSum=D.accounting.ranked+D.accounting.live+D.accounting.aside;
var sumImplied=D.rows.reduce(function(s,r){return s+r.implied_value_usd;},0);
var csum=M.boardChecksum(D.rows);
function chip(ok,text){return'<span class="chip'+(ok?"":" bad")+'">'+(ok?"✓ ":"✗ ")+text+"</span>";}
$("strip").innerHTML=
chip(agree===D.rows.length,"table = board.json: "+agree+"/"+D.rows.length+" recomputed")+
chip(orderOk,"ranks 1–"+D.rows.length+" in order")+
chip(sumImplied===D.totals.implied_usd,"totals equal: "+money(sumImplied))+
chip(csum===D.totals.checksum,"checksum "+csum)+
chip(watchOn===D.watchlist_size,"watchlist "+watchOn+"/"+D.watchlist_size)+
chip(laneSum===D.accounting.total,"ledger "+laneSum+"/"+D.accounting.total);
$("meta").textContent="DefiLlama "+D.as_of+" · model "+D.model_version+", refitted here";
var oddsBase=L.odds_ladder[0],oddsShip=L.odds_ladder.filter(function(r){return r.kept;}).pop();
var hon=L.range_honesty.temporal,h5=L.range_honesty.fivefold;
function statCards(){var vc=verdictCounts();
var best=D.rows.filter(function(r){return farmOf(r).verdict_net==="strong";}).sort(function(a,b){return farmOf(b).net_usd_per_hour-farmOf(a).net_usd_per_hour;})[0]||D.rows[0];
var S=function(t,b,s){return'<div class="stat"><span>'+t+"</span><b>"+b+"</b><small>"+s+"</small></div>";};
$("stats").innerHTML=
S("Walk-forward miss","×"+F.wf_typical_miss+" <i>vs ×"+F.flat_wf_miss+" flat</i>","five-fold ×"+F.typical_miss_factor+" · "+F.train_size+" tokens")+
S("Range honest?",Math.round(hon.in50Pct)+"% · "+Math.round(hon.in80Pct)+"%","P25–P75 · P10–P90 (stated 50·80)")+
S("Odds Brier vs base",oddsShip.brier_temporal.toFixed(3)+" <i>vs "+oddsBase.brier_temporal.toFixed(3)+"</i>","walk-fwd · "+oddsShip.right_temporal+"% right vs "+oddsBase.right_temporal+"%")+
S("Terms kept",L.kept_value+" value · "+L.kept_odds+" odds","rest shown below, not used")+
S("Worth farming",vc.strong+" of "+D.rows.length,"best "+(vc.strong?"FARM ":"net ")+esc(best.name)+" "+M.fmtMoney(farmOf(best).net_usd_per_hour)+"/h")+
S("Watchlist ranked",watchOn+" / "+D.watchlist_size,"+"+D.accounting.ranked_offlist+" off-list ranked");}
$("formula").innerHTML="<b>Implied value = TVL × fitted multiple</b> (value if a token launches) <b>× token odds</b> (peer record). "+
"Launch value "+money(Math.exp(F.intercept+F.slope*Math.log(1e8)))+" at $100M TVL × exp("+F.slope.toFixed(3)+" × ln(TVL/$100M)), "+F.train_size+" tokens. Rank = launch worth; verdict = farm net of fees.";
(function(){var A=D.accounting,ar=A.aside_reasons;
var segs=[["Ranked watchlist",A.ranked_watchlist,"#2f9e6e"],["Ranked off-list",A.ranked_offlist,"#57b8a2"],
["Trades · priced comp",A.live_priced,"#e0a83c"],["Recorded · no cap",A.live_nocap,"#8a94a6"],
["Out · exchange",(ar["exchange"]||0)+(ar["exchange product"]||0),"#5b6472"],
["Out · versioned/wrapped",(ar["versioned pool"]||0)+(ar["wrapped or staked product"]||0),"#454c59"],
["Out · staked/bridged",ar["staked or bridged product"]||0,"#333a46"]];
$("acct").innerHTML='<div class="accthead"><b>Protocol accounting</b><span>all '+A.total+' in exactly one group · board implied '+money(D.totals.implied_usd)+" · TVL "+money(D.totals.tvl_usd)+"</span></div>"+
'<div class="acctbar">'+segs.map(function(s){return'<i style="width:'+(100*s[1]/A.total).toFixed(2)+"%;background:"+s[2]+'"></i>';}).join("")+"</div>"+
'<div class="acctleg">'+segs.map(function(s){return'<span><i style="background:'+s[2]+'"></i>'+s[0]+" <b>"+s[1]+"</b></span>";}).join("")+"</div>";})();
function tagOf(r,base){return r.rung===base?'<span class="base">baseline</span>':r.rung==="placebo"?'<span class="ctl">must not help</span>':r.kept?'<span class="kept">kept</span>':'<span class="ref">not kept</span>';}
(function(){var vrows=L.value_ladder.map(function(r){return[esc(r.label.replace(" (ln TVL)","").replace("Size curvature","Curvature").replace(" (years listed)","").replace(" (control)","").replace("category effect · winsorized mean · prior 48","category factor").replace("size line, ln TVL","size line")),"×"+r.fivefold_miss.toFixed(2),"×"+r.temporal_miss.toFixed(2),tagOf(r,"flat")];});
var orows=L.odds_ladder.map(function(r){return[esc(r.label.replace(", ln","").replace(", shrunk","")),r.brier_tenfold.toFixed(3)+" ("+r.right_tenfold+"%)",r.brier_temporal.toFixed(3)+" ("+r.right_temporal+"%)",tagOf(r,"base")];});
var hrows=[["within ×3 of the model",Math.round(h5.within3Pct)+"%",Math.round(hon.within3Pct)+"%"],
["inside P25–P75, stated 50%",Math.round(h5.in50Pct)+"%",Math.round(hon.in50Pct)+"%"],
["inside P10–P90, stated 80%",Math.round(h5.in80Pct)+"%",Math.round(hon.in80Pct)+"%"]];
var ageRows=L.age_odds.slice(0,3).map(function(b){return[esc(b.band),b.n,Math.round(b.observed_share_pct)+"%"];});
$("evidence").innerHTML='<div class="evhead"><b>Out-of-sample evidence</b><span>kept only if it lowers the held-out miss in both tests</span></div>'+
'<div class="evgrid"><div><h3>Value if a token launches · typical miss</h3><div class="evsplit">'+
tbl(["!Term, added in order","Five-fold","Walk-fwd",""],vrows.slice(0,6),"ev")+
tbl(["!Term","Five-fold","Walk-fwd",""],vrows.slice(6),"ev")+"</div>"+
'<p class="evsmall">Fitted '+F.intercept.toFixed(2)+" + "+F.slope.toFixed(3)+"×lnTVL · cat ×"+F.cat_min.toFixed(2)+"–×"+F.cat_max.toFixed(2)+" · logits "+
F.odds_inputs.feature_ids.map(function(id,j){return id+" "+(F.odds_inputs.weights[j]>=0?"+":"")+F.odds_inputs.weights[j].toFixed(2);}).join(" ")+'.</p></div>'+
'<div><h3>Token odds · Brier (called right)</h3>'+
tbl(["!Term, added in order","Ten-fold","Walk-forward",""],orows,"ev")+"</div>"+
'<div><h3>Is the printed range honest?</h3>'+tbl(["!Share of real caps","Five-fold","Walk-forward"],hrows,"ev")+
'<h3>The record behind the odds</h3>'+tbl(["!Years listed","Peers","Record a token"],ageRows,"ev")+"</div></div>";})();
$("foot").innerHTML="Snapshot "+D.as_of+" · "+D.accounting.total+" protocols: "+D.accounting.ranked+" ranked, "+D.accounting.live+
" live, "+D.accounting.aside+" set aside. Model "+D.model_version+" · walk-forward miss ×"+F.wf_typical_miss+
" vs flat ×"+F.flat_wf_miss+" · Brier "+oddsShip.brier_temporal.toFixed(3)+" vs base "+oddsBase.brier_temporal.toFixed(3)+
" · 80% band coverage "+Math.round(hon.in80Pct)+"%.<br>Implied value is an estimate, not a forecast or financial advice. Check break-even before farming.";

var pins=[];try{pins=JSON.parse(localStorage.getItem("launch-radar-pins")||"[]");}catch(e){pins=[];}
var state={view:"board",lane:"ranked",vtab:"all",q:"",cat:"",chain:"",watchOnly:false,pinnedOnly:false,sort:"implied",compare:[],budget:3};
function savePins(){try{localStorage.setItem("launch-radar-pins",JSON.stringify(pins));}catch(e){}}
function bySlug(slug){return D.rows.filter(function(r){return r.slug===slug;})[0];}
function filteredRows(){var q=state.q.trim().toLowerCase();
var rows=D.rows.filter(function(r){
if(q&&(r.name+" "+r.slug+" "+(r.category||"")+" "+r.chains.join(" ")).toLowerCase().indexOf(q)===-1)return false;
if(state.cat&&r.category!==state.cat)return false;
if(state.chain&&r.chains.indexOf(state.chain)===-1)return false;
if(state.vtab!=="all"&&farmOf(r).verdict_net!==state.vtab)return false;
if(state.watchOnly&&!r.on_watchlist)return false;
if(state.pinnedOnly&&pins.indexOf(r.slug)===-1)return false;return true;});
var key={implied:function(r){return-r.implied_value_usd;},tvl:function(r){return-r.tvl_usd;},
odds:function(r){return-r.model.launch_odds;},netph:function(r){return-farmOf(r).net_usd_per_hour;},name:function(r){return r.name;}}[state.sort];
return rows.sort(function(a,b){var ka=key(a),kb=key(b);return ka<kb?-1:ka>kb?1:a.rank-b.rank;});}
function shortlistHtml(){var cand=D.rows.map(function(r){return{r:r,f:farmOf(r)};})
.filter(function(x){return x.f.verdict_net==="strong";})
.sort(function(a,b){return b.f.net_usd_per_hour-a.f.net_usd_per_hour;}).slice(0,6);
var picked=[],used=0,cap=0,net=0;
cand.forEach(function(x){var hpw=x.f.effort_hours/x.f.weeks;
if(used+hpw<=state.budget+1e-9){picked.push(x);used+=hpw;cap+=x.f.capital_usd;net+=x.f.net_value_usd;}});
return'<div class="shortline"><b>Farm shortlist</b> '+
(picked.length?picked.map(function(x){return esc(x.r.name)+" "+M.fmtMoney(x.f.net_usd_per_hour)+"/h";}).join(" · "):(cand.length?"nothing fits":"no FARM rows here"))+
' <span class="small">— '+M.fmtMoney(cap)+" · "+M.fmtMoney(net)+" net · "+used.toFixed(2)+" h/wk. FARM-only: net beats the 4% T-bill on the deposit and pays ≥$25/h; MARGINAL rows may pay more $/h on bigger deposits yet miss that bar.</span>"+
' <label class="budget">Budget '+state.budget+' h/wk <input type="range" id="budget" min="1" max="10" step="0.5" value="'+state.budget+'"></label></div>';}
function boardHtml(){var cats={},chains={};
D.rows.forEach(function(r){if(r.category)cats[r.category]=1;r.chains.forEach(function(c){chains[c]=1;});});
var opt=function(v,cur){return'<option value="'+esc(v)+'"'+(v===cur?" selected":"")+">"+esc(v)+"</option>";};
var vc=verdictCounts();
var lanesHtml='<div class="lanes">'+["ranked","live","aside"].map(function(lane){
var label=lane==="ranked"?"Ranked ("+D.accounting.ranked+")":lane==="live"?"Live tokens ("+D.accounting.live+")":"Set aside ("+D.accounting.aside+")";
return'<button data-lane="'+lane+'"'+(state.lane===lane?' class="on"':"")+">"+label+"</button>";}).join("")+"</div>";
var html="";
if(state.lane==="ranked"){
var vt=[["all","All "+D.rows.length],["strong","Farm "+vc.strong],["worthwhile","Marginal "+vc.worthwhile],["thin","Skip "+vc.thin]];
var opts=function(list,cur){return list.map(function(o){return'<option value="'+o[0]+'"'+(o[0]===cur?" selected":"")+">"+o[1]+"</option>";}).join("");};
html+='<div class="scenrow"><span class="mfmark sm">make.fun</span>'+lanesHtml+'<div class="vtabs">'+vt.map(function(t){
return'<button data-vtab="'+t[0]+'"'+(state.vtab===t[0]?' class="on"':"")+">"+t[1]+"</button>";}).join("")+
'</div><div class="scen"><label>Plan size <select id="planpct">'+opts([[.0002,"0.02% of TVL"],[.0005,"0.05% of TVL"],[.001,"0.1% of TVL"]],sc.planPct)+
'</select></label><label>Drop share <b id="sharev">'+(sc.share*100).toFixed(1)+'%</b><input type="range" id="share" min="1" max="20" step="0.5" value="'+sc.share*100+'"></label>'+
'<label>Horizon <select id="weeks">'+opts([[8,"8 wk"],[12,"12 wk"],[16,"16 wk"],[26,"26 wk"]],sc.weeks)+"</select></label></div></div>";
html+=shortlistHtml();
var sel=function(id,label,all,values,cur){return'<div><label>'+label+'</label><select id="'+id+'"><option value="">'+all+"</option>"+
values.map(function(v){return opt(v,cur);}).join("")+"</select></div>";};
html+='<div class="card"><div class="controls">'+
'<div><label>Search</label><input type="search" id="q" placeholder="name or slug…" value="'+esc(state.q)+'"></div>'+
sel("cat","Category","All categories",Object.keys(cats).sort(),state.cat)+
sel("chain","Chain","All chains",Object.keys(chains).sort(),state.chain)+
'<div class="checks"><label><input type="checkbox" id="watchOnly"'+(state.watchOnly?" checked":"")+"> Watchlist only</label>"+
'<label><input type="checkbox" id="pinnedOnly"'+(state.pinnedOnly?" checked":"")+"> Pinned only</label></div>"+
'<div><label>Sort</label><select id="sort">'+
[["implied","Implied ↓"],["netph","Net $/h ↓"],["odds","Odds ↓"],["tvl","TVL ↓"],["name","Name A–Z"]]
.map(function(s){return'<option value="'+s[0]+'"'+(s[0]===state.sort?" selected":"")+">"+s[1]+"</option>";}).join("")+
'</select></div><button class="btn" id="csv">CSV</button><button class="btn ghost" id="clear">Reset</button><span class="count" id="count"></span></div>'+
'<div id="cmpbar"></div><div id="tablewrap"></div>'+
'<p class="small">Click a row: figure, peers, plan. Ranges: 10th–90th pct, 200 refits.</p></div>';
}else if(state.lane==="live"){
html+=lanesHtml+'<div class="card"><h2>Live tokens — the pricing anchors</h2><p class="small">24 largest tokened protocols; the line fits all '+
F.train_size+' with a cap. Actual vs fitted eyeballs the fit.</p>'+
tbl(["!Protocol","Mcap","TVL","Mcap/TVL","7d","Fitted","A/F"],D.live.map(function(r){
return[esc(r.name),money(r.mcap_usd),money(r.tvl_usd),r.mcap_tvl.toFixed(3)+"×",chgFmt(r.change_7d),money(r.fitted_fdv_usd),r.ratio.toFixed(2)+"×"];}))+"</div>";
}else{
html+=lanesHtml+'<div class="card"><h2>Set aside — pre-token, not farmable as ranked</h2><p class="small">Every excluded pre-token protocol: '+
Object.keys(D.accounting.aside_reasons).map(function(k){return D.accounting.aside_reasons[k]+" "+k;}).join(", ")+".</p>"+
tbl(["!Protocol","TVL","!Category","!Reason","Age"],D.aside_rows.map(function(r){
return[esc(r.name)+'<div class="psub">'+esc(chainsFmt(r.chains))+"</div>",money(r.tvl_usd),esc(r.category||"—"),esc(r.reason),ageFmt(r.age_days)];}))+"</div>";}
return html;}
function rankedTableHtml(){var rows=filteredRows();
var vc=verdictCounts();
qa("[data-vtab]").forEach(function(b){var k=b.dataset.vtab;
b.textContent=(k==="all"?"All "+D.rows.length:k==="strong"?"Farm "+vc.strong:k==="worthwhile"?"Marginal "+vc.worthwhile:"Skip "+vc.thin);});
var totI=rows.reduce(function(s,r){return s+r.implied_value_usd;},0);
var totT=rows.reduce(function(s,r){return s+r.tvl_usd;},0);
$("count").textContent=rows.length+" of "+D.rows.length+" rows · "+money(totT)+" TVL · "+money(totI)+" implied"+
(state.compare.length?" · "+state.compare.length+" selected for compare":"")+(pins.length?" · "+pins.length+" pinned":"");
$("cmpbar").innerHTML=state.compare.length?
'<div class="sumline"><b>'+state.compare.length+" selected:</b> "+state.compare.map(function(s){return esc(bySlug(s).name);}).join(", ")+
'<button class="btn" id="gocmp"'+(state.compare.length<2?" disabled":"")+'>Compare</button><button class="btn ghost" id="clearcmp">Clear</button>'+
(state.compare.length>=3?'<span class="small">Max 3.</span>':"")+"</div>":"";
var gocmp=$("gocmp");if(gocmp)gocmp.onclick=function(){location.hash="#/compare";};
var cc=$("clearcmp");if(cc)cc.onclick=function(){state.compare=[];rankedTableHtml();};
$("tablewrap").innerHTML=tbl(["# · Range","!Protocol","TVL","7D","No-token age","Token odds","If it launches","Implied value","P25–P75","Verdict · net of fees","Net $/h",""],rows.map(function(r){
var f=farmOf(r),m=r.model;
var pinned=pins.indexOf(r.slug)!==-1,inCmp=state.compare.indexOf(r.slug)!==-1;
return['<b>'+r.rank+'</b><span class="range">'+r.rank_low+"–"+r.rank_high+"</span>",
'<span class="pname">'+esc(r.name)+"</span>"+(r.on_watchlist?'<span class="badge">Watchlist</span>':'<span class="badge off">Off-list</span>')+
'<div class="psub">'+esc(r.category||"—")+" · "+esc(chainsFmt(r.chains))+"</div>",
money(r.tvl_usd),chgFmt(r.change_7d),ageFmt(r.age_days),
'<div class="oddsbar"><i style="width:'+(m.launch_odds*100).toFixed(0)+'%"></i></div>'+pct(m.launch_odds*100),
money(m.fitted_fdv_usd),"<b>"+money(r.implied_value_usd)+"</b>",
money(m.value_q25_usd)+"–"+money(m.value_q75_usd),
pill(f.verdict_net)+" <b>"+M.fmtMoney(f.net_value_usd)+'</b><div class="psub">'+M.fmtMoney(f.expected_value_usd)+" − "+M.fmtMoney(f.fees_usd)+" fees</div>",
M.fmtMoney(f.net_usd_per_hour),
'<button class="star'+(pinned?" on":"")+'" data-pin="'+esc(r.slug)+'" title="Pin">★</button><input type="checkbox" data-cmp="'+esc(r.slug)+'"'+(inCmp?" checked":"")+">"];}),"board");
qa("#tablewrap tbody tr").forEach(function(tr,i){tr.className="row";
tr.onclick=function(e){var p=e.target.dataset.pin,c=e.target.dataset.cmp;
if(p){var j=pins.indexOf(p);if(j===-1)pins.push(p);else pins.splice(j,1);savePins();rankedTableHtml();return;}
if(c){if(e.target.checked){if(state.compare.length>=3){e.target.checked=false;return;}state.compare.push(c);}
else state.compare=state.compare.filter(function(s){return s!==c;});rankedTableHtml();return;}
location.hash="#/protocol/"+rows[i].slug;};});}
function wireBoard(){qa("[data-lane]").forEach(function(b){b.onclick=function(){state.lane=b.dataset.lane;render();};});
if(state.lane!=="ranked")return;
qa("[data-vtab]").forEach(function(b){b.onclick=function(){state.vtab=b.dataset.vtab;render();};});
$("planpct").onchange=function(){sc.planPct=+$("planpct").value;render();};
$("weeks").onchange=function(){sc.weeks=+$("weeks").value;render();};
$("share").oninput=function(){sc.share=+$("share").value/100;$("sharev").textContent=(+$("share").value).toFixed(1)+"%";statCards();rankedTableHtml();};
$("budget").oninput=function(){state.budget=+$("budget").value;render();};
[["q",0],["cat",0],["chain",0],["watchOnly",1],["pinnedOnly",1],["sort",0]].forEach(function(b){
var el=$(b[0]);el.oninput=el.onchange=function(){state[b[0]]=b[1]?el.checked:el.value;rankedTableHtml();};});
$("clear").onclick=function(){state.q="";state.cat="";state.chain="";state.vtab="all";
state.watchOnly=false;state.pinnedOnly=false;state.sort="implied";
sc={planPct:.0002,share:.07,weeks:12};render();};
$("csv").onclick=exportCsv;rankedTableHtml();}
function exportCsv(){
var q=function(v){v=v==null?"":String(v);return/[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;};
var lines=["rank,rank_low,rank_high,slug,name,category,chains,tvl_usd,change_7d,age_days,on_watchlist,implied_value_usd,fitted_fdv_usd,launch_odds,value_q25_usd,value_q75_usd,deposit_usd,drop_usd,fees_usd,net_usd,net_usd_per_hour,verdict,breakeven_share_pct"];
filteredRows().forEach(function(r){var f=farmOf(r),m=r.model;
lines.push([r.rank,r.rank_low,r.rank_high,r.slug,r.name,r.category||"",r.chains.join("; "),r.tvl_usd,r.change_7d,r.age_days,
r.on_watchlist,r.implied_value_usd,m.fitted_fdv_usd,m.launch_odds,m.value_q25_usd,m.value_q75_usd,
f.capital_usd,f.expected_value_usd,f.fees_usd,f.net_value_usd,f.net_usd_per_hour,VL[f.verdict_net],(f.breakeven_share*100).toFixed(2)].map(q).join(","));});
var a=document.createElement("a");
a.href=URL.createObjectURL(new Blob([lines.join("\n")+"\n"],{type:"text/csv"}));
a.download="launch-radar-board-"+D.as_of+".csv";a.click();URL.revokeObjectURL(a.href);}
function rungOf(id){return L.value_ladder.filter(function(x){return x.rung===id;})[0];}
function detailHtml(r){var m=r.model,f=farmOf(r),rc=M.recomputeRow(F,r);
var agrees=Math.abs(rc.fitted-m.fitted_fdv_usd)<=Math.max(2,m.fitted_fdv_usd*.001)&&Math.abs(rc.implied-r.implied_value_usd)<=Math.max(2,r.implied_value_usd*.001);
var catN=F.category_train_n[r.category||"Uncategorized"]||0,catR=rungOf("category"),lineR=rungOf("line");
var missTxt=function(x){return"miss ×"+x.fivefold_miss.toFixed(2)+" / ×"+x.temporal_miss.toFixed(2)+" held-out";};
var decomp=[["TVL","DefiLlama, "+D.as_of,money(r.tvl_usd)],
["Base multiple",F.train_size+" tokens at $100M TVL; line: "+missTxt(lineR),"×"+m.size_multiple.toFixed(2)],
["Category · "+esc(r.category||"Uncategorized"),catN+" priced, prior "+L.prior_shipped+"; "+missTxt(catR),"×"+m.category_factor.toFixed(2)],
["= Value if a token launches","TVL ×"+(m.fitted_fdv_usd/r.tvl_usd).toFixed(2)+"; half of held-out caps in "+money(m.value_q25_usd)+"–"+money(m.value_q75_usd),money(m.fitted_fdv_usd)],
["Token odds","age/category/size peers: Brier "+oddsShip.brier_temporal.toFixed(3)+" vs "+oddsBase.brier_temporal.toFixed(3)+" base","×"+m.launch_odds.toFixed(2)],
["= Implied value","P25–P75 "+money(m.value_q25_usd)+"–"+money(m.value_q75_usd)+" · P10–P90 "+money(m.value_low_usd)+"–"+money(m.value_high_usd)+" · rank "+r.rank_low+"–"+r.rank_high+" (200 refits)",money(r.implied_value_usd)]]
.map(function(d){return'<div class="drow"><div><b>'+d[0]+'</b><div class="psub">'+d[1]+'</div></div><b class="dval">'+d[2]+"</b></div>";}).join("");
var refused=L.value_ladder.filter(function(x){return!x.kept&&x.rung!=="flat"&&x.rung!=="placebo";})
.map(function(x){return esc(x.label.replace("+ ",""))+" ×"+x.fivefold_miss.toFixed(2)+"/×"+x.temporal_miss.toFixed(2);}).join("; ");
var peers=(D.peers[r.slug]||[]).map(function(p){return[esc(p.name)+' <span class="psub">· '+esc(p.symbol||"")+"</span>",esc(p.category||"—"),money(p.tvl_usd),money(p.mcap_usd),"×"+p.cap_tvl.toFixed(2),"×"+p.heldout_multiple.toFixed(2)];});
var deps=[1000,3000,10000,30000];
var matrix=tbl(["!Net by drop share × deposit"].concat(deps.map(money)),[.035,.07,.14].map(function(s){
return[(s*100).toFixed(1)+"%"].concat(deps.map(function(d){
var mf=M.farmEconomics({tvl:r.tvl_usd,chains:r.chains,ageDays:r.age_days},m.fitted_fdv_usd,m.launch_odds,{share:s,weeks:sc.weeks,deposit:d});
var near=deps.reduce(function(a,b){return Math.abs(b-f.capital_usd)<Math.abs(a-f.capital_usd)?b:a;});
return'<span class="'+(mf.net_value_usd>0?"pos":"neg")+(Math.abs(s-sc.share)<.001&&d===near?" hot":"")+'">'+M.fmtMoney(mf.net_value_usd)+"</span>";}));}),"matrix");
var steps=r.farm_steps.map(function(s,i){var cm=/ Cost: (.+?)\. Time: (.+?)\.?$/.exec(s),tm=/ Time: (.+?)\.?$/.exec(s);
var body=s.replace(/ Cost: .+$/,"").replace(/ Time: .+$/,"");
return'<li><span class="snum">'+(i+1)+'</span><div><p>'+esc(body)+'</p>'+(cm?' <span class="chip2">COST '+esc(cm[1])+"</span>":"")+' <span class="chip2">TIME '+esc(tm?tm[1]:"—")+"</span></div></li>";}).join("");
var dm=[["TVL",money(r.tvl_usd)],["7-day change",r.change_7d==null?"—":chgFmt(r.change_7d)],["Listed since",r.listed_at||"—"],["No-token age",ageFmt(r.age_days)]]
.map(function(x){return"<div><span>"+x[0]+"</span><b>"+x[1]+"</b></div>";}).join("");
var di=[["If a token launches",money(m.fitted_fdv_usd)],["Token odds",pct(m.launch_odds*100)],["P25–P75",money(m.value_q25_usd)+"–"+money(m.value_q75_usd)],["P10–P90",money(m.value_low_usd)+"–"+money(m.value_high_usd)]]
.map(function(x){return"<div><span>"+x[0]+"</span><b>"+x[1]+"</b></div>";}).join("");
var bench=[["Same "+money(f.capital_usd)+" in a 4% T-bill, "+f.weeks+" wk",M.fmtMoney(f.hurdle_usd)],
["Drop if a token launches (no odds)",M.fmtMoney(f.expected_share_usd)],
["Fees covered above drop share",pct(f.breakeven_share_fees*100)],
["Net beats T-bill above drop share",pct(f.breakeven_share*100)],
["Fees + T-bill covered above odds",pct(f.breakeven_odds*100)],
["Exit if TVL prints below (−17%)",money(f.exit_tvl_usd)]]
.map(function(x){return"<p>"+x[0]+" <b>"+x[1]+"</b></p>";}).join("");
return'<div class="detail"><span class="mfmark sm">make.fun</span> <button class="back" id="back">← Board / '+esc(r.name)+"</button>"+
'<div class="dhead"><div class="dtitle"><div class="drank">#'+r.rank+" of "+D.rows.length+" by implied value · rank "+r.rank_low+"–"+r.rank_high+" across bootstrap refits</div>"+
"<h2>"+esc(r.name)+"</h2><div class='dtags'>"+(r.on_watchlist?'<span class="badge">Watchlist</span>':'<span class="badge off">Off-list</span>')+
pill(f.verdict_net)+'<span class="dtag">'+esc(r.category||"—")+"</span>"+r.chains.slice(0,3).map(function(c){return'<span class="dtag">'+esc(c)+"</span>";}).join("")+
(r.chains.length>3?'<span class="dtag">+'+(r.chains.length-3)+" more</span>":"")+"</div>"+
'<div class="dmeta">'+dm+"</div></div>"+
'<div class="dimpl"><span>Implied value · a model estimate</span><b>'+money(r.implied_value_usd)+'</b><div class="dimplgrid">'+di+"</div>"+
'<p class="small">'+(agrees?"✓ Recomputed here: equals board.json.":"✗ Recompute disagrees.")+" Odds are the peers' record.</p></div></div>"+
'<div class="dgrid"><div><div class="card"><h2>How the figure is made</h2>'+decomp+
'<p class="small">Tested, not used: '+refused+".</p></div>"+
'<div class="card"><h2>Nearest priced peers · their tokens trade</h2>'+
(peers.length?tbl(["!Token","!Category","TVL","Market cap","Cap / TVL","Held-out model"],peers,"ev"):'<p class="small">No priced peer in this category.</p>')+"</div></div>"+
'<div><div class="card farmcard"><h2>Farm verdict '+pill(f.verdict_net)+'</h2><div class="sumline" id="dsum"></div>'+matrix+
'<p class="small">Drop = implied × share × deposit ÷ (TVL + deposit); net = drop − fees. FARM: net beats T-bill, ≥$25/h; SKIP: fees exceed drop.</p>'+
'<div class="bench"><h3>Benchmarks</h3>'+bench+"</div>"+
'<div class="sandbox"><div><label>Drop share: <span id="dsharev">'+pct(sc.share*100)+'</span></label><input type="range" id="dshare" min="1" max="20" step="0.5" value="'+sc.share*100+'"></div>'+
'<div><label>Deposit: <span id="ddepv">'+money(f.capital_usd)+'</span></label><input type="range" id="ddep" min="1000" max="50000" step="100" value="'+f.capital_usd+'"></div></div></div></div></div>'+
'<div class="card"><h2>Farm plan · '+r.farm_steps.length+' steps · '+money(f.capital_usd)+' · '+sc.weeks+' wk</h2><ol class="steps">'+steps+"</ol></div></div>";}
function wireDetail(r){$("back").onclick=function(){location.hash="";};
var m=r.model;
function run(){var share=+$("dshare").value/100,dep=+$("ddep").value,weeks=sc.weeks;
$("dsharev").textContent=pct(share*100);$("ddepv").textContent=money(dep);
var f=M.farmEconomics({tvl:r.tvl_usd,chains:r.chains,ageDays:r.age_days},m.fitted_fdv_usd,m.launch_odds,{share:share,weeks:weeks,deposit:dep});
$("dsum").innerHTML=VL[f.verdict_net]+": "+money(dep)+" × "+weeks+" wk → drop "+M.fmtMoney(f.expected_value_usd)+
" − fees "+M.fmtMoney(f.fees_usd)+" = net <b>"+M.fmtMoney(f.net_value_usd)+"</b> ("+M.fmtMoney(f.net_usd_per_hour)+
"/h, "+f.effort_hours+" h) vs "+M.fmtMoney(f.hurdle_usd)+" T-bill. Covered above "+pct(f.breakeven_share_fees*100)+
" share, "+pct(f.breakeven_odds*100)+" odds (model "+pct(m.launch_odds*100)+").";}
$("dshare").oninput=run;$("ddep").oninput=run;run();}
function compareHtml(){var rows=state.compare.map(bySlug).filter(Boolean);
if(rows.length<2)return'<div class="card"><h2>Compare</h2><p>Select two or more protocols.</p></div>';
var L=[["Rank (range)",function(r){return"#"+r.rank+" ("+r.rank_low+"–"+r.rank_high+")";}],
["Implied value",function(r){return money(r.implied_value_usd);}],
["If it launches (P25–P75)",function(r){return money(r.model.fitted_fdv_usd)+" ("+money(r.model.value_q25_usd)+"–"+money(r.model.value_q75_usd)+")";}],
["Token odds",function(r){return pct(r.model.launch_odds*100);}],
["Farm: drop − fees → net",function(r){var f=farmOf(r);return M.fmtMoney(f.expected_value_usd)+" − "+M.fmtMoney(f.fees_usd)+" → "+M.fmtMoney(f.net_value_usd);}],
["Verdict (net $/h)",function(r){var f=farmOf(r);return pill(f.verdict_net)+" "+M.fmtMoney(f.net_usd_per_hour)+"/h";}],
["Break-even share",function(r){return pct(farmOf(r).breakeven_share*100);}]];
return'<div class="card"><h2>Compare</h2>'+tbl(["!"].concat(rows.map(function(r){return"!"+esc(r.name);})),
L.map(function(x){return[x[0]].concat(rows.map(x[1]));}),"cmp")+"</div>";}
function ledgerHtml(){var V=L.validation;
var vrow=function(name,v){return[name,pct(v.medianApe*100),"×"+v.typicalMiss.toFixed(2),v.within2xPct+"%",v.tested];};
var html='<div class="ledgrid"><div class="card"><h2><span class="mfmark sm">make.fun</span> Value ladder — term audit</h2>'+
"<p class='small'>Ships only if the miss improves on <b>both</b> tests. The placebo must never pass.</p>"+
tbl(["!Rung","5-fold miss","Walk-fwd miss","5-fold err","Walk-fwd err","!Verdict"],L.value_ladder.map(function(r){
return[esc(r.label),"×"+r.fivefold_miss.toFixed(2),"×"+r.temporal_miss.toFixed(2),pct(r.fivefold_ape*100),pct(r.temporal_ape*100),
(r.kept?"<b>kept</b>":r.rung==="flat"?"baseline":"refused")+' <span class="small">'+esc(r.note)+"</span>"];}),"ev")+
"<h3>Category estimator × prior grid</h3>"+tbl(["!Estimator","Prior","5-fold","Walk-fwd","Passes","Shipped"],L.category_grid.map(function(g){
return[g.estimator==="wmean"?"winsorized mean":"median",g.prior,"×"+g.fivefold_miss.toFixed(2),"×"+g.temporal_miss.toFixed(2),g.passes?"yes":"—",g.shipped?"<b>yes</b>":"—"];}),"ev")+"</div>";
html+='<div class="card"><h2>Odds ladder — Brier audit</h2>'+
"<p class='small'>Brier held-out (ten-fold + walk-forward); ships only if both improve.</p>"+
tbl(["!Feature, added in order","Brier 10-fold","Brier walk-fwd","Right 10-fold","Right walk-fwd","!Verdict"],L.odds_ladder.map(function(r){
return[esc(r.label),r.brier_tenfold.toFixed(4),r.brier_temporal.toFixed(4),r.right_tenfold+"%",r.right_temporal+"%",
(r.kept?"<b>kept</b>":r.rung==="base"?"baseline":"refused")+' <span class="small">'+esc(r.note)+"</span>"];}),"ev")+
"<h3>Ridge λ grid</h3>"+tbl(["λ","Brier 10-fold","Brier walk-fwd","Shipped"],L.odds_lambda_grid.map(function(g){
return[g.lambda,g.brier_tenfold.toFixed(4),g.brier_temporal.toFixed(4),g.shipped?"<b>yes</b>":"—"];}),"ev")+"</div>";
html+='<div class="card"><h2>Held-out performance &amp; range honesty</h2>'+
"<p class='small'>On protocols the fit never saw. Flat: median cap/TVL ×"+V.flat.multiple+". Line: "+F.intercept.toFixed(4)+" + "+F.slope.toFixed(4)+" × log TVL (×"+F.reference_multiple+" at $100M); λ "+F.odds_inputs.lambda+".</p>"+
tbl(["!Validation pass","Median error","Typical miss","Within 2×","Tested"],[
vrow("Slug-hash half split",V.half),vrow("Five-fold (headline)",V.fivefold),
vrow("Walk-forward",V.temporal),vrow("Leave-one-category-out",V.category_holdout),
vrow("Leave-one-out",V.loo),vrow("Flat baseline (5-fold)",V.flat.fivefold)],"ev")+
"<h3>Range honesty by band</h3>"+tbl(["!Share of real caps","Five-fold","Walk-forward","Stated"],[
["within ×3 of the model",h5.within3Pct+"%",hon.within3Pct+"%","—"],
["inside P25–P75",h5.in50Pct+"%",hon.in50Pct+"%","50%"],
["inside P10–P90",h5.in80Pct+"%",hon.in80Pct+"%","80%"]],"ev")+
"<p class='small'>80% conformal band: median width ×"+L.interval.median_width_factor+", global offsets ×"+L.interval.global_low_multiple+" to ×"+L.interval.global_high_multiple+" before category shrinkage.</p>"+
'<h3>Self-checks</h3><ul class="checks-list">'+L.self_checks.map(function(s){return"<li>"+esc(s)+"</li>";}).join("")+"</ul></div></div>";
html+='<div class="ledgrid2"><div class="card"><h2>Category factors</h2><p class="small">'+L.categories.map(function(c){
return esc(c.category)+" ×"+c.factor.toFixed(2)+" ("+c.train_n+")";}).join(" · ")+"</p></div>";
html+='<div class="card"><h2>Assumptions</h2><ul class="checks-list">'+
"<li>Scenario: deposit = plan size (0.02% of TVL, $5k–$50k), drop share 7%, 12 wk — adjustable; verdicts re-price.</li>"+
"<li>Drop = implied × share × deposit ÷ (TVL + deposit); net = drop − fees. FARM: net beats the 4% T-bill, ≥ $25/h; MARGINAL: net positive; SKIP: fees exceed the drop. Yield while farming left out.</li>"+
"<li>Fees: entry + two touches/wk + exit at cheapest-chain gas ($4.50–$0.02, unlisted $0.40), +$2.50 &amp; gas for a second chain. Time 1 + 0.2×wk h.</li>"+
"<li>Rank ranges: 10th–90th percentile, 200 refits. “Pre-token” = no token recorded; implied value is an estimate, not a forecast.</li></ul></div></div>";
return html;}
function render(){var hash=location.hash||"";
statCards();
qa("#tabs button").forEach(function(b){
b.classList.toggle("on",b.dataset.view===state.view&&hash.indexOf("#/protocol/")!==0&&hash!=="#/compare");});
if(hash.indexOf("#/protocol/")===0){
var r=bySlug(decodeURIComponent(hash.slice(11)));
if(r){$("view").innerHTML=detailHtml(r);wireDetail(r);window.scrollTo(0,0);return;}}
if(hash==="#/compare"){$("view").innerHTML=compareHtml();window.scrollTo(0,0);return;}
if(state.view==="ledger")$("view").innerHTML=ledgerHtml();
else{if(state.view==="lanes"&&state.lane==="ranked")state.lane="live";$("view").innerHTML=boardHtml();wireBoard();}}
qa("#tabs button").forEach(function(b){b.onclick=function(){
state.view=b.dataset.view;
if(state.view==="board")state.lane="ranked";
if(location.hash)location.hash="";render();};});
window.addEventListener("hashchange",render);
render();
})();
