/* Launch Radar model core (launch-radar-7): one file builds the board
   and powers the page — pricing, odds, farm math, recompute. */
(function(){
"use strict";
var GAS={};
("Ethereum:4.5,Solana:.02,BNB Chain:.2,BSC:.2,Binance:.2,Avalanche:.25,Polygon:.02,Arbitrum:.12,Base:.05,Optimism:.08,"+
"zkSync Era:.1,Linea:.08,Scroll:.08,Mantle:.05,Blast:.05,Mode:.05,Taiko:.08,Sonic:.05,Fantom:.05,Gnosis:.02,Celo:.02,"+
"Tron:.3,TON:.05,Sui:.02,Aptos:.02,Near:.02,Cosmos:.05,Bitcoin:1.5,Hyperliquid:.05,Hyperliquid L1:.05,Monad:.05,"+
"Plasma:.05,Berachain:.08,Tempo:.05,Ink:.05,BOB:.08,World Chain:.05,Unichain:.05,Sei:.03,Movement:.03,Fuel:.05,"+
"Starknet:.1,Manta:.05,Zircuit:.05,Corn:.08,Eclipse:.02,Soon:.02").split(",").forEach(function(kv){
var i=kv.lastIndexOf(":");GAS[kv.slice(0,i)]=+kv.slice(i+1);});
var TERM_CLAMP=Math.log(3),CAT_CLAMP=Math.log(6),WINSOR=2;
var SHARE=.07,EFFORT=5,TBILL=.04,PLAN_PCT=.0002,WEEKS=12;
function isNum(x){return typeof x==="number"&&isFinite(x);}
function r2(x){return Math.round(x*100)/100;}
function r4(x){return Math.round(x*1e4)/1e4;}
function clamp(x,lo,hi){return x<lo?lo:x>hi?hi:x;}
function med(list){if(!list.length)return 0;
var s=list.slice().sort(function(a,b){return a-b;}),m=s.length>>1;
return s.length%2?s[m]:(s[m-1]+s[m])/2;}
function slugHash(s){var h=0;for(var i=0;i<s.length;i++)h+=s.charCodeAt(i);return h;}
function parseDate(s){var m=typeof s==="string"&&/^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
return m?Date.UTC(+m[1],+m[2]-1,+m[3]):null;}
function fmtDate(ms){var d=new Date(ms),p=function(n){return(n<10?"0":"")+n;};
return d.getUTCFullYear()+"-"+p(d.getUTCMonth()+1)+"-"+p(d.getUTCDate());}
function groupInt(n){var s=String(Math.abs(Math.round(n))),o="";
while(s.length>3){o=","+s.slice(-3)+o;s=s.slice(0,-3);}return s+o;}
function fmtMoney(x){var a=Math.abs(x),whole=Math.round(a)===a;
var body=whole?groupInt(a):groupInt(Math.floor(a))+"."+("0"+Math.round((a%1)*100)).slice(-2);
return(x<0?"-$":"$")+body;}
function fmtPct1(x){return x.toFixed(1)+"%";}

/* snapshot */
function normalizeSnapshot(raw){
if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new Error("snapshot is not an object");
if(parseDate(raw.as_of)===null)throw new Error("snapshot as_of missing");
if(typeof raw.source!=="string")throw new Error("snapshot source missing");
if(!isNum(raw.floor_usd)||raw.floor_usd<=0||Math.round(raw.floor_usd)!==raw.floor_usd)
throw new Error("snapshot floor_usd missing");
if(!Array.isArray(raw.protocols))throw new Error("snapshot protocols missing");
if(!Array.isArray(raw.watchlist)||raw.watchlist.some(function(s){return typeof s!=="string";}))
throw new Error("snapshot watchlist missing");
var asOfMs=parseDate(raw.as_of);
var protocols=raw.protocols.map(function(p){
if(!p||typeof p.slug!=="string"||typeof p.name!=="string"||!isNum(p.tvl_usd))
throw new Error("protocol record malformed");
var lm=parseDate(p.listed_at);
return{slug:p.slug,name:p.name,
category:typeof p.category==="string"?p.category:null,
chains:Array.isArray(p.chains)?p.chains.filter(function(c){return typeof c==="string";}):[],
tvl:p.tvl_usd,change7d:isNum(p.change_7d)?p.change_7d:null,
mcap:isNum(p.mcap_usd)?p.mcap_usd:null,
listedAt:typeof p.listed_at==="string"?p.listed_at:null,
geckoId:typeof p.gecko_id==="string"?p.gecko_id:null,
symbol:typeof p.symbol==="string"?p.symbol:null,
ageDays:lm===null?null:Math.max(0,Math.floor((asOfMs-lm)/864e5)),
hash:slugHash(p.slug)};});
return{asOf:raw.as_of,asOfMs:asOfMs,source:raw.source,floorUsd:raw.floor_usd,
protocols:protocols,watchlist:raw.watchlist.slice()};}
function isPreToken(p){return p.mcap===null&&p.geckoId===null&&p.symbol===null;}
function catKey(p){return p.category===null?"Uncategorized":p.category;}
var VERSION_TAIL=/\s[vV]\d+(\.\d+)?$|\s\d+\.\d+$/,WRAPPED=/\b(wrapped|staked|staking)\b/i;
var STAKED_CATS={"Liquid Staking":1,"Liquid Restaking":1,"Restaked BTC":1,
"Canonical Bridge":1,"Bridge":1,"Cross Chain Bridge":1};
var EX_HEADS=["Binance","Coinbase","Bybit","Kraken","Bitget","OKX","Bitfinex","Gemini"];
function asideReason(p){
if(p.category==="CEX")return"exchange";
if(VERSION_TAIL.test(p.name))return"versioned pool";
if(WRAPPED.test(p.name))return"wrapped or staked product";
if(p.category!==null&&STAKED_CATS[p.category])return"staked or bridged product";
for(var i=0;i<EX_HEADS.length;i++)
if(p.name===EX_HEADS[i]||p.name.indexOf(EX_HEADS[i]+" ")===0)return"exchange product";
return null;}

/* pricing: log(cap) on [1, log(TVL), terms] + category factors */
var TERM_DEFS=[
{id:"age",label:"log age in years"},{id:"chains",label:"log chain count"},
{id:"growth",label:"weekly change"},{id:"curvature",label:"size curvature"},
{id:"perchain",label:"log TVL per chain"},{id:"placebo",label:"placebo (slug scramble)"}];
function termValue(id,o,center,medAge){
if(id==="age")return Math.log(1+(o.ageDays===null?medAge:o.ageDays)/365);
if(id==="chains")return Math.log(1+o.chains.length);
if(id==="growth")return clamp((o.change7d===null?0:o.change7d)/100,-1.5,1.5);
if(id==="curvature"){var d=Math.log(o.tvl)-center.meanLogTvl;return d*d/10;}
if(id==="perchain")return Math.log(o.tvl)/Math.max(1,o.chains.length)-center.meanPerChain;
if(id==="placebo")return((o.hash*2654435761)%2000)/1000-1;
return 0;}
function solveLinear(A,b){
var n=b.length,M=A.map(function(row,i){return row.concat([b[i]]);}),col,r,c;
for(col=0;col<n;col++){
var piv=col;
for(r=col+1;r<n;r++)if(Math.abs(M[r][col])>Math.abs(M[piv][col]))piv=r;
if(Math.abs(M[piv][col])<1e-12)return null;
var t=M[col];M[col]=M[piv];M[piv]=t;
for(r=0;r<n;r++){if(r===col)continue;
var f=M[r][col]/M[col][col];
for(c=col;c<=n;c++)M[r][c]-=f*M[col][c];}}
return M.map(function(row,i){return row[n]/row[i];});}
function fitLine(train,termIds,medAge){
var n=train.length,center={
meanLogTvl:train.reduce(function(s,o){return s+Math.log(o.tvl);},0)/n,
meanPerChain:train.reduce(function(s,o){return s+Math.log(o.tvl)/Math.max(1,o.chains.length);},0)/n};
function ols(ids){
var k=2+ids.length,A=[],b=[],i,j;
for(i=0;i<k;i++){A.push(new Array(k).fill(0));b.push(0);}
train.forEach(function(o){
var x=[1,Math.log(o.tvl)],y=Math.log(o.mcap);
ids.forEach(function(id){x.push(termValue(id,o,center,medAge));});
for(i=0;i<k;i++){b[i]+=x[i]*y;for(j=0;j<k;j++)A[i][j]+=x[i]*x[j];}});
return solveLinear(A,b);}
var sol=ols(termIds);
if(sol===null&&termIds.length){sol=ols([]);termIds=[];}
var coefs={};
termIds.forEach(function(id,i){coefs[id]=sol[2+i];});
return{intercept:sol===null?0:sol[0],slope:sol===null?1:sol[1],
coefs:coefs,termIds:termIds.slice(),center:center};}
function baseLog(line,o,medAge){
var sum=0;
line.termIds.forEach(function(id){sum+=line.coefs[id]*termValue(id,o,line.center,medAge);});
var cs=clamp(sum,-TERM_CLAMP,TERM_CLAMP);
return{log:line.intercept+line.slope*Math.log(o.tvl)+cs,termSum:cs};}
/* Category factors: shrunk winsorized residuals, n/(n+prior). */
function fitSpec(train,termIds,prior,medAge,catMode){
var line=fitLine(train,termIds,medAge),byCat={};
train.forEach(function(o){
var res=Math.log(o.mcap)-baseLog(line,o,medAge).log;
(byCat[catKey(o)]=byCat[catKey(o)]||[]).push(res);});
var catFactors={};
if(catMode!=="none")Object.keys(byCat).forEach(function(k){
var rs=byCat[k],m;
if(catMode==="median")m=med(rs);
else m=rs.reduce(function(s,r){return s+clamp(r,-WINSOR,WINSOR);},0)/rs.length;
catFactors[k]={factor:r4(Math.exp(clamp(m*rs.length/(rs.length+prior),-CAT_CLAMP,CAT_CLAMP))),n:rs.length};});
return{line:line,prior:prior,catMode:catMode||"wmean",catFactors:catFactors};}
function priceWithSpec(spec,o,medAge){
var b=baseLog(spec.line,o,medAge),base=Math.exp(b.log);
var cf=spec.catFactors[catKey(o)],catFactor=cf?cf.factor:1;
return{fitted:Math.max(1,Math.round(base*catFactor)),base:base,
sizeMultiple:r4(base/o.tvl),categoryFactor:catFactor,
termAdjustment:r4(Math.exp(b.termSum))};}

/* conformal bands from OOF residuals */
function quantile(sorted,q){
return sorted[Math.min(sorted.length-1,Math.max(0,Math.ceil((sorted.length+1)*q)-1))];}
function conformalBands(train,oof){
var all=train.map(function(o){return oof[o.slug];}).filter(function(x){return x!==undefined;});
var sorted=all.slice().sort(function(a,b){return a-b;});
var g={q10:quantile(sorted,.1),q25:quantile(sorted,.25),q75:quantile(sorted,.75),q90:quantile(sorted,.9)},byCat={};
train.forEach(function(o){
if(oof[o.slug]!==undefined)(byCat[catKey(o)]=byCat[catKey(o)]||[]).push(oof[o.slug]);});
var catOff={};
Object.keys(byCat).forEach(function(k){
var rs=byCat[k].slice().sort(function(a,b){return a-b;}),w=rs.length/(rs.length+20),o={n:rs.length};
["q10","q25","q75","q90"].forEach(function(q){o[q]=w*quantile(rs,+q.slice(1)/100)+(1-w)*g[q];});
catOff[k]=o;});
function honesty(pairs){
var w3=0,i50=0,i80=0,widths=[];
pairs.forEach(function(pr){
var off=catOff[catKey(pr.o)]||g,pred=pr.pred;
if(Math.abs(Math.log(pr.o.mcap/pred))<=Math.log(3))w3++;
if(pr.o.mcap>=pred*Math.exp(off.q25)&&pr.o.mcap<=pred*Math.exp(off.q75))i50++;
var lo=pred*Math.exp(off.q10),hi=pred*Math.exp(off.q90);
if(pr.o.mcap>=lo&&pr.o.mcap<=hi)i80++;
widths.push(hi/Math.max(1,lo));});
var n=pairs.length||1;
return{within3Pct:r2(100*w3/n),in50Pct:r2(100*i50/n),in80Pct:r2(100*i80/n),
coveragePct:r2(100*i80/n),medianWidth:r2(med(widths)),tested:pairs.length};}
var oofPairs=train.filter(function(o){return oof[o.slug]!==undefined;})
.map(function(o){return{o:o,pred:o.mcap*Math.exp(-oof[o.slug])};});
var h=honesty(oofPairs);
return{global:g,byCategory:catOff,honesty:honesty,
coveragePct:h.coveragePct,medianWidth:h.medianWidth,tested:h.tested};}
function bandFor(bands,o,fitted){
var off=bands.byCategory[catKey(o)]||bands.global;
return{low:Math.max(1,Math.round(fitted*Math.exp(off.q10))),high:Math.round(fitted*Math.exp(off.q90)),
q25:Math.max(1,Math.round(fitted*Math.exp(off.q25))),q75:Math.round(fitted*Math.exp(off.q75))};}

/* Token odds: ridge logistic on peer features, deterministic GD. */
var ODDS_FEATURES=[
{id:"age",label:"years listed, ln"},{id:"cat",label:"category token share, shrunk"},
{id:"size",label:"size, ln TVL"},{id:"growth",label:"7-day TVL growth"},
{id:"chains",label:"chain count, ln"},{id:"placebo",label:"control: slug scramble"}];
function oddsContext(protocols,medAge){
var globalRate=protocols.length?protocols.filter(function(p){return!isPreToken(p);}).length/protocols.length:0;
var byCat={},catRate={};
protocols.forEach(function(p){
var c=byCat[catKey(p)]=byCat[catKey(p)]||{n:0,tok:0};
c.n++;if(!isPreToken(p))c.tok++;});
Object.keys(byCat).forEach(function(k){catRate[k]=(byCat[k].tok+20*globalRate)/(byCat[k].n+20);});
return{globalRate:globalRate,catRate:catRate,medianAge:medAge};}
function oddsFeature(id,ctx,o){
var age=o.ageDays===null?ctx.medianAge:o.ageDays;
if(id==="age")return Math.log(1+age/365);
if(id==="cat"){var r=ctx.catRate[catKey(o)];return r===undefined?ctx.globalRate:r;}
if(id==="size")return Math.log(o.tvl/1e8);
if(id==="growth")return clamp((o.change7d===null?0:o.change7d)/100,-1.5,1.5);
if(id==="chains")return Math.log(1+o.chains.length);
return((o.hash*2654435761)%2000)/1000-1;}
function fitOdds(protocols,featureIds,lambda,medAge,iters){
var ctx=oddsContext(protocols,medAge);
if(!featureIds.length)return{ctx:ctx,featureIds:[],intercept:0,weights:[],mu:[],sd:[],base:true};
var X=protocols.map(function(p){return featureIds.map(function(id){return oddsFeature(id,ctx,p);});});
var Y=protocols.map(function(p){return isPreToken(p)?0:1;});
var mu=X[0].map(function(_,j){return X.reduce(function(s,x){return s+x[j];},0)/X.length;});
var sd=mu.map(function(m,j){return Math.sqrt(X.reduce(function(s,x){return s+(x[j]-m)*(x[j]-m);},0)/X.length)||1;});
var gr=clamp(ctx.globalRate,.01,.99),b0=Math.log(gr/(1-gr)),w=featureIds.map(function(){return 0;});
for(var it=0;it<(iters||160);it++){
var gw=featureIds.map(function(){return 0;}),gb=0;
X.forEach(function(x,i){
var z=b0;featureIds.forEach(function(id,j){z+=w[j]*(x[j]-mu[j])/sd[j];});
var e=1/(1+Math.exp(-z))-Y[i];gb+=e;
featureIds.forEach(function(id,j){gw[j]+=e*(x[j]-mu[j])/sd[j];});});
b0-=.5*gb/X.length;
featureIds.forEach(function(id,j){w[j]-=.5*(gw[j]/X.length+lambda*w[j]/X.length);});}
return{ctx:ctx,featureIds:featureIds.slice(),intercept:b0,weights:w,mu:mu,sd:sd,base:false};}
function oddsPredict(fit,o){
if(fit.base)return clamp(fit.ctx.globalRate,.01,.98);
var z=fit.intercept;
fit.featureIds.forEach(function(id,j){z+=fit.weights[j]*(oddsFeature(id,fit.ctx,o)-fit.mu[j])/fit.sd[j];});
return clamp(1/(1+Math.exp(-z)),.01,.98);}

/* Farm: drop = implied × share × deposit/(TVL+deposit); net = drop − fees. */
function gasFor(chain){return GAS[chain]!==undefined?GAS[chain]:.4;}
function farmEconomics(o,fitted,odds,sc){
sc=sc||{};
var planPct=sc.planPct||PLAN_PCT,share=sc.share||SHARE,weeks=sc.weeks||WEEKS;
var chains=o.chains.length?o.chains:["Ethereum"],entryIdx=0,otherGas=null;
chains.forEach(function(c,i){if(gasFor(c)<gasFor(chains[entryIdx]))entryIdx=i;});
chains.forEach(function(c,i){if(i!==entryIdx&&(otherGas===null||gasFor(c)<otherGas))otherGas=gasFor(c);});
var gas=gasFor(chains[entryIdx]);
var deposit=sc.deposit?sc.deposit:clamp(Math.round(o.tvl*planPct/100)*100,5000,50000);
var fees=r2(3*gas+weeks*2*gas+(otherGas===null?0:2.5+otherGas));
var hours=r2(1+weeks*.2);
var implied=fitted*odds,frac=deposit/(o.tvl+deposit);
var dropIf=r2(fitted*share*frac),drop=r2(implied*share*frac);
var tbill=r2(deposit*TBILL*weeks/52),net=r2(drop-fees),nph=r2(net/hours);
var allIn=r2(fees+tbill);
return{capital_usd:deposit,weeks:weeks,entry_chain:chains[entryIdx],total_cost_usd:allIn,
fees_usd:fees,effort_cost_usd:r2(hours*EFFORT),hurdle_usd:tbill,
expected_share_usd:dropIf,expected_value_usd:drop,net_value_usd:net,
ratio:allIn>0?r2(drop/allIn):0,
verdict:net>0&&nph>=25?"strong":net>0?"worthwhile":"thin",
verdict_net:net>tbill&&nph>=25?"strong":net>0?"worthwhile":"thin",
effort_hours:hours,usd_per_hour:nph,net_usd_per_hour:nph,
breakeven_fdv_usd:odds>0&&share>0?Math.round(allIn/(odds*share*frac)):0,
breakeven_share:implied>0?r4(allIn/(implied*frac)):0,
breakeven_share_fees:implied>0?r4(fees/(implied*frac)):0,
breakeven_odds:fitted>0&&share>0?r4(allIn/(fitted*share*frac)):0,
exit_tvl_usd:Math.round(o.tvl*.83),gas:gas,other_gas:otherGas};}
function catKind(category){
var c=(category||"").toLowerCase();
if(/derivative|perp/.test(c))return"derivatives";
if(/cdp|lending/.test(c))return"lending";
if(/dex|amm|liquidity/.test(c))return"dex";
if(/bridge/.test(c))return"bridge";
if(/restaking|staking/.test(c))return"staking";
if(/curator|allocator|yield/.test(c))return"vault";
if(/rwa/.test(c))return"rwa";
if(/prediction/.test(c))return"prediction";
if(/insurance/.test(c))return"insurance";
if(/stable/.test(c))return"stable";
return"general";}
var CORE={
lending:"supply {cap} of USDC on {name}, borrow a quarter back, re-supply it so both sides record",
dex:"provide {cap} to the deepest USDC pool on {name}; keep it open",
derivatives:"open a margin account on {name} with {cap}; place a small hedged pair, no directional risk",
bridge:"bridge {cap} through {name}, then use it in one far-side product so both legs record",
staking:"stake {cap} of the base asset through {name}; hold the receipt",
vault:"deposit {cap} into a {name} vault; hold the shares",
rwa:"mint or buy {cap} of the yield asset on {name}; hold it",
prediction:"take small positions in three liquid {name} markets totalling {cap}, sized so none can hurt",
insurance:"buy {cap} of cover on {name} for a held position",
stable:"mint or buy {cap} of the {name} stablecoin; put it in its earning product",
general:"deposit {cap} of USDC into the main {name} product; hold it"};
var PAIR={
lending:"a small extra supply and borrow",dex:"a small swap and liquidity top-up",
derivatives:"a small hedged trade and margin top-up",bridge:"a small bridge transfer and far-side swap",
staking:"a small extra stake and reward check",vault:"a small extra deposit and rebalance check",
general:"a small deposit and a few-dollar withdrawal"};
function farmSteps(o,farm,fitted,odds,asOfMs){
var kind=catKind(o.category),startMs=asOfMs+2*864e5;
var weekDate=function(k){return fmtDate(startMs+7*(k-1)*864e5);};
var endDate=fmtDate(startMs+(7*farm.weeks-1)*864e5),midWeek=Math.ceil(farm.weeks/2);
var cap=fmtMoney(farm.capital_usd),gas=fmtMoney(farm.gas),twoGas=fmtMoney(r2(2*farm.gas));
var chainNote=o.chains.length>1
?"Route through "+farm.entry_chain+", the cheapest of its "+o.chains.length+" chains at about "+gas+" a transaction."
:"It runs on "+farm.entry_chain+" at about "+gas+" a transaction.";
var trend=o.change7d===null?"TVL trend unrecorded; keep the cadence even"
:o.change7d>=10?"TVL up "+fmtPct1(o.change7d)+" this week; front-load two weeks"
:o.change7d>=0?"TVL up "+fmtPct1(o.change7d)+" this week; keep the cadence even"
:"TVL down "+fmtPct1(Math.abs(o.change7d))+" this week; keep actions small";
var steps=[];
steps.push("Open a fresh wallet; fund it with "+cap+" plus gas, seed phrase offline. "+chainNote+" Cost: about "+twoGas+" of gas. Time: 10 minutes, once.");
steps.push("Day 1 ("+weekDate(1)+"): "+CORE[kind].replace("{cap}",cap).replace("{name}",o.name)+". Cost: "+cap+" capital plus about "+twoGas+" of gas. Time: 20 minutes to set up.");
steps.push(farm.other_gas!==null
?"Week 1 (from "+weekDate(1)+"): open a second position on the next-cheapest chain so the wallet shows on two chains. Cost: about "+fmtMoney(r2(2.5+farm.other_gas))+" bridge and gas. Time: 25 minutes, once."
:"Week 2 (from "+weekDate(2)+"): deepen the position by half the capital so the wallet grows between snapshots. Cost: about "+gas+" of gas. Time: 10 minutes, once.");
steps.push("Weeks 1–2 ("+weekDate(1)+" to "+fmtDate(startMs+13*864e5)+"): two actions a week — "+(PAIR[kind]||PAIR.general)+". "+trend+". Cost: about "+twoGas+" gas/wk. Time: 15 minutes a week.");
steps.push("Week "+midWeek+" (from "+weekDate(midWeek)+"): mid-run check — position healthy, wallet in records, top up gas if thin. Cost: about "+gas+" of gas. Time: 10 minutes, once.");
steps.push("Weeks 3–"+farm.weeks+" (through "+endDate+"): keep the cadence, otherwise leave it, so the wallet is in "+farm.weeks+" weekly snapshots. Cost: about "+twoGas+" of gas a week. Time: 15 minutes a week.");
steps.push("Every week: open the protocol's "+(kind==="lending"?"rewards dashboard":kind==="dex"?"incentives page":kind==="staking"?"rewards page":"points page")+", log the balance; claim only on its site, never from a messaged link. Cost: free. Time: 5 minutes a week.");
steps.push("Hold the position through "+endDate+" (end of week "+farm.weeks+"); do not withdraw early. If "+o.name+" announces an earlier snapshot, farm until it passes. Cost: "+cap+" locked. Time: through week "+farm.weeks+".");
var verdictLine=farm.verdict_net==="strong"?"Verdict: FARM — net beats the T-bill and pays $25/hour."
:farm.verdict_net==="worthwhile"?"Verdict: MARGINAL — pays net of fees, but not both bars."
:"Verdict: SKIP — fees exceed the drop at this size.";
steps.push("The numbers: "+cap+" for "+farm.weeks+" weeks via "+farm.entry_chain+" costs "+fmtMoney(farm.fees_usd)+" of fees, "+farm.effort_hours+" hands-on hours. At a fitted value of "+fmtMoney(fitted)+" and a 7% drop share, the drop is "+fmtMoney(farm.expected_value_usd)+" odds-weighted at "+fmtPct1(odds*100)+" ("+fmtMoney(farm.expected_share_usd)+" if a token launches), net "+fmtMoney(farm.net_value_usd)+" ("+fmtMoney(farm.net_usd_per_hour)+"/hour) against "+fmtMoney(farm.hurdle_usd)+" in a 4% T-bill. "+verdictLine+" Time: "+farm.weeks+" weeks, "+weekDate(1)+" to "+endDate+".");
steps.push("Exit rule, checked weekly: withdraw if TVL prints below "+fmtMoney(farm.exit_tvl_usd)+" (−17%) or "+o.name+" announces a snapshot was taken; fees covered above a "+fmtPct1(farm.breakeven_share*100)+" drop share, "+fmtPct1(farm.breakeven_odds*100)+" odds. Cost: about "+gas+" of gas. Time: 5 minutes a week, 10 to exit.");
return steps;}

/* browser recompute from the published fit */
function recomputeRow(fit,row){
var obs={slug:row.slug,tvl:row.tvl_usd,chains:row.chains,change7d:row.change_7d,
ageDays:row.age_days,category:row.category,hash:slugHash(row.slug)};
var center={meanLogTvl:fit.center.mean_log_tvl,meanPerChain:fit.center.mean_per_chain},sum=0;
fit.coef.forEach(function(c){sum+=c.value*termValue(c.term,obs,center,fit.median_age);});
var base=Math.exp(fit.intercept+fit.slope*Math.log(obs.tvl)+clamp(sum,-TERM_CLAMP,TERM_CLAMP));
var catF=fit.category_factor[catKey(obs)];if(catF===undefined)catF=1;
var fitted=Math.max(1,Math.round(base*catF));
var oi=fit.odds_inputs;
var ctx={globalRate:fit.global_launch_rate,catRate:oi.category_launch_rate,medianAge:oi.median_age};
var ofit={ctx:ctx,featureIds:oi.feature_ids,intercept:oi.intercept,weights:oi.weights,mu:oi.mu,sd:oi.sd,base:!oi.feature_ids.length};
var od=r4(oddsPredict(ofit,obs));
return{fitted:fitted,odds:od,implied:Math.max(1,Math.round(fitted*od))};}
/* FNV-1a row checksum; page and builder agree. */
function boardChecksum(rows){
var h=2166136261;
rows.forEach(function(r){
var s=r.slug+"|"+r.implied_value_usd+"|"+r.model.fitted_fdv_usd+"|"+r.model.launch_odds+";";
for(var i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)>>>0;}});
return("0000000"+h.toString(16)).slice(-8);}

var api={normalizeSnapshot:normalizeSnapshot,recomputeRow:recomputeRow,farmEconomics:farmEconomics,
boardChecksum:boardChecksum,fmtMoney:fmtMoney,fmtPct1:fmtPct1,r2:r2,r4:r4,
core:{isPreToken:isPreToken,catKey:catKey,asideReason:asideReason,med:med,slugHash:slugHash,
r2:r2,r4:r4,clamp:clamp,TERM_DEFS:TERM_DEFS,ODDS_FEATURES:ODDS_FEATURES,fitSpec:fitSpec,
priceWithSpec:priceWithSpec,conformalBands:conformalBands,bandFor:bandFor,oddsContext:oddsContext,
oddsFeature:oddsFeature,fitOdds:fitOdds,oddsPredict:oddsPredict,farmEconomics:farmEconomics,farmSteps:farmSteps}};
if(typeof module!=="undefined"&&module.exports)module.exports=api;
if(typeof globalThis!=="undefined")globalThis.RadarModel=api;
})();
