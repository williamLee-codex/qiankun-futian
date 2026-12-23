// @vitest-environment jsdom
import { afterEach,describe,expect,it,vi } from 'vitest';
import { createFarmV2Api } from './farmV2ApiClient';
import { validChestReceipt } from './farmTerraceChestTransport';
const id='12345678-1234-1234-1234-123456789abc';
const chest={chest_id:'12345678-1234-1234-1234-123456789abd',reward:'T01',amount:1};
const receipt={status:'opened',items:[chest],totals:{T01:1}};
afterEach(()=>vi.unstubAllGlobals());
describe('native chest differential',()=>{
 it('uses same origin and restores the same open identity after uncertain/malformed receipt and reload',async()=>{
  const store=new Map<string,string>();const posts:{header:string,body:unknown}[]=[];
  vi.stubGlobal('location',{origin:'https://farm.example'});
  vi.stubGlobal('sessionStorage',{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>store.set(k,v)});
  vi.stubGlobal('fetch',vi.fn(async(url:string,opts:RequestInit)=>{
    if(url.endsWith('/session'))return Response.json({userId:'u',sessionToken:'cookie-session',reauthenticateUrl:'https://farm.example/launch'});
    if(url.endsWith('/capabilities'))return Response.json({terrace:{chestLive:true,eventLive:true,manualGrid:true}});
    expect(url.endsWith('/terrace/chests')).toBe(true);
    if(opts.method==='GET')return Response.json({status:'ok',sealed:{F:1,L:0,X:0}});
    posts.push({header:(opts.headers as Record<string,string>)['x-request-id'],body:JSON.parse(opts.body as string)});
    if(posts.length===1)return Response.json({error:'TERRACE_CHEST_UNCONFIRMED'},{status:503});
    if(posts.length===2)return Response.json({...receipt,totals:{T01:2}});
    return Response.json(receipt);
  }));
  const api=()=>createFarmV2Api({baseUrl:'https://farm.example/api/farm-backend/',launchToken:'browser-session'});
  const a=api();expect((await a.readHallCapabilities())).toMatchObject({chestLive:true,eventLive:true,manualGrid:true});
  expect(await a.terraceChestTransport.read()).toEqual({status:'ok',sealed:{F:1,L:0,X:0}});
  const c={tier:'F',mode:'one',id} as const;
  await expect(a.terraceChestTransport.open(c)).rejects.toThrow('TERRACE_CHEST_UNCONFIRMED');
  const b=api();expect(await b.terraceChestTransport.pending()).toEqual(c);
  await expect(b.terraceChestTransport.open({...c,tier:'L'})).rejects.toThrow('FARM_CHEST_PENDING');
  await expect(b.terraceChestTransport.open(c)).rejects.toThrow('INVALID_CHEST_RECEIPT');
  expect(await b.terraceChestTransport.pending()).toEqual(c);
  expect(await b.terraceChestTransport.open(c)).toEqual(receipt);
  expect(await b.terraceChestTransport.pending()).toBeNull();
  expect(posts).toEqual(Array(3).fill({header:id,body:c}));
 });
 it('rejects duplicate or cross-tier forged receipts and permits an authoritative empty open',()=>{
   expect(validChestReceipt(receipt,'one')).toBe(true);
   expect(validChestReceipt({status:'opened',items:[],totals:{}},'all')).toBe(true);
   expect(validChestReceipt({status:'opened',items:[chest,chest],totals:{T01:2}},'all')).toBe(false);
   expect(validChestReceipt({...receipt,totals:{T01:0}},'one')).toBe(false);
 });
});
