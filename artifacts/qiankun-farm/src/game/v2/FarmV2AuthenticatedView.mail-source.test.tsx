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
  const postMessage=vi.fn();
  if(embedded) Object.defineProperty(window,"parent",{configurable:true,value:{postMessage}});
  vi.stubGlobal("matchMedia",()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  const warehouse={seeds:{1:20,2:0,3:0,4:0,5:0,6:5},crops:{1:0,2:0,3:0,4:0,5:0,6:0}};
  const list=vi.fn().mockResolvedValue([]);
  scene.mockReturnValue({
    loading:false,busy:false,error:null,pendingWorkshop:[],pendingFriends:[],
    mailTransport:{list,read:vi.fn(),claim:vi.fn()},
    data:{warehouse,...mapServerWarehouse(warehouse),ordinaryChaosDelivery:delivery,
      plots:mapServerLands([1,2,3,4,5,6].map(landId=>({
        landId,lifecycle:"EMPTY",accessActive:true,plantedQuantity:0,maturesAt:null,
      }))),
    },
  });
  render(<FarmV2AuthenticatedView apiBaseUrl="https://farm.test/api/" launchToken="fixture-only"/>);
  fireEvent.click(screen.getByRole("button",{name:"福田耕作"}));
  postMessage.mockClear();
  return {postMessage,list,panel:screen.getByRole("dialog",{name:"福田耕作"})};
}

it("opens the host inbox for ordinary Chaos, even with a local mail transport",()=>{
  const {postMessage,list,panel}=arrange(true);
  fireEvent.click(within(panel).getByRole("button",{name:"查看站內信領取混沌種子"}));
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({type:"qiankun-farm-v2:open-inbox"},window.location.origin);
  expect(list).not.toHaveBeenCalled();
});

it("does not substitute the local mailbox for Core rewards in standalone mode",()=>{
  const {postMessage,list,panel}=arrange(false);
  expect(within(panel).queryByRole("button",{name:"查看站內信領取混沌種子"})).toBeNull();
  expect(within(panel).getByText("請到主站站內信領取")).toBeTruthy();
  expect(postMessage).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
});

it("keeps a separate local mailbox and returns to cultivation on close",async()=>{
  const {postMessage,list,panel}=arrange(true);
  fireEvent.click(within(panel).getByRole("button",{name:"福田站內信"}));
  expect(await screen.findByText("目前沒有信件。")).toBeTruthy();
  expect(list).toHaveBeenCalledOnce();
  expect(postMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"關閉站內信"}));
  expect(screen.getByRole("dialog",{name:"福田耕作"})).toBeTruthy();
});

it("preserves the current legacy claim button",()=>{
  const {postMessage,list,panel}=arrange(true,"legacy");
  expect(within(panel).getByRole("button",{name:"領取混沌種子", exact:true})).toBeTruthy();
  expect(postMessage).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
});
