const k=require('./break-core.cjs');const pass=[],fail=[];

function test(name,f){try{f();pass.push(name)}catch(e){fail.push(name+": "+e.message)}}
function eq(a,b){if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({a,b}))}
function rejects(f,why){let got;try{f()}catch(e){got=e.message}eq(got,why)}
const novice={fields:[1],pets:[],friends:0,farmer:false}, cap={fields:[1,2,3,4,5,6],pets:["凡","靈","仙","神"],friends:81,farmer:true};
const cells=[{id:1,row:0,col:0,material:"soil",hp:120},{id:2,row:0,col:1,material:"rock",hp:400},{id:3,row:1,col:0,material:"root",hp:250},{id:4,row:1,col:1,material:"soil",hp:120}];
const board=()=>k.board(cells,[1,2]);
test("基礎30不受隨機波動，全滿區間115–157，好友封頂80",()=>eq([k.power({fields:[],pets:[],friends:0,farmer:false},0).damage,k.power(cap,0),k.power(cap,1)], [30,{bonus:106,reference:136,damage:115},{bonus:106,reference:136,damage:157}]));
test("朋友只由可信好友計數、四級持有而非上陣；田不重算",()=>{eq(k.power({fields:[1,1,2],pets:["神","靈"],friends:1,farmer:false},0.5),{bonus:16.5,reference:46.5,damage:47}); rejects(()=>k.power({...novice,friends:-1},0),"invalid_power_input");rejects(()=>k.power(novice,1.1),"invalid_roll");});
test("只有既有水邊與四面；未清半格及斜角不能開；無非法跨格",()=>{let b=board();eq(k.legal(b),[1,2]);k.hit(b,1,{base:119,source:"mark"});eq(k.legal(b),[1,2]);k.hit(b,1,{base:30,source:"mark"});eq(k.legal(b),[2,3]);rejects(()=>k.hit(b,4,{base:30,source:"mark"}),"not_adjacent");});
test("自動選剩餘最高的合法方塊，號碼只做固定同分順序",()=>{let b=board();eq(k.auto(b),2);k.hit(b,2,{base:300,source:"mark"});eq(k.auto(b),1);k.hit(b,1,{base:120,source:"mark"});eq(k.auto(b),3)});
test("溢出不傳，新榜只認基礎有效值，協力或額外破障不加個人",()=>{let b=board();eq(k.hit(b,1,{base:100,source:"mark",extra:100}),{dealt:120,baseEffective:100,teamScore:120,personalPotential:100,cleared:true,hp:0});eq(b.get(3).hp,250);eq(k.hit(b,3,{base:300,source:"assist"}).personalPotential,0);eq(k.hit(b,2,{base:157,source:"event"}).personalPotential,0)});
test("只有事件與指定靈符可跨格、清除後開放四周、T04只能指定岩石",()=>{let b=k.board(cells,[1]);rejects(()=>k.hit(b,4,{base:157,source:"assist"}),"not_adjacent");eq(k.special(b,4,{type:"clear_spell"}).cleared,true);eq(k.legal(b),[1,2,3]);rejects(()=>k.special(b,1,{type:"T04"}),"not_rock");eq(k.special(b,2,{type:"T04"}).dealt,400)});
test("事件1/2點與震山各自實際取80–120或160–240，裂地和鼎3倍僅實驗",()=>{eq([k.effectDamage(1,0),k.effectDamage(1,1),k.effectDamage(2,0),k.effectDamage(2,1)], [80,120,160,240]);rejects(()=>k.amplification(true,true,false),"stacking_not_approved");eq(k.amplification(true,true,true),3);eq(k.amplification(true,false,false),2)});
test("同一玩家跨席位仍同隊每日3筆、跨隊每週最多63筆；拒絕重送/衝突",()=>{let ledger=k.ledger();let last;for(let i=0;i<64;i++){const hit={player:"p",team:"t"+Math.floor(i/21),week:"2026-12-14",day:new Date(Date.UTC(2026,11,14+Math.floor(i/3)%7)).toISOString().slice(0,10),receiptId:String(i),source:"mark",value:50};last=k.score(ledger,hit);if(i===0){eq(k.score(ledger,{...hit,receiptId:"00",seat:2}).points,50);eq(k.score(ledger,{...hit,seat:3}),{points:50,duplicate:true});rejects(()=>k.score(ledger,{...hit,value:49}),"receipt_conflict");k.score(ledger,{...hit,receiptId:"01"});eq(k.score(ledger,{...hit,receiptId:"02",seat:4}).points,0)}}eq(last.points,0);eq(k.score(ledger,{player:"q",team:"t0",week:"2026-12-14",day:"2026-12-14",receiptId:"q",source:"assist",value:50}).points,0)});
test("沒有本週結算不生舊資料，跨週時間拒絕，週獎勵門檻是測試",()=>{let l=k.ledger();rejects(()=>k.score(l,{player:"z",team:"z",receiptId:"1",week:"2026-12-14",day:"2026-12-21",source:"mark",value:5}),"day_out_of_week");eq(k.threshold("personal",1),7000);eq(k.threshold("team",3),80000)});

test("未達對應名次門檻從缺，不發獎、不擅定同分順位",()=>{
const r=k.rankPreview("personal",[{id:"a",score:6900},{id:"b",score:6500},{id:"c",score:6200},{id:"d",score:6200},{id:"e",score:6100}]);
eq(r.rows.map(x=>[x.rank,x.qualifies]),[[1,false],[2,true],[3,null],[4,null],[5,true]]);
eq(r.ties,1); eq(r.mode,"test_only"); eq(r.deliveries,[]);
rejects(()=>k.rankPreview("personal",[{id:"a",score:0},{id:"a",score:0}]),"invalid_rank_basis");
});
test("第1、3–5、6–10、51–100名只呈現規格，測試表不生存貨",()=>{
eq(k.previewPrize(1),{fruit:[60,30,10],chests:["玄","玄"]});
eq(k.previewPrize(3),{fruit:[40,20,6],chests:["靈","靈"]});
eq(k.previewPrize(10),{fruit:[30,15,5],chests:["凡","凡"]});
eq(k.previewPrize(100),{fruit:[10,5,2],chests:[]});eq(k.previewPrize(101),null);
});

test("震山與清3格按實際剩餘無放回跨格，前置失敗不改掉剩餘值",()=>{
 const b=board();rejects(()=>k.crossTiles(b,"T06",[0,0,0],[0,1,2]),"invalid_roll");eq(b.get(1).hp,120);
 eq(k.crossTiles(b,"T06",[0,0,0],[0,0.5,1]).map(r=>[r.id,r.dealt]),[[1,80],[2,100],[3,120]]);
 eq(k.crossTiles(b,"clear3",[0,0,0]).map(r=>[r.id,r.cleared]),[[1,true],[2,true],[3,true]]);
 eq(k.crossTiles(b,"clear3",[0,0,0]).map(r=>r.id),[4]);
});

for(const s of pass)console.log("PASS",s);for(const s of fail)console.error("FAIL",s);console.log(pass.length+" PASS; "+fail.length+" FAIL");if(fail.length)process.exitCode=1;
