// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmV2ApiError } from "./farmV2ApiClient";
import FarmMountainReadOnly from "./FarmMountainReadOnly";

vi.mock("./FarmMountainArtwork", () => ({
  FarmMountainArtwork: ({data,message,readOnly,confirming,busy,onRequest,onConfirm}:{
    data:{mountains:{planted:string}[]}|null;message:string;readOnly:boolean;confirming:boolean;busy:boolean;
    onRequest():void;onConfirm():void;
  }) => <div data-testid="mountain" data-read-only={String(readOnly)} data-first={data?.mountains[0]?.planted ?? "unverified"}>
    {message}{!readOnly&&<button type="button" onClick={onRequest}>要求種植</button>}
    {confirming&&<button type="button" disabled={busy} onClick={onConfirm}>確認種植</button>}
  </div>,
}));
afterEach(cleanup);
const onClose=()=>{};
const valid={
  merit:"0",permanentAura:"0",history:[],
  mountains:Array.from({length:6},(_,i)=>({species:i+1,held:0,available:0,planted:"0",displayed:false,perPlantMerit:500,perPlantAura:12})),
};

it("distinguishes a real zero snapshot from an unwired source", async () => {
  const view=render(<FarmMountainReadOnly onClose={onClose}/>);
  expect(screen.getByText(/尚未接線/)).toBeTruthy();
  expect(screen.getByTestId("mountain").getAttribute("data-first")).toBe("unverified");
  view.rerender(<FarmMountainReadOnly onClose={onClose} readState={async()=>valid}/>);
  expect(screen.getByText(/正在查詢/)).toBeTruthy();
  expect(await screen.findByText(/未開放種植或收成/)).toBeTruthy();
  expect(screen.getByTestId("mountain").getAttribute("data-first")).toBe("0");
  expect(screen.getByTestId("mountain").getAttribute("data-read-only")).toBe("true");
});
it("does not project canonical values from absent or malformed data", async () => {
  const view=render(<FarmMountainReadOnly onClose={onClose} readState={async()=>{throw new FarmV2ApiError(404,"NOT_FOUND");}}/>);
  expect(await screen.findByText(/尚未接線/)).toBeTruthy();
  expect(screen.getByTestId("mountain").getAttribute("data-first")).toBe("unverified");
  view.rerender(<FarmMountainReadOnly onClose={onClose} readState={async()=>({...valid,mountains:[]})}/>);
  expect(await screen.findByText(/無法確認靈山資料/)).toBeTruthy();
  expect(screen.getByTestId("mountain").getAttribute("data-first")).toBe("unverified");
});

it("uses the same pending planting intent after a failed acknowledgement and rereads after success",async()=>{
  const pending={species:2,requestId:"d1000000-0000-4000-8000-000000000010"};
  const read=vi.fn(async()=>({...valid,plantEnabled:true}));
  const commit=vi.fn(async (_species:number,_id:string)=>({status:"committed"}))
    .mockRejectedValueOnce(new FarmV2ApiError(503,"MOUNTAIN_PLANT_UNCONFIRMED"));
  render(<FarmMountainReadOnly onClose={onClose} readState={read} planting={{pending:()=>[pending],commit}}/>);
  fireEvent.click(await screen.findByRole("button",{name:"要求種植"}));
  expect(commit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"確認種植"}));
  await screen.findByText(/種植結果尚待確認/);
  fireEvent.click(screen.getByRole("button",{name:"確認種植"}));
  await waitFor(()=>expect(read).toHaveBeenCalledTimes(2));
  expect(commit.mock.calls).toEqual([[2,pending.requestId],[2,pending.requestId]]);
});
