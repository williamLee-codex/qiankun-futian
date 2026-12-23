export type FarmTerraceChestCommand = {tier: "F" | "L" | "X"; mode: "one" | "all"; id: string};
export type FarmTerraceChestTransport = {
  read(): Promise<unknown>;
  open(command: FarmTerraceChestCommand): Promise<unknown>;
  pending?(): Promise<FarmTerraceChestCommand | null>;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validChestCommand(x:unknown): x is FarmTerraceChestCommand {
  const c=x as FarmTerraceChestCommand;
  return !!c && ["F","L","X"].includes(c.tier) && ["one","all"].includes(c.mode) && typeof c.id==="string" && uuid.test(c.id);
}
export function validChestReceipt(x:unknown, mode:FarmTerraceChestCommand["mode"]) {
  const r=x as {status?:unknown;items?:{chest_id:string;reward:string;amount:number}[];totals?:Record<string,number>};
  if(!r || r.status!=="opened" || !Array.isArray(r.items) || !r.totals || typeof r.totals!=="object" || Array.isArray(r.totals) || (mode==="one" && r.items.length>1)) return false;
  const seen=new Set<string>(), sums=new Map<string,number>();
  for(const item of r.items){
    if(!item || typeof item.chest_id!=="string" || !uuid.test(item.chest_id) || seen.has(item.chest_id.toLowerCase()) || !/^(T0[1-9]|T1[0-2]|vermilion_fruit|bodhi_fruit|creation_fruit|spirit_sand|celestial_jade_marrow)$/.test(item.reward) || !Number.isSafeInteger(item.amount) || item.amount<=0) return false;
    seen.add(item.chest_id.toLowerCase());sums.set(item.reward,(sums.get(item.reward)??0)+item.amount);
  }
  return Object.keys(r.totals).length===sums.size && [...sums].every(([k,v])=>Number.isSafeInteger(v)&&Object.hasOwn(r.totals!,k)&&r.totals![k]===v);
}
