import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const path = new URL("../../artifacts/qiankun-farm/src/game/v2/terrace664/terrain-664-v1.json", import.meta.url);
const sealPath = new URL(path.href.replace(/\.json$/, ".sha256"));
const counts = [[12,4,0],[14,4,1],[15,6,1],[16,8,1],[22,12,2],[24,16,4],[28,21,5],[32,24,8],[34,28,14],[37,32,19],[38,36,26],[41,43,36]];
const hp = {soil:120,root:250,rock:400};
const kinds = Object.keys(hp);
const cols = (n) => Math.min(n, Math.ceil(Math.sqrt(3*n)));
const sha = (value) => createHash("sha256").update(value).digest("hex");

// Authoring only: center each kind's count across a weighted line, then stagger
// consecutive rows. The committed bytes are authoritative, not this generator.
const terrain = {version:"terrace-664-v1",layers: counts.map((mix,i) => {
  const order = mix.flatMap((count,kind) => Array.from({length:count},(_,j)=>({kind,j,count})))
    .sort((a,b)=>(2*a.j+1)*b.count-(2*b.j+1)*a.count || b.kind-a.kind);
  const n=order.length, columns=cols(n), rows=Math.ceil(n/columns);
  const tiles=order.map((_,slot)=>{
    const row=Math.floor(slot/columns), col=slot%columns;
    const width=Math.min(columns,n-row*columns);
    return {slot,kind:kinds[order[row*columns+(col+2*row+i)%width].kind],row,col,waterEdge:row===0};
  });
  return {layer:i+1,columns,rows,tiles};
})};
const json = '{\n  "version": "terrace-664-v1",\n  "layers": [\n' + terrain.layers.map(({layer,columns,rows,tiles}) =>
  '    {"layer":'+layer+',"columns":'+columns+',"rows":'+rows+',"tiles":[\n'+tiles.map(tile=>'      '+JSON.stringify(tile)).join(',\n')+'\n    ]}').join(',\n')+'\n  ]\n}\n';
if (process.argv.includes("--author-v1")) {
  writeFileSync(path,json,{flag:"wx"});
  writeFileSync(sealPath,sha(json)+"\n",{flag:"wx"});
}
const bytes=readFileSync(path);
assert.equal(sha(bytes),readFileSync(sealPath,"utf8").trim());
assert.equal(bytes.toString("utf8"),json);
const actual=JSON.parse(bytes);
assert.equal(actual.layers.length,12);
let tiles=0,totalHp=0;
for (const [index,layer] of actual.layers.entries()) {
  const n=counts[index].reduce((s,x)=>s+x,0), width=cols(n);
  assert.deepEqual([layer.layer,layer.columns,layer.rows,layer.tiles.length],[index+1,width,Math.ceil(n/width),n]);
  assert.deepEqual(kinds.map(kind=>layer.tiles.filter(t=>t.kind===kind).length),counts[index]);
  const grid=new Map();
  for (const [slot,t] of layer.tiles.entries()) {
    assert.deepEqual([t.slot,t.row,t.col,t.waterEdge],[slot,Math.floor(slot/width),slot%width,slot<width]);
    assert(Object.hasOwn(hp,t.kind)); totalHp+=hp[t.kind]; tiles++;
    const key=[t.row,t.col].join(":"); assert(!grid.has(key)); grid.set(key,t);
  }
  const seen=new Set(), stack=layer.tiles.filter(t=>t.waterEdge);
  while(stack.length) {
    const {row,col}=stack.pop(), key=row+":"+col;
    if(seen.has(key))continue;
    seen.add(key);
    for(const [r,c] of [[row-1,col],[row+1,col],[row,col-1],[row,col+1]]) {
      const adj=grid.get(r+":"+c); if(adj&&!seen.has(r+":"+c))stack.push(adj);
    }
  }
  assert.equal(seen.size,n);
}
assert.equal(tiles,664);
assert.equal(totalHp,142860);
const semantic=actual.layers.flatMap(l=>l.tiles.map(t=>[l.layer,t.slot,t.kind,t.row,t.col,Number(t.waterEdge)].join(":"))).join("\n");
console.log(JSON.stringify({tiles,totalHp,bytesSHA256:sha(bytes),semanticSHA256:sha(semantic)}));
