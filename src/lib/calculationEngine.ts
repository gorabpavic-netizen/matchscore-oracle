/** Client-only statistical model. No prediction service or historical training data. */
export type Odds = { home: number; draw: number; away: number; bttsYes: number; bttsNo: number; over25: number; under25: number; over15?: number; under15?: number; over35?: number; under35?: number; homeScores?: number; awayScores?: number };
export type AdvancedStats = { homeXg?: number; awayXg?: number; homeXga?: number; awayXga?: number; homeShots?: number; awayShots?: number; h2h?: string };
export type MatchContext = { homeMissing?: boolean; awayMissing?: boolean; derby?: boolean; final?: boolean; homeManager?: boolean; awayManager?: boolean; homeFatigue?: boolean; awayFatigue?: boolean; weather?: boolean };
export type ModelOptions = { stats?: AdvancedStats; context?: MatchContext };
export function parseH2H(text: string): { home: number; away: number; count: number } | null {
  if(!text.trim()) return null;
  const tokens=text.split(',');
  if(tokens.length>5) throw new Error('Enter at most 5 H2H results, home-first, separated by commas.');
  const scores=tokens.map(token=>{
    const match=/^\s*(\d{1,2})\s*[-–:]\s*(\d{1,2})\s*$/.exec(token);
    if(!match||Number(match[1])>20||Number(match[2])>20) throw new Error('H2H format: 2-1, 1-1, 3-0. Use the current home team first in every result.');
    return [Number(match[1]),Number(match[2])];
  });
  return {home:scores.reduce((s,c)=>s+(c[0]??0),0)/scores.length,away:scores.reduce((s,c)=>s+(c[1]??0),0)/scores.length,count:scores.length};
}
export function adjustedLambdas(home:number,away:number,options:ModelOptions={}): {home:number;away:number} {
  const stats=options.stats??{}, context=options.context??{};
  for(const [key,value] of Object.entries(stats)) if(key!=='h2h'&&value!==undefined && (typeof value!=='number'||!Number.isFinite(value)||value<0||value>(key.includes('Shots')?40:10))) throw new Error('Advanced stats must be 0–10 goals or 0–40 shots on target.');
  if(stats.homeXg!==undefined) home=.6*stats.homeXg+.4*home;
  if(stats.awayXg!==undefined) away=.6*stats.awayXg+.4*away;
  const h2h=parseH2H(stats.h2h??'');
  if(h2h){home=.8*home+.2*h2h.home;away=.8*away+.2*h2h.away;}
  if(context.homeMissing)home*=.85;
  if(context.awayMissing)away*=.85;
  if(context.homeManager)home*=1.12;
  if(context.awayManager)away*=1.12;
  if(context.homeFatigue)home*=.9;
  if(context.awayFatigue)away*=.9;
  const common=(context.derby?1.2:1)*(context.final?.9:1)*(context.weather?.92:1);
  return {home:Math.max(.01,Math.min(10,home*common)),away:Math.max(.01,Math.min(10,away*common))};
}
export function confidenceMetrics(odds:Odds, fitError:number, stats:AdvancedStats={}): { overround:number; consistency:number; completeness:number; score:number } {
  const overround=1/odds.home+1/odds.draw+1/odds.away;
  const reliability=Math.max(0,1-Math.abs(overround-1.05)/.25);
  const consistency=Math.max(0,1-fitError/.2);
  const count=Object.values(odds).filter(v=>v!==undefined).length+Object.entries(stats).filter(([k,v])=>v!==undefined&&(k!=='h2h'||parseH2H(String(v))!==null)).length;
  const completeness=Math.min(1,count/20);
  return {overround,consistency,completeness,score:Math.round(100*(.25*reliability+.45*consistency+.3*completeness))};
}

