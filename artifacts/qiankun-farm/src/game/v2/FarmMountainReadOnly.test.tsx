// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FarmV2ApiError } from "./farmV2ApiClient";
import FarmMountainReadOnly from "./FarmMountainReadOnly";

vi.mock("./FarmMountainArtwork", () => ({
  FarmMountainArtwork: ({data,message,readOnly}:{data:{mountains:{planted:string}[]}|null;message:string;readOnly:boolean}) =>
    <div data-testid="mountain" data-read-only={String(readOnly)} data-first={data?.mountains[0]?.planted ?? "unverified"}>{message}</div>,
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