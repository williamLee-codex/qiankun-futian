// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import FarmMountainReadOnly from "./FarmMountainReadOnly";
import {FarmHallSceneTour} from "./FarmHallSceneTour";
afterEach(cleanup);
const snapshot={merit:"0",permanentAura:"0",history:[],plantEnabled:true,plantMode:"workshop",
 mountains:Array.from({length:6},(_,i)=>({species:i+1,held:i===0?2:0,available:i===0?1:0,planted:"0",displayed:i===0,perPlantMerit:500,perPlantAura:12}))};
const opened=()=>({planting:{pending:()=>[],commit:vi.fn().mockResolvedValue({status:"committed"})}, readState:vi.fn().mockResolvedValue(snapshot)});
it("opens ordinary player hall and enables canonical eligible planting only after explicit confirmation", async()=>{
 const {planting,readState}=opened();
 const source=document.createElement("button");
 const onCommitted=vi.fn();
 render(<FarmHallSceneTour visit={{entry:"mountain",source}} onReturn={()=>{}} mountainDataConnected interiors={{mountain:back=><FarmMountainReadOnly onClose={back} readState={readState} planting={planting} onCommitted={onCommitted}/>}}/>);
 expect(screen.getByText("進入靈山六峰查看即時種植資格。")).toBeTruthy();
 expect(screen.queryByText("目前可參觀靈山，種植尚未開放。")).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"靈山六峰"}));
 const plant=await screen.findByRole("button",{name:"種植靈山"});
 await waitFor(()=>expect(plant.hasAttribute("disabled")).toBe(false));
 expect(screen.getByRole("button",{name:"收成靈果"}).hasAttribute("disabled")).toBe(true);
 fireEvent.click(screen.getByRole("button",{name:"月海曇"}));
 expect(plant.hasAttribute("disabled")).toBe(true);
 fireEvent.click(screen.getByRole("button",{name:"曜金粟"}));
 fireEvent.click(plant);
 expect(planting.commit).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"確認種植"}));
 await waitFor(()=>expect(planting.commit).toHaveBeenCalledWith(1,expect.any(String)));
 await waitFor(()=>expect(onCommitted).toHaveBeenCalledOnce());
 await waitFor(()=>expect(readState).toHaveBeenCalledTimes(2));
});
it("keeps planting closed on read-only authority regardless of displayed eligibility", async()=>{
 const {planting}=opened();
 render(<FarmMountainReadOnly onClose={()=>{}} readState={async()=>({...snapshot,plantEnabled:true,plantMode:"prototype"})} planting={planting}/>);
 await screen.findByText(/未開放種植或收成/);
 expect(screen.getByRole("button",{name:"種植靈山"}).hasAttribute("disabled")).toBe(true);
 expect(planting.commit).not.toHaveBeenCalled();
});
it("shows lifetime totals, planted grove and independent preview while eligibility is absent", async()=>{
 const values=[500,600,750,1000,1500,3000], aura=[12,12,12,24,24,36];
 const data={...snapshot,merit:"1600",permanentAura:"24",mountains:snapshot.mountains.map((m,i)=>({...m,held:0,available:0,displayed:false,planted:i===3?"1":"0",perPlantMerit:values[i],perPlantAura:aura[i]}))};
 render(<FarmMountainReadOnly onClose={()=>{}} readState={async()=>data}/>);
 await waitFor(()=>expect(screen.getByTestId("mountain-total-merit").textContent).toBe("1,600"));
 fireEvent.click(screen.getByRole("button",{name:"天樞蔓"}));
 expect(screen.getByTestId("mountain-total-planted").textContent).toBe("1");
 expect(screen.getByTestId("mountain-planting-merit").textContent).toBe("1,000");
 expect(screen.getByTestId("mountain-permanent-aura").textContent).toBe("24");
 expect(screen.getByTestId("mountain-after-planted").textContent).toBe("2");
 expect(screen.getByTestId("mountain-increase-planting-merit").textContent).toBe("1,000");
 expect(screen.getByTestId("mountain-after-planting-merit").textContent).toBe("2,000");
 expect(screen.getByTestId("mountain-after-merit").textContent).toBe("2,600");
 expect(screen.getByTestId("mountain-after-aura").textContent).toBe("48");
 expect(screen.getByTestId("mountain-divine-status").textContent).toContain("1");
 expect(document.querySelectorAll('.farm-mountain-plant-cluster img')).toHaveLength(1);
 expect(screen.getByRole("button",{name:"種植靈山"}).hasAttribute("disabled")).toBe(true);
 fireEvent.click(screen.getByRole("button",{name:"曜金粟"}));
 expect(document.querySelectorAll('.farm-mountain-plant-cluster img')).toHaveLength(0);
 expect(screen.getByTestId("mountain-increase-merit").textContent).toBe("500");
});
