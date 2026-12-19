
"use strict";
// Server-side reference; all ownership, receipts, coordinates and rolls must come
// from trusted state. This module must not be used as a browser authorization gate.
const fail=(s)=>{throw Error(s)};
const dayMs=86400000;
const capacity=Object.freeze({soil:120,root:250,rock:400});
const fields=Object.freeze([1,2,3,5,8,12]);
const pets=Object.freeze({"凡":1,"靈":3,"仙":6,"神":10});
const threshold=(kind, rank)=>{
  if (!Number.isInteger(rank)||rank<1) return null;
  const t=kind==="personal"?[[1,7000],[2,6500],[5,6000],[10,5000],[20,4000],[50,3000],[100,2000]]:
    kind==="team"?[[1,90000],[2,85000],[5,80000],[10,70000]]:[];
  return t.find(([n])=>rank<=n)?.[1]??null;
};
function roll01(x){if(!Number.isFinite(x)||x<0||x>1)fail("invalid_roll");return x}
function power(p,roll){
  if(!p||!Array.isArray(p.fields)||!Array.isArray(p.pets)||!p.fields.every(x=>Number.isInteger(x)&&x>=1&&x<=6)||
   !p.pets.every(x=>typeof x==="string"&&Object.hasOwn(pets,x))||!Number.isSafeInteger(p.friends)||p.friends<0||typeof p.farmer!=="boolean")fail("invalid_power_input");
  const bonus=[...new Set(p.fields)].reduce((sum,i)=>sum+fields[i-1],0)
   + [...new Set(p.pets)].reduce((sum,i)=>sum+pets[i],0)+Math.min(p.friends,80)/2+(p.farmer?15:0);
  return {bonus,reference:30+bonus,damage:Math.round(30+bonus*(0.8+0.4*roll01(roll)))};
}
const key=(r,c)=>JSON.stringify([r,c]);
function board(rows,waterEdges){
  if(!Array.isArray(rows)||!Array.isArray(waterEdges)||!rows.length||!waterEdges.length||
    !rows.every(x=>x&&Number.isSafeInteger(x.id)&&x.id>=1&&Number.isSafeInteger(x.row)&&x.row>=0&&Number.isSafeInteger(x.col)&&x.col>=0&&
      Object.hasOwn(capacity,x.material)&&Number.isSafeInteger(x.hp)&&x.hp>=0&&x.hp<=capacity[x.material]))fail("invalid_layout");
  const b=new Map(rows.map(x=>[x.id,{...x}]));
  const index=new Map(rows.map(x=>[key(x.row,x.col),x.id]));
  if(b.size!==rows.length||index.size!==rows.length||!waterEdges.every(i=>b.has(i)))fail("invalid_layout");
  return Object.assign(b,{index,water:new Set(waterEdges)});
}
function available(b,x){
  return x.hp>0&&(b.water.has(x.id)||[[-1,0],[1,0],[0,-1],[0,1]].some(([r,c])=>{
    const n=b.get(b.index.get(key(x.row+r,x.col+c)));
    return n?.hp===0;
  }));
}
function legal(b){return [...b.values()].filter(x=>available(b,x)).map(x=>x.id).sort((a,b)=>a-b)}
function auto(b){return [...b.values()].filter(x=>available(b,x)).sort((x,y)=>y.hp-x.hp||x.id-y.id)[0]?.id??null}
function apply(x,base,extra,source){
  if(!Number.isSafeInteger(base)||base<1||!Number.isSafeInteger(extra)||extra<0||!Number.isSafeInteger(base+extra))
    fail("invalid_damage");
  const before=x.hp;
  const dealt=Math.min(before,base+extra);
  const isTap=source==="mark"||source==="assist";
  const baseEffective=isTap?Math.min(base,before):0;
  x.hp-=dealt;
  return {dealt,baseEffective,teamScore:dealt,personalPotential:source==="mark"?baseEffective:0,cleared:x.hp===0,hp:x.hp};
}
function hit(b,id,{base,extra=0,source}){
  if(!["mark","assist","event"].includes(source)||source==="event"&&extra)fail("invalid_source");
  const x=b.get(id);
  if(!x||x.hp<=0)fail("not_live_tile");
  if(source!=="event"&&!available(b,x))fail("not_adjacent");
  return apply(x,base,extra,source);
}
function effectDamage(steps,roll){
  if(steps!==1&&steps!==2)fail("invalid_effect_steps");
  return Math.round(steps*(80+40*roll01(roll)));
}
function special(b,id,{type,roll}){
  const tile=b.get(id);
  if(!tile||tile.hp<=0)fail("not_live_tile");
  if(type==="T04"&&tile.material!=="rock")fail("not_rock");
  if(type==="clear_spell"||type==="T04")return apply(tile,tile.hp,0,"spell");
  if(type==="T06")return apply(tile,effectDamage(1,roll),0,"spell");
  fail("invalid_source");
}
function crossTiles(b,kind,selection,damage){
  if(kind!=="T06"&&kind!=="clear3")fail("invalid_source");
  const pool=[...b.values()].filter(x=>x.hp>0).sort((x,y)=>x.id-y.id);
  const n=Math.min(3,pool.length);
  if(!Array.isArray(selection)||selection.length<n||kind==="T06"&&(!Array.isArray(damage)||damage.length<n))fail("missing_rolls");
  const draws=selection.slice(0,n).map(roll01);
  const amounts=kind==="T06"?damage.slice(0,n).map(x=>effectDamage(1,x)):[];
  const chosen=draws.map(x=>pool.splice(Math.min(pool.length-1,Math.floor(x*pool.length)),1)[0]);
  return chosen.map((x,i)=>({id:x.id,...apply(x,kind==="T06"?amounts[i]:x.hp,0,"spell")}));
}
function amplification(t05,ding,experiment){
  if(t05&&ding&&experiment!==true)fail("stacking_not_approved");
  return 1+Number(Boolean(t05))+Number(Boolean(ding));
}
function getDay(s){
  if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s))fail("invalid_day");
  const d=Date.parse(s+"T00:00:00.000Z");
  if(!Number.isFinite(d)||new Date(d).toISOString().slice(0,10)!==s)fail("invalid_day");
  return d;
}
function ledger(){return {identities:new Map(),daily:new Map(),weekly:new Map()}}
function score(l,h){
  const {player,team,receiptId,week,day,source,value}=h;
  if(![player,team,receiptId].every(s=>typeof s==="string"&&s.length>0)||
   !["mark","assist","event","spell","treasure","buzhou"].includes(source)||!Number.isSafeInteger(value)||value<0||value>157)
   fail("invalid_scoring_receipt");
  const w=getDay(week), d=getDay(day);
  if(new Date(w).getUTCDay()!==1||d<w||d>=w+7*dayMs)fail("day_out_of_week");
  const receipt=JSON.stringify([team,player,receiptId]);
  const basis=JSON.stringify([week,day,source,value]);
  if(l.identities.has(receipt)){
    const old=l.identities.get(receipt); if(old.basis!==basis)fail("receipt_conflict");
    return {points:old.points,duplicate:true};
  }
  const dailyKey=JSON.stringify([team,player,day]), weekKey=JSON.stringify([player,week]);
  const dCount=l.daily.get(dailyKey)??0, wCount=l.weekly.get(weekKey)??0;
  const qualifies=source==="mark"&&value>0&&dCount<3&&wCount<63;
  const points=qualifies?value:0;
  if(qualifies){l.daily.set(dailyKey,dCount+1);l.weekly.set(weekKey,wCount+1)}
  l.identities.set(receipt,{basis,points});
  return {points,duplicate:false};
}
function previewPrize(rank){
 if(!threshold("personal",rank))return null;
 if(rank===1)return {fruit:[60,30,10],chests:["玄","玄"]};
 if(rank===2)return {fruit:[50,25,8],chests:["玄"]};
 if(rank<=5)return {fruit:[40,20,6],chests:["靈","靈"]};
 if(rank<=10)return {fruit:[30,15,5],chests:["凡","凡"]};
 if(rank<=20)return {fruit:[25,12,4],chests:[]};
 if(rank<=50)return {fruit:[20,10,3],chests:[]};
 return {fruit:[10,5,2],chests:[]};
}
function rankPreview(kind,list){
 if(!["personal","team"].includes(kind)||!Array.isArray(list)||
  !list.every(x=>x&&typeof x.id==="string"&&x.id.length&&Number.isSafeInteger(x.score)&&x.score>=0)||
  new Set(list.map(x=>x.id)).size!==list.length)fail("invalid_rank_basis");
 const sorted=[...list].sort((a,b)=>b.score-a.score||(a.id<b.id?-1:1));
 let ties=0;
 const rows=sorted.map(({id,score},i)=>{
   const rank=i+1, min=threshold(kind,rank);
   const joined=(i>0&&sorted[i-1].score===score)||(i+1<sorted.length&&sorted[i+1].score===score);
   if(joined&&(i===0||sorted[i-1].score!==score))ties++;
   return {id,score,rank,min,positionVerified:!joined,qualifies:joined?null:min!==null&&score>=min};
 });
 return {mode:"test_only",rows,ties,deliveries:[]};
}
const api={capacity,threshold,previewPrize,rankPreview,power,board,legal,auto,hit,special,crossTiles,amplification,effectDamage,ledger,score};
if(typeof module!=="undefined") module.exports=api;
return api;
