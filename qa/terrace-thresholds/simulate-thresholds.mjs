// Counts transcribed from the approved legacy material table. Exact mix, not inferred from old hit weights.
const counts=[[1,12,4,0],[2,14,4,1],[3,15,6,1],[4,16,8,1],[5,19,10,2],[6,20,13,3],[7,21,16,4],[8,23,17,6],[9,22,18,9],[10,21,18,11],[11,20,19,14],[12,19,20,17]];
const HP=counts.map(([,s,r,k])=>[...Array(s).fill(120),...Array(r).fill(250),...Array(k).fill(400)]);
function board(h){const c=Math.min(h.length,Math.ceil(Math.sqrt(h.length*3)));return h.map((hp,id)=>({hp,id,row:Math.floor(id/c),col:id%c}));}
function frontier(tiles){const cleared=new Set(tiles.filter(t=>t.hp===0).map(t=>t.row+":"+t.col));return tiles.filter(t=>t.hp>0&&(t.row===0||[[t.row-1,t.col],[t.row+1,t.col],[t.row,t.col-1],[t.row,t.col+1]].some(([r,c])=>cleared.has(r+":"+c))));}
function front(tiles){return frontier(tiles).map(t=>t.id)}
function damage(extra,u){return Math.round(30+extra*(.8+.4*u))}
function score(rem,base,mult){return [Math.min(rem,base*mult),Math.min(rem,base)]}
function rng(seed){let s=seed>>>0;return ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296}}
function shuffled(a,get){const o=[...a];for(let i=o.length-1;i>0;i--){const j=Math.floor(get()*(i+1));[o[i],o[j]]=[o[j],o[i]]}return o}
const groups={mixed:[0,12,31,65,106],mixedDing:[0,12,31,65,106],steadyDing:[38,52,66,80,94],advancedDing:[85,91,96,101,106]};
function run(mode,seed){
 const gen=rng(seed), base=groups[mode], players=base.flatMap(extra=>Array(10).fill(extra));
 const byRole=shuffled(players.map((_,i)=>i),gen), role=Array(50);byRole.forEach((id,slot)=>{role[id]=slot});
 const lanes=HP.map(h=>board(shuffled(h,gen)));
 const personals=Array(50).fill(0);
 let layer=0,team=0,hits=0,personalHits=0,finishDay=null;
 outer: for(let day=1;day<=7;day++){
   for(let round=0;round<6;round++){
     const ids=shuffled(players.map((_,i)=>i).filter(i=>round<3+(role[i]===0?3:role[i]<=2?2:role[i]<=5?1:0)),gen);
     for(const i of ids){
       const cells=lanes[layer], frontierNow=frontier(cells);if(!frontierNow.length)throw Error("invalid disconnected board");
       // Exercise the approved automatic selection; tie rule (lowest slot) belongs to this simulation only.
       const target=frontierNow.reduce((a,t)=>t.hp>a.hp?t:a), base=damage(players[i],gen());
       const ding=gen()<.1;const mult=mode.endsWith("Ding")&&ding?2:1;
       const [effective,personal]=score(target.hp,base,mult);
       target.hp-=effective;team+=effective;hits++;
       if(round<3){personals[i]+=personal;personalHits++;}
       if(cells.every(t=>t.hp===0)&&++layer===lanes.length){finishDay=day;break outer;}
     }
   }
 }
 return {team,complete:finishDay!==null,finishDay,hits,personalHits,best:Math.max(...personals),personals,totalPersonal:personals.reduce((a,b)=>a+b,0),over7k:personals.filter(v=>v>=7000).length};
}
function summarize(mode,n){
 const a=Array.from({length:n},(_,i)=>run(mode,7919*(i+1)+3571));
 const quant=(k,p)=>a.map(x=>x[k]).sort((a,b)=>a-b)[Math.floor((n-1)*p)];
 return {teams:n,complete:a.filter(x=>x.complete).length,finishByDay6:a.filter(x=>x.finishDay!==null&&x.finishDay<=6).length,teamMin:quant("team",0),teamMedian:quant("team",.5),teamP90:quant("team",.9),team90k:a.filter(x=>x.team>=90000).length,team85k:a.filter(x=>x.team>=85000).length,team80k:a.filter(x=>x.team>=80000).length,team70k:a.filter(x=>x.team>=70000).length,bestMedian:quant("best",.5),bestMax:quant("best",1),any7k:a.filter(x=>x.over7k>0).length};
}
function summarizeThree(modes,n){
 const a=Array.from({length:n},(_,i)=>{
   const teamResults=modes.map((mode,j)=>run(mode,7919*(i+1)+3571+j*73856093));
   const scores=teamResults[0].personals.map((_,id)=>teamResults.reduce((s,r)=>s+r.personals[id],0)).sort((x,y)=>y-x);
   return {scores,any7k:scores[0]>=7000};
 });
 const at=(rank,threshold)=>a.filter(x=>x.scores[rank-1]>=threshold).length;
 const tops=a.map(x=>x.scores[0]).sort((x,y)=>x-y);
 return {cohorts:n,bestMedian:tops[Math.floor((n-1)*.5)],bestMax:tops.at(-1),rank1At7k:at(1,7000),rank2At6500:at(2,6500),rank5At6k:at(5,6000),rank10At5k:at(10,5000),rank20At4k:at(20,4000),rank50At3k:at(50,3000)};
}
if (process.argv.includes("--test")) {
(function test(){
const assert=(x,m)=>{if(!x)throw Error(m)}; 
assert(HP.length===12 && HP.flat().length===444 && HP.flat().reduce((a,b)=>a+b,0)===92490,"approved obstacle total");
assert(damage(106,0)===115 && damage(106,1)===157 && damage(0,.42)===30,"power bounds");
const b=board(Array(8).fill(120));assert(front(b).join()==="0,1,2,3,4","first water edge");b[0].hp=0;assert(front(b).includes(5)&&!front(b).includes(6),"four-way, not diagonal");
assert(score(8,120,2).join()==="8,8"&&score(200,120,2).join()==="200,120","damage clamping and no boost to personal");
for(const g of ["mixed","mixedDing","advancedDing","steadyDing"]){const a=run(g,127),b=run(g,127);assert(JSON.stringify(a)===JSON.stringify(b),"seed reproducibility");assert(a.team<=92490&&a.best<=63*157&&a.personalHits<=3150&&a.hits<=1120&&a.team>=a.best&&a.totalPersonal<=a.team,"weekly limits");if(a.complete)assert(a.team===92490&&a.finishDay<=7,"early finish no score past terraces")}
assert(run("advancedDing",127).complete,"early finish scenario");
assert(run("mixed",127).team<92490,"mixed unfinished scenario");
for(const mode of Object.keys(groups)){const r=[0,1,2].map(j=>run(mode,127+j*73856093));assert(r[0].personals.every((_,id)=>r.reduce((s,x)=>s+x.personals[id],0)<=63*157),"3-team weekly cap stays by player");assert(r.every(x=>x.personals.every(h=>h<=21*157)),"max 21 ordinary hits per team per week");}
console.log("Terrace threshold checks: PASS");
})();
} else {
 const names = Object.keys(groups);
 console.log(JSON.stringify({single:names.map(g=>[g,summarize(g,120)]),three:names.map(g=>[g,summarizeThree([g,g,g],120)])},null,2));
}
