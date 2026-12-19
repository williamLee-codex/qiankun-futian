import assert from "node:assert/strict";
import { MIX, FRUIT, slots, board, tapDamage, bestBoards, sample, stress, tierFor, sharedMarkCredit } from "./simulate-664.mjs";
assert.equal(MIX.reduce((s,r)=>s+r[7],0),142860);
assert.equal(MIX.reduce((s,r)=>s+r.slice(4,7).reduce((a,b)=>a+b),0),220);
assert.deepEqual(slots,[16,19,22,25,36,44,54,64,76,88,100,120]);
assert.deepEqual([0,1,2].map(i=>FRUIT.reduce((s,x)=>s+x[i],0)),[60,30,10]);
for(let l=0;l<12;l++){
 const b=board(l,()=>.51);
 assert.equal(b.hp.length,slots[l]);assert.equal(b.hp.length, b.neigh.length);
 const r=new Set(Array.from({length:b.cols},(_,i)=>i));
 for(let i=0;i<b.hp.length;i++)for(const j of b.neigh[i]){
  assert.equal(Math.abs(Math.floor(i/b.cols)-Math.floor(j/b.cols))+Math.abs(i%b.cols-j%b.cols),1);
  assert(b.neigh[j].includes(i));
 }
 for(let i=0;i<b.hp.length;i++)if(b.neigh[i].some(j=>r.has(j)))r.add(i);
 assert.equal(r.size,b.hp.length);
}
assert.deepEqual(tapDamage(69,115,2,false),[69,69]);
assert.deepEqual(tapDamage(300,115,2,false),[230,115]);
assert.deepEqual(tapDamage(0,131,3,true),[0,131]);
assert.deepEqual([.699,.7,.86,.94,.98].map(x=>tierFor(x,false)),[0,1,2,3,4]);
assert.deepEqual([.649,.65,.83,.92,.97].map(x=>tierFor(x,true)),[0,1,2,3,4]);
assert.equal(sharedMarkCredit(-1,0),1);
assert.equal(sharedMarkCredit(0,0),0);
assert.equal(sharedMarkCredit(0,1),1);
const fixture=[{id:4,team:8,marks:18,breaks:130},{id:4,team:10,marks:25,breaks:100},{id:4,team:11,marks:21,breaks:110},{id:5,team:8,marks:12,breaks:70}];
const r=bestBoards(fixture);
assert.equal(r.marks.length,2);
assert.equal(r.marks[0].team,10);assert.equal(r.marks[0].marks,25);
assert.equal(r.breaks.length,2);assert.equal(r.breaks[0].team,8);assert.equal(r.breaks[0].breaks,130);
assert.equal(fixture.length,4);
const a=sample(919,1), b=sample(919,1);
assert.deepEqual(a,b);
assert.equal(a.population,450);assert.equal(a.teamRows.length,18);assert.equal(a.raw.length,900);
assert.equal(a.boards.marks.length,a.boards.breaks.length);
assert(a.boards.marks.every(x=>x.marks>0));
assert(a.raw.every(x=>x.hits<=21&&x.breaks<=3297&&x.buzhouHits<=x.hits));
assert(a.teamRows.every(x=>x.teamScore<=142860&&x.normalHits+x.assists+x.buzhouHits<=1120));
const p=stress(9127);
assert(p.completed>0 && p.buzhouHits>0 && p.buzhouBreaks>0 && p.buzhouMarks>0);
assert(p.all.every(x=>x.teamScore===142860||!x.done));
console.log("PASS: layout, effective damage, phase transition, quota, events, max-per-board and raw row retention");

