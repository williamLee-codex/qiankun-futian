import { pathToFileURL } from "node:url";
export const MIX=[[1,12,4,0,0,0,0,2440],[2,14,4,1,0,0,0,3080],[3,15,6,1,0,0,0,3700],[4,16,8,1,0,0,0,4320],[5,22,12,2,3,2,0,6440],[6,24,16,4,4,3,1,8480],[7,28,21,5,7,5,1,10610],[8,32,24,8,9,7,2,13040],[9,34,28,14,12,10,5,16680],[10,37,32,19,16,14,8,20040],[11,38,36,26,18,17,12,23960],[12,41,43,36,22,23,19,30070]];
export const slots=MIX.map(x=>x[1]+x[2]+x[3]);
export const FRUIT=[[6,0,0],[8,0,0],[10,2,0],[12,3,0],[0,4,0],[0,5,0],[0,5,1],[0,5,1],[0,0,2],[0,0,2],[10,4,2],[14,2,2]];
const HP=MIX.map(([,s,r,k])=>[...Array(s).fill(120),...Array(r).fill(250),...Array(k).fill(400)]);
const ROUND=Array.from({length:50},(_,i)=>i);
const BANDS=[[1,1],[2,2],[3,5],[6,10],[11,20],[21,50],[51,100]];
const G={regular:{power:[8,18,28,38,48],ding:0,wheel:.20},mixed:{power:[8,32,56,80,106],ding:.35,wheel:.40},high:{power:[78,88,96,102,106],ding:1,wheel:1}};
const ACT=[[.48,.57,.18],[.75,.80,.48],[1,1,1]]; // daily, action completion, natural interaction
function rng(seed){let s=seed>>>0;return ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296}}
function mix(a,r){const o=[...a];for(let i=o.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[o[i],o[j]]=[o[j],o[i]]}return o}
function ri(r,n){return Math.floor(r()*n)}
function ar(){return [0,0,0]}
function add(a,b,k=1){for(let i=0;i<3;i++)a[i]+=b[i]*k;}
function total(a){return a.reduce((s,x)=>s+x,0)}
function min(a,b){return Math.min(a,b)}
export function board(l,r){
 const hp=mix(HP[l],r), cols=Math.min(hp.length,Math.ceil(Math.sqrt(3*hp.length))), neigh=hp.map((_,i)=>[i-cols,i%cols?i-1:-1,i%cols<cols-1?i+1:-1,i+cols].filter(j=>j>=0&&j<hp.length));
 return {hp,cols,neigh,legal:hp.map((_,i)=>i<cols),left:hp.length};
}
function apply(g,i,d){
 const actual=min(g.hp[i],d);g.hp[i]-=actual;
 if(g.hp[i]===0&&actual){g.left--;for(const j of g.neigh[i])g.legal[j]=true;}
 return actual;
}
function choose(g,mode,r){
 let best=-1, items=[];
 for(let i=0;i<g.hp.length;i++)if(g.hp[i]&&g.legal[i]){
  if(mode==="auto"){if(best<0||g.hp[i]>g.hp[best])best=i;}
  else items.push(i);
 }
 return mode==="auto"?best:items[ri(r,items.length)]??-1;
}
export function tapDamage(hp,base,multi,isStone){
 return isStone?[0,base]:[min(hp,base*multi),min(hp,base)];
}
export function sharedMarkCredit(lastDay,thisDay){return lastDay===thisDay?0:1;}
export function tierFor(u,w){const n=Math.floor(u*100+1e-8);return n<(w?65:70)?0:n<(w?83:86)?1:n<(w?92:94)?2:n<(w?97:98)?3:4;}
// Approved event keys by tier and slot 01..06. Shared marks capped at 1 per seat/day by later rule. 4-06 identity unresolved.
const E=[
 [],
 [["m",1],["m",2],["f",0,1],["chip",1],["M",1],["m",3]],
 [["chip",2],["f",0,3],["M",2],["f",1,1],["F",0,1],["m",3]],
 [["clear",1],["M",2],["f",1,3],["F",1,1],["f",2,1],["m",4]],
 [["clear",3],["M",3],["f",2,3],["A"],["m",5],["hold"]],
];
function play(roster,seed,scenario,withEvents=true,boosters=false){
 const rg=rng(seed), rp=rng(seed^0xe131ee6b), re=rng(seed^0xc01d923b);
 const gs=G[scenario], ding=boosters||rp()<gs.ding,wheel=boosters||rp()<gs.wheel;
 const geom=HP.map((_,l)=>board(l,rg)), finished=Array(12).fill(null), baseFruit=ar(), eventFruit=ar();
 const marks=Array(50).fill(0), breaks=Array(50).fill(0), hitAt=Array(50).fill(0), markAt=Array(50).fill(0);
 const hit=Array(50).fill(0), bhit=Array(50).fill(0), matches=Array(5).fill(0);
 let l=0,teamScore=0,assist=0,withStone=0,stoneDamage=0,stoneMarks=0,skips=0,t=0,eventDamage=0,eventMarks=0;
 function transition(day,round){
   if(l<12&&geom[l].left===0){
     finished[l]=day+(round+1)/7;
     add(baseFruit,FRUIT[l],50);l++;
   }
 }
 let lastSharedDay=-1;
 function mark(i,a){marks[i]+=a;markAt[i]=t;}
 function cross(kind,count,day,round){
   if(l===12)return;
   const g=geom[l],targets=mix(g.hp.map((hp,j)=>hp?j:-1).filter(j=>j>=0),re).slice(0,kind==="chip"?1:count);
   for(const j of targets){const a=apply(g,j,kind==="chip"?(count===1?80+ri(re,41):160+ri(re,81)):g.hp[j]);eventDamage+=a;teamScore+=a;}
   transition(day,round);
 }
 function natural(i,day,round){
   const tier=tierFor(re(),wheel), k=ri(re,6);matches[tier]++;
   if(!tier)return;
   const [kind,n,v]=E[tier][k];
   if(kind==="m"){mark(i,n);eventMarks+=n;}
   if(kind==="M"&&sharedMarkCredit(lastSharedDay,day)){for(const j of ROUND)mark(j,1);eventMarks+=50;lastSharedDay=day;}
   if(kind==="hold")skips++;
   if(l===12)return;
   if(kind==="f")eventFruit[n]+=v;
   if(kind==="F")eventFruit[n]+=v*50;
   if(kind==="A")add(eventFruit,[1,1,1],50);
   if(kind==="chip"||kind==="clear")cross(kind,n,day,round);
 }
 for(let day=0;day<7;day++){
   const order=Array.from({length:6},()=>mix(ROUND,rp));
   const attend=roster.map(p=>rp()<ACT[p.act][0]), count=roster.map((p,i)=>attend[i]?1+(rp()<ACT[p.act][1]?1:0)+(rp()<ACT[p.act][1]?1:0):0);
   for(let round=0;round<6;round++){
    for(const i of order[round]){
     t++;const p=roster[i];
     // Fixed roster: six officer slots; ordinary attempts consumed before assistance.
     const normal=round<3&&round<count[i];
     const extra=round>=3&&count[i]===3&&round<3+(i===0?3:i<=2?2:i<=5?1:0);
     const base=Math.round(30+p.power*(.8+.4*rp())), twice=rp()<.1&&ding, wantEvent=re()<ACT[p.act][2];
     // Stress fixture only: 50 prepared users each spend one T06 in this single team.
     // Three existing obstacles each take an independent approved 80–120 draw.
     if(boosters&&p.useT06!==false&&day===1&&round===0&&l<12){
      const g=geom[l], ids=mix(g.hp.map((hp,j)=>hp?j:-1).filter(j=>j>=0),re).slice(0,3);
      for(const j of ids){const a=apply(g,j,80+ri(re,41));teamScore+=a;}
      transition(day,round);
     }
     if(normal||(extra&&l<12)){
      if(l===12){
       // Non-depleting terminal target, like the existing native stone record; no finite HP guessed.
       const [,s]=tapDamage(0,base,1,true), m=1+ri(rp,5);
       hit[i]++;bhit[i]++;withStone++;breaks[i]+=s;hitAt[i]=t;
       mark(i,m);stoneDamage+=s;stoneMarks+=m;
      }else{
       const g=geom[l],mode=boosters||p.act===2||p.auto?"auto":"manual",j=choose(g,mode,rp);
       if(j<0)throw Error("Unreachable board frontier");
       const [damage,score]=tapDamage(g.hp[j],base,twice?2:1,false);
       teamScore+=apply(g,j,damage);
       if(normal){hit[i]++;breaks[i]+=score;hitAt[i]=t;mark(i,1+ri(rp,5));}else assist++;
       transition(day,round);
      }
     }
     if(round<3&&attend[i]&&withEvents&&wantEvent)natural(i,day,round);
    }
   }
 }
 if(teamScore!==geom.reduce((s,g,j)=>s+MIX[j][7]-total(g.hp),0))throw Error("Team HP invariant");
 return {scenario,teamScore,finished,done:l===12,depth:l,baseFruit,eventFruit, eventDamage,eventMarks,matches,skips,totalMarks:total(marks),normalHits:total(hit)-withStone,assists:assist,buzhouHits:withStone,buzhouBreaks:stoneDamage,buzhouMarks:stoneMarks,records:roster.map((p,i)=>({id:p.id,club:p.club,act:p.act,marks:marks[i],breaks:breaks[i],hitAt:hitAt[i],markAt:markAt[i],hits:hit[i],buzhouHits:bhit[i]}))};
}
export function bestBoards(rows){
 const make=(score,at)=>{
  const by=new Map();
  for(const row of rows){
   if(row[score]<=0)continue;
   const old=by.get(row.id);
   if(!old||row[score]>old[score]||row[score]===old[score]&&((row[at]??0)<(old[at]??0)||(row[at]??0)===(old[at]??0)&&row.team<old.team))by.set(row.id,row);
  }
  return [...by.values()].sort((a,b)=>b[score]-a[score]||a[at]-b[at]||a.id-b.id);
 };
 return {marks:make("marks","markAt"),breaks:make("breaks","hitAt")};
}
export function sample(seed,blocks=27,events=true,organize=false){
 const raw=[],teamRows=[];let id=0,team=0;
 for(const group of Object.keys(G))for(let b=0;b<blocks;b++){
   const x=rng(seed^Math.imul(id+7919,2654435761)), cfg=G[group];
   const players=Array.from({length:150},(_,i)=>({id:id++,power:cfg.power[i%5],club:Math.floor(i/50)+1,act:((u)=>u<.10?0:u<.40?1:2)(x()),auto:x()<.62}));
   const organized=organize&&group==="high"&&b%6===0;
   if(organized)for(const p of players){p.power=106;p.act=2;p.auto=true;}
   const spent=new Map();
   const a=mix(players.slice(0,50),x),two=mix(players.slice(50,100),x),three=mix(players.slice(100),x), b0=two.slice(0,25),b1=two.slice(25),c0=three.slice(0,25),c1=three.slice(25);
   for(const ids of [a,[...b0,...c0],[...b0,...c1],[...b1,...c0],[...b1,...c1],three]){
     team++;
     const assigned=organized?ids.map(p=>{const n=spent.get(p.id)??0;spent.set(p.id,n+1);return {...p,useT06:n<2};}):ids;
     const t=play(mix(assigned,x),seed^Math.imul(team,196613),group,events,organized);
     const {records,...rest}=t;teamRows.push({...rest,team});raw.push(...records.map(row=>({...row,team})));
   }
 }
 return {population:id,teamRows,raw,boards:bestBoards(raw)};
}
export function stress(seed){
 const all=Array.from({length:40},(_,a)=>{
  const t=play(ROUND.map(id=>({id,club:1,act:2,power:106,auto:true})),seed+a*7919,"high",true,true);
  const {records,...r}=t;return r;
 });
 return {all,completed:all.filter(x=>x.done).length,buzhouHits:total(all.map(x=>x.buzhouHits)),buzhouBreaks:total(all.map(x=>x.buzhouBreaks)),buzhouMarks:total(all.map(x=>x.buzhouMarks))};
}
function mean(a){return a.length?total(a)/a.length:null}
function q(a,p){return a.length?a.slice().sort((x,y)=>x-y)[Math.floor((a.length-1)*p)]:null}
function distribution(a){return {n:a.length,min:q(a,0),p10:q(a,.1),p50:q(a,.5),p90:q(a,.9),max:q(a,1)}}
function economy(arr){let z=ar(),e=ar();for(const t of arr){add(z,t.baseFruit);add(e,t.eventFruit);}return {base:z,events:e,marks:total(arr.map(t=>t.totalMarks))}}
function summariseTeams(arr){
 const finish=arr.filter(x=>x.done),buzhou=arr.filter(x=>x.buzhouHits>0);
 const totalNormal=total(arr.map(x=>x.normalHits)),totalAssist=total(arr.map(x=>x.assists)),totalBuzhou=total(arr.map(x=>x.buzhouHits));
 return {teams:arr.length,completed:finish.length,completionRate:finish.length/arr.length,enteredBuzhou:finish.length,hitBuzhou:buzhou.length,stoneShare:totalBuzhou/(totalNormal+totalAssist+totalBuzhou),stoneShareOfMarkHits:totalBuzhou/(totalNormal+totalBuzhou),totalNormal,totalAssist,totalBuzhou,stoneDamage:total(arr.map(t=>t.buzhouBreaks)),stoneMarks:total(arr.map(t=>t.buzhouMarks)),eventDamage:total(arr.map(t=>t.eventDamage)),eventMarks:total(arr.map(t=>t.eventMarks)),unconfirmedEvent:total(arr.map(t=>t.skips)),depth:distribution(arr.map(t=>t.depth)),layers:FRUIT.map((_,i)=>{
   const days=arr.map(t=>t.finished[i]).filter(d=>d!==null);
   return {layer:i+1,completed:days.length,meanElapsedDays:mean(days)};
 })};
}
function compact(w){
 const teamwork=w.teamRows.map(v=>v.teamScore).sort((a,b)=>b-a);
 const marks=w.boards.marks.map(v=>v.marks), breaks=w.boards.breaks.map(v=>v.breaks);
 const {marks:bestMarks,breaks:bestBreaks}=w.boards;
 const mTeam=new Map(bestMarks.map(r=>[r.id,r.team]));
 return {teamwork,marks,breaks,counts:{unique:w.population,teams:w.teamRows.length,rawRows:w.raw.length,marksRanked:marks.length,breaksRanked:breaks.length,boardDifferentTeam:bestBreaks.filter(r=>mTeam.has(r.id)&&mTeam.get(r.id)!==r.team).length},
 group:Object.fromEntries(Object.keys(G).map(k=>[k,summariseTeams(w.teamRows.filter(t=>t.scenario===k))])),
 overall:summariseTeams(w.teamRows),
 memberships:[1,2,3].map(k=>({teams:k,
   marks:distribution(bestMarks.filter(r=>r.club===k).map(r=>r.marks)),
   breaks:distribution(bestBreaks.filter(r=>r.club===k).map(r=>r.breaks))})),
 activity:[0,1,2].map(k=>({level:k,
   marks:distribution(bestMarks.filter(r=>r.act===k).map(r=>r.marks)),
   breaks:distribution(bestBreaks.filter(r=>r.act===k).map(r=>r.breaks))})),
 production:{...economy(w.teamRows),marks:total(w.raw.map(r=>r.marks))}};
}
function rankBands(training,holdout,board,external){
 const step={teamwork:1000,marks:5,breaks:50}[board], n=board==="teamwork"?4:7;
 // Use both per-slot qualification and monotone ranks; never shift rewards to positions below the original bands.
 return BANDS.slice(0,n).map(([a,b])=>{
   const get=w=>w.flatMap(s=>s[board].slice(a-1,b)), fit=get(training), validation=get(holdout);
   const guide=Math.floor(q(fit,.20)/step)*step;
   const ext=external[board].slice(a-1,b);
   return {rank:[a,b],suggested:guide,...distribution(validation),qualified:validation.filter(x=>x>=guide).length,qualificationRate:validation.filter(x=>x>=guide).length/validation.length,organized:distribution(ext),organizedQualificationRate:ext.filter(x=>x>=guide).length/ext.length};
 });
}
function slim(o){const {teamwork,marks,breaks,...result}=o;return result;}
export function report(){
 const all=Array.from({length:12},(_,i)=>compact(sample(4201+i*7877)));
 const train=all.slice(0,6), holdout=all.slice(6);
 const base=all[0], quiet=compact(sample(4201,27,false)), organized=compact(sample(4201,27,true,true)), s=stress(9127);
 return {layout:MIX,base:slim(base),withoutEvents:slim(quiet),organized:slim(organized),earlyClear:{...summariseTeams(s.all),production:economy(s.all),eventPlusStoneMarks:total(s.all.map(t=>t.eventMarks+t.buzhouMarks))}, worlds:{training:6,holdout:6,sameSyntheticIDsReused:true}, thresholds:Object.fromEntries(["teamwork","marks","breaks"].map(k=>[k,rankBands(train,holdout,k,organized)]))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(report(),null,2));

