// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {FarmV2AuthenticatedView} from "./FarmV2AuthenticatedView";
import {mapServerLands,mapServerWarehouse} from "./farmV2SceneAdapter";

const {scene}=vi.hoisted(()=>({scene:vi.fn()}));
vi.mock("./useFarmV2Scene",()=>({useFarmV2Scene:scene}));
const originalParent=Object.getOwnPropertyDescriptor(window,"parent")!;
afterEach(()=>{
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(window,"parent",originalParent);
});

function arrange(embedded:boolean,delivery:"inbox"|"legacy"="inbox"){
  if(embedded) Object.defineProperty(window,"parent",{configurable:true,value:{postMessage:vi.fn()}});
  vi.stubGlobal("matchMedia",()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  const warehouse={seeds:{1:20,2:0,3:0,4:0,5:0,6:5},crops:{1:0,2:0,3:0,4:0,5:0,6:0}};
  const localList=vi.fn().mockResolvedValue([]);
  scene.mockReturnValue({
    loading:false,busy:false,error:null,pendingWorkshop:[],pendingFriends:[],
    mailTransport:{list:localList,read:vi.fn(),claim:vi.fn()},
    data:{warehouse,...mapServerWarehouse(warehouse),ordinaryChaosDelivery:delivery,
      plots:mapServerLands([1,2,3,4,5,6].map(landId=>({
        landId,lifecycle:"EMPTY",accessActive:true,plantedQuantity:0,maturesAt:null,
      }))),
    },
  });
  render(<FarmV2AuthenticatedView apiBaseUrl="https://farm.test/api/" launchToken="fixture-only"/>);
  fireEvent.click(screen.getByRole("button",{name:"福田耕作"}));
  return {localList,panel:screen.getByRole("dialog",{name:"福田耕作"})};
}

it("points both the reward and regular mailbox entries to the same host inbox",()=>{
  const {localList,panel}=arrange(true);
  const reward=within(panel).getByRole("link",{name:"查看站內信領取混沌種子"});
  const inbox=within(panel).getByRole("link",{name:/^站內信$/});
  for(const link of [reward,inbox]){
    expect(link.getAttribute("href")).toMatch(/^\/inbox(\?from=.*)?$/);
    expect(link.getAttribute("target")).toBe("_top");
  }
  expect(within(panel).queryByRole("button",{name:"福田站內信"})).toBeNull();
  expect(localList).not.toHaveBeenCalled();
});

it("does not open a second mailbox when the farm runs standalone",()=>{
  const {localList,panel}=arrange(false);
  expect(within(panel).queryByRole("link",{name:"查看站內信領取混沌種子"})).toBeNull();
  expect(within(panel).getByText("請到主站站內信領取")).toBeTruthy();
  expect(within(panel).queryByRole("button",{name:"福田站內信"})).toBeNull();
  expect(localList).not.toHaveBeenCalled();
});

it("lets players open the shared inbox without changing the legacy Chaos claim",()=>{
  const {localList,panel}=arrange(true,"legacy");
  expect(within(panel).getByRole("button",{name:/^領取混沌種子$/})).toBeTruthy();
  expect(within(panel).getByRole("link",{name:/^站內信$/}).getAttribute("href")).toMatch(/^\/inbox(\?from=.*)?$/);
  expect(localList).not.toHaveBeenCalled();
});
