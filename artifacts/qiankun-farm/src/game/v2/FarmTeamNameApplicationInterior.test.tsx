// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {FarmTeamNameApplicationInterior} from "./FarmTeamNameApplicationInterior";
afterEach(cleanup);
it("separates free application from paid creation and locks exact approved spelling",async()=>{
  const applicant={read:vi.fn().mockResolvedValueOnce({status:"none"}).mockResolvedValueOnce({status:"approved",name:"核准隊伍"}),
    submit:vi.fn().mockResolvedValue({status:"pending",name:"核准隊伍"})};
  const create={pending:vi.fn().mockResolvedValue(null),create:vi.fn().mockResolvedValue({ok:true,message:"已建立"})};
  render(<FarmTeamNameApplicationInterior api={applicant} createApi={create} onCreated={()=>{}}/>);
  const name=await screen.findByRole("textbox",{name:"申請隊名"});
  fireEvent.change(name,{target:{value:"核准隊伍"}});
  fireEvent.click(screen.getByRole("button",{name:"送出隊名申請"}));
  expect(await screen.findByText("審核中：核准隊伍")).toBeTruthy();
  expect(applicant.submit).toHaveBeenCalledWith("核准隊伍",expect.any(String));
  expect(create.create).not.toHaveBeenCalled();
  expect(screen.queryByRole("button",{name:"建立隊伍（88 金幣）"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"重新查詢審核狀態"}));
  const approved=await screen.findByRole("textbox",{name:"隊名"}) as HTMLInputElement;
  expect(approved.readOnly).toBe(true);
  expect(approved.value).toBe("核准隊伍");
  const button=screen.getByRole("button",{name:"建立隊伍（88 金幣）"}) as HTMLButtonElement;
  await waitFor(()=>expect(button.disabled).toBe(false));
  fireEvent.click(button);
  expect(await screen.findByText("已建立")).toBeTruthy();
  expect(create.create).toHaveBeenCalledWith("核准隊伍",1);
});
it("exposes resubmission after rejection without any coin action",async()=>{
  const applicant={read:vi.fn().mockResolvedValue({status:"rejected",name:"舊隊名"}),submit:vi.fn()};
  render(<FarmTeamNameApplicationInterior api={applicant} onCreated={()=>{}}/>);
  expect(await screen.findByText("未通過：舊隊名")).toBeTruthy();
  expect(screen.getByRole("button",{name:"送出隊名申請"})).toBeTruthy();
  expect(screen.queryByRole("button",{name:/88/})).toBeNull();
});
it("selects the original visual badge while preserving the numeric creation contract",async()=>{
  const applicant={read:vi.fn().mockResolvedValue({status:"approved",name:"核准隊伍"}),submit:vi.fn()};
  const create={pending:vi.fn().mockResolvedValue(null),create:vi.fn().mockResolvedValue({ok:true,message:"已建立"})};
  render(<FarmTeamNameApplicationInterior api={applicant} createApi={create} onCreated={()=>{}}/>);
  const badge=await screen.findByRole("combobox",{name:"徽章"});
  expect(screen.getAllByRole("option")).toHaveLength(24);
  fireEvent.change(badge,{target:{value:"24"}});
  expect(screen.getByRole("img",{name:"隊徽預覽"}).getAttribute("src")).toContain("道法/乾坤.png");
  const submit=screen.getByRole("button",{name:"建立隊伍（88 金幣）"}) as HTMLButtonElement;
  await waitFor(()=>expect(submit.disabled).toBe(false));
  fireEvent.click(submit);
  await waitFor(()=>expect(create.create).toHaveBeenCalledWith("核准隊伍",24));
});
