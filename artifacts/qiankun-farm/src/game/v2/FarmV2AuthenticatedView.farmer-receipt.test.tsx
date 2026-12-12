// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {FarmV2AuthenticatedView} from "./FarmV2AuthenticatedView";
import {mapServerLands,mapServerWarehouse} from "./farmV2SceneAdapter";
const {scene}=vi.hoisted(()=>({scene:vi.fn()}));
vi.mock("./useFarmV2Scene",()=>({useFarmV2Scene:scene}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const title="農夫收成明細";
const receipt="第 1 田入庫 50 株（留存 0.40 株）；第 2 田入庫 12 株（留存 0.60 株）";
function arrange(desktop:boolean,farmerHarvestNotice?:string) {
  vi.stubGlobal("matchMedia",()=>({matches:desktop,addEventListener(){},removeEventListener(){}}));
  const warehouse={seeds:{1:20,2:0,3:0,4:0,5:0,6:0},crops:{1:50,2:12,3:0,4:0,5:0,6:0}};
  scene.mockReturnValue({loading:false,busy:false,error:null,pendingWorkshop:[],pendingFriends:[],
    data:{warehouse,...mapServerWarehouse(warehouse),farmerHarvestNotice,
      plots:mapServerLands([1,2,3,4,5,6].map(landId=>({
        landId,lifecycle:landId===1?"EMPTY":"LOCKED",accessActive:landId===1,plantedQuantity:0,maturesAt:null,
      }))),
    }});
  return render(<FarmV2AuthenticatedView apiBaseUrl="https://farm.test/api/" launchToken="fixture-only"/>);
}
it.each([true,false])("shows the automatic receipt only on request within cultivation (%s desktop)",async desktop=>{
  const view=arrange(desktop,receipt);
  expect(screen.queryByText(title)).toBeNull();
  expect(view.container.querySelector(".farm-v2-harvest-carry")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"福田耕作"}));
  const panel=screen.getByRole("dialog",{name:"福田耕作"});
  expect(within(panel).queryByText(/入庫 50/)).toBeNull();
  fireEvent.click(within(panel).getByRole("button",{name:title}));
  const summary=screen.getByRole("dialog",{name:title});
  expect(within(summary).getByText("第 1 田入庫 50 株（留存 0.40 株）")).toBeTruthy();
  expect(within(summary).getByText("第 2 田入庫 12 株（留存 0.60 株）")).toBeTruthy();
  fireEvent.click(within(summary).getByRole("button",{name:"返回耕作"}));
  expect(screen.getByRole("dialog",{name:"福田耕作"})).toBeTruthy();
  expect(screen.queryByText(/入庫 50/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:title}));
  expect(screen.getByText(/入庫 50/)).toBeTruthy();
});
it("keeps cultivation controls without adding a receipt entry when no receipt exists",()=>{
  arrange(false);
  fireEvent.click(screen.getByRole("button",{name:"福田耕作"}));
  expect(screen.getByRole("dialog",{name:"福田耕作"})).toBeTruthy();
  expect(screen.queryByRole("button",{name:title})).toBeNull();
  expect(screen.getByRole("button",{name:"查核未完成買種子"})).toBeTruthy();
});