export type Score = { home: number; away: number; probability: number };
export type Prediction = { matrix: Score[]; predictedScore: Score; lambdaHome: number; lambdaAway: number; homeWin: number; draw: number; awayWin: number; btts: number; over25: number; over15: number; over35: number; homeCleanSheet: number; awayCleanSheet: number; confidence: number; confidenceDetails: ReturnType<typeof confidenceMetrics>; marketLambdaHome: number; marketLambdaAway: number; h2h: ReturnType<typeof parseH2H>; fitError: number; tailMass: number; warnings: string[] };
export const ENSEMBLE_WEIGHTS = [0.35, 0.30, 0.25, 0.10] as const;
const EPS = 1e-12;
export function removeMargin(odds: number[]): number[] {
  if (!odds.length || odds.some(x => !Number.isFinite(x) || x < 1.01 || x > 100)) throw new Error('Odds must be between 1.01 and 100.');
  const raw = odds.map(x => 1 / x); const total = raw.reduce((a,b) => a+b,0); return raw.map(x => x / total);
}
export function poisson(k: number, lambda: number): number { let p = Math.exp(-lambda); for (let i=1;i<=k;i++) p *= lambda/i; return p; }
/** Canonical DC signs preserve mass and marginals (unlike the two minus signs in the brief). */
export function dixonColesFactor(h: number, a: number, lh: number, la: number, rho = -0.13): number {
  if(h===0 && a===0) return 1-lh*la*rho;
  if(h===1 && a===0) return 1+la*rho;
  if(h===0 && a===1) return 1+lh*rho;
  if(h===1 && a===1) return 1-rho;
  return 1;
}
function normalize(xs: number[]): number[] { const s=xs.reduce((a,b)=>a+b,0); return xs.map(x=>x/Math.max(s,EPS)); }
const cells = Array.from({length:225},(_,i)=>({home:Math.floor(i/15),away:i%15}));
function distribution(lh: number, la: number, dc=false): number[] {
  // Bound negative rho so all low-score correction factors remain nonnegative.
  const rho=Math.max(-0.13,-0.99/Math.max(lh,la));
  return normalize(cells.map(c=>poisson(c.home,lh)*poisson(c.away,la)*(dc?dixonColesFactor(c.home,c.away,lh,la,rho):1)));
}
type Constraint = { test: (h:number,a:number)=>boolean; target:number; weight:number };
function total(ps:number[], test:Constraint['test']):number { return cells.reduce((s,c,i)=>s+(test(c.home,c.away)?ps[i]??0:0),0); }
export function bayesianFusion(models: number[][], weights: readonly number[] = ENSEMBLE_WEIGHTS): number[] {
  if (models.length !== weights.length || !models.length || models.some(m=>m.length !== models[0]?.length)) throw new Error('Ensemble dimensions do not match.');
  const normalized = models.map(normalize);
  const w=normalize([...weights]);
  return normalize((normalized[0]??[]).map((_,i)=>{
    const arithmetic=normalized.reduce((s,m,j)=>s+(w[j]??0)*(m[i]??0),0);
    const geometric=Math.exp(normalized.reduce((s,m,j)=>s+(w[j]??0)*Math.log(Math.max(m[i]??0,EPS)),0));
    // Bayesian agreement likelihood: consensus is retained, model-specific outliers dampened.
    return arithmetic*Math.pow(geometric/Math.max(arithmetic,EPS),0.25);
  }));
}
export function calculatePrediction(odds: Odds, options: ModelOptions = {}): Prediction {
  Object.values(odds).forEach(v=>{if(!Number.isFinite(v)||v<1.01||v>100) throw new Error('Odds must be between 1.01 and 100.');});
  const [home=0,draw=0,away=0]=removeMargin([odds.home,odds.draw,odds.away]);
  const [btts=0]=removeMargin([odds.bttsYes,odds.bttsNo]);
  const [over=0]=removeMargin([odds.over25,odds.under25]);
  const cs:Constraint[]=[{test:(h,a)=>h>a,target:home,weight:1.4},{test:(h,a)=>h===a,target:draw,weight:1.4},{test:(h,a)=>h<a,target:away,weight:1.4},{test:(h,a)=>h>0&&a>0,target:btts,weight:1},{test:(h,a)=>h+a>2,target:over,weight:1.3}];
  for(const [o,u,t] of [[odds.over15,odds.under15,1],[odds.over35,odds.under35,3]] as const) {
    if(o!==undefined||u!==undefined){const target=o!==undefined&&u!==undefined?removeMargin([o,u])[0]??0:o!==undefined?1/o:1-1/(u??2);cs.push({test:(h,a)=>h+a>t,target,weight:0.6});}
  }
  if(odds.homeScores) cs.push({test:h=>h>0,target:1/odds.homeScores,weight:0.5});
  if(odds.awayScores) cs.push({test:(_,a)=>a>0,target:1/odds.awayScores,weight:0.5});
  const loss=(lh:number,la:number)=>{const ps=distribution(lh,la);return cs.reduce((s,c)=>s+c.weight*(total(ps,c.test)-c.target)**2,0);};
  let lh=1.5,la=1.2,best=Infinity;
  for(let h=0.15;h<=5.6;h+=0.2) for(let a=0.15;a<=5.6;a+=0.2){const l=loss(h,a);if(l<best){best=l;lh=h;la=a;}}
  for(let step=0.1;step>=0.001;step/=2){let improved=true;let rounds=0;while(improved&&rounds++<80){improved=false;for(const [dh,da] of [[step,0],[-step,0],[0,step],[0,-step]]){const h=Math.max(0.05,Math.min(7,lh+(dh??0))),a=Math.max(0.05,Math.min(7,la+(da??0)));const l=loss(h,a);if(l<best){best=l;lh=h;la=a;improved=true;}}}}
  const marketLambdaHome=lh,marketLambdaAway=la;
  const adjusted=adjustedLambdas(lh,la,options);lh=adjusted.home;la=adjusted.away;
  const plain=distribution(lh,la),dc=distribution(lh,la,true);
  // Iterative proportional fitting against all provided, possibly incompatible, market constraints.
  let calibrated=[...dc];
  for(let iter=0;iter<100;iter++) for(const c of cs){const p=total(calibrated,c.test);calibrated=normalize(calibrated.map((v,i)=>{const cell=cells[i]!;const ratio=c.test(cell.home,cell.away)?c.target/Math.max(p,EPS):(1-c.target)/Math.max(1-p,EPS);return v*Math.pow(ratio,0.35);}));}
  // Maximum-entropy sanity matrix from raw normalized 1X2, BTTS and total market categories.
  const raw=normalize(cells.map(c=>(c.home>c.away?home:c.home===c.away?draw:away)*(c.home>0&&c.away>0?btts:1-btts)*(c.home+c.away>2?over:1-over)*Math.exp(-0.8*(c.home+c.away))));
  const fused=bayesianFusion([plain,dc,calibrated,raw]);
  const frequencies:Record<string,number>={'1-0':.09,'1-1':.09,'2-1':.08,'0-0':.07,'2-0':.07,'0-1':.06,'3-1':.05,'1-2':.05,'3-0':.04,'2-2':.04};
  // Allocate the remaining 36% to all other scores, rather than treating listed priors as exhaustive.
  const rest=normalize(cells.map((c,i)=>frequencies[`${c.home}-${c.away}`]?0:plain[i]??0));
  const final=normalize(fused.map((p,i)=>{const c=cells[i]!;return .85*p+.15*(frequencies[`${c.home}-${c.away}`]??.36*(rest[i]??0));}));
  const fitError=Math.sqrt(loss(lh,la)/cs.reduce((s,c)=>s+c.weight,0));
  const matrix=cells.filter(c=>c.home<=6&&c.away<=6).map(c=>({...c,probability:final[c.home*15+c.away]??0}));
  const predictedScore=cells.map((c,i)=>({...c,probability:final[i]??0})).sort((a,b)=>b.probability-a.probability)[0]!;
  const confidenceDetails=confidenceMetrics(odds,fitError,options.stats);
  const warnings=fitError>.07?["These markets disagree. Treat the prediction with extra caution."]:[];
  if(options.stats?.homeXga!==undefined||options.stats?.awayXga!==undefined||options.stats?.homeShots!==undefined||options.stats?.awayShots!==undefined) warnings.push("xGA and shots are supporting data-quality inputs, not lambda multipliers: no calibrated coefficients were supplied.");
  return {matrix,predictedScore,confidenceDetails,marketLambdaHome,marketLambdaAway,h2h:parseH2H(options.stats?.h2h??''),lambdaHome:lh,lambdaAway:la,homeWin:total(final,(h,a)=>h>a),draw:total(final,(h,a)=>h===a),awayWin:total(final,(h,a)=>h<a),btts:total(final,(h,a)=>h>0&&a>0),over25:total(final,(h,a)=>h+a>2),over15:total(final,(h,a)=>h+a>1),over35:total(final,(h,a)=>h+a>3),homeCleanSheet:total(final,(_,a)=>a===0),awayCleanSheet:total(final,h=>h===0),confidence:confidenceDetails.score,fitError,tailMass:1-matrix.reduce((s,c)=>s+c.probability,0),warnings};
}
export function valueBet(probability:number,odds:number):number { return probability*odds-1; }
