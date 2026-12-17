import {deepEqual, equal} from "node:assert/strict";
import {projectMountainReadOnly as project} from "../src/lib/farm-v2-mountain-read-projection.ts";
const authority="verified-complete-mountain-snapshot-v1";
const pot=(id:string,species:number,displayed:boolean,grade="\u795e")=>({id,species,displayed,grade,acquiredAt:1000});
const planted=(id:string,species:number,consumedPotId:string,plantedAt:number)=>({id,species,grade:"\u795e",consumedPotId,plantedAt});
const data={
 authority, warehouseState:{workshop:{pots:[pot("a1",1,true),pot("a2",1,false),pot("b1",2,false),
   pot("b2",2,false),pot("c1",3,true,"\u4ed9"),pot("c2",3,false),pot("d1",4,true)]}},
 plantInstances:[planted("p1",1,"old1",4000),planted("p2",1,"old2",2000),planted("p3",6,"old3",5000)],
 donations:[{requestId:"d",coins:10000,merit:100,occurredAt:3000}],
};
const closed={status:"unavailable"};
deepEqual(project(null),closed);
deepEqual(project({...data,authority:undefined}),closed);
deepEqual(project({...data,warehouseState:{}}),closed);
deepEqual(project({...data,plantInstances:null}),closed);
deepEqual(project({...data,plantInstances:[{species:1,plantedAt:2000}]}),closed);
deepEqual(project({...data,plantInstances:[...data.plantInstances,planted("p4",1,"old1",6000)]}),closed);
deepEqual(project({...data,plantInstances:[planted("p4",1,"a2",6000)]}),closed);
deepEqual(project({...data,warehouseState:{workshop:{pots:[pot("same",1,true),pot("same",2,false)]}}}),closed);
deepEqual(project({...data,warehouseState:{workshop:{pots:[pot("first",1,true),pot("second",1,true)]}}}),closed);
const before=structuredClone(data);
const r=project(data);
if(r.status!=="ok")throw Error("PROJECTION_CLOSED");
equal(r.merit,"4100");
equal(r.permanentAura,"60");
deepEqual(r.mountains.map(({displayed,held,available,planted})=>[displayed,held,available,planted]),
 [[true,2,1,"2"],[false,2,0,"0"],[false,1,0,"0"],[true,1,0,"0"],[false,0,0,"0"],[false,0,0,"1"]]);
deepEqual(r.mountains.map(({perPlantMerit,perPlantAura})=>[perPlantMerit,perPlantAura]),
 [[500,12],[600,12],[750,12],[1000,24],[1500,24],[3000,36]]);
deepEqual(r.history.map(row=>[row.id,row.total,row.permanentAura]),[["p3","4100",36],["p1","1100",12],["d","600",0],["p2","500",12]]);
deepEqual(data,before);
console.log("PASS isolated mountain projection: absent and legacy snapshots closed, duplicate/consumed pots denied, correct divine display and extra stock, multiple plants and complete history");
