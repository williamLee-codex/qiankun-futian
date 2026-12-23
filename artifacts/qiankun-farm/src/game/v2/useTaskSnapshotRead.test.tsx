// @vitest-environment jsdom
import {act,renderHook,cleanup,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {useTaskSnapshotRead} from "./useTaskSnapshotRead";

afterEach(cleanup);
const accepts=(n:number|null|undefined)=>typeof n==="number";
it("coalesces simultaneous reads, and a claim result invalidates a delayed read",async()=>{
 let finish!:(value:number)=>void;
 const read=vi.fn(()=>new Promise<number>(resolve=>{finish=resolve;}));
 const hook=renderHook(()=>useTaskSnapshotRead(read,accepts));
 let first!:Promise<number>,second!:Promise<number>;
 act(()=>{first=hook.result.current.refresh();second=hook.result.current.refresh();});
 expect(first).toBe(second);
 await waitFor(()=>expect(read).toHaveBeenCalledTimes(1));
 act(()=>hook.result.current.publish(0)); // claimed, no red dot
 await act(async()=>{finish(1);await first;});
 expect(hook.result.current.snapshot).toBe(0);
});
it("does not let an older task read replace a newer automatic-settlement refresh or reset",async()=>{
 const finishes:((value:number)=>void)[]=[];
 const read=vi.fn(()=>new Promise<number>(resolve=>finishes.push(resolve)));
 const hook=renderHook(()=>useTaskSnapshotRead(read,accepts));
 let stale!:Promise<number>,fresh!:Promise<number>;
 act(()=>{stale=hook.result.current.refresh();});
 await waitFor(()=>expect(read).toHaveBeenCalledTimes(1));
 act(()=>{hook.result.current.invalidate(false);fresh=hook.result.current.refresh();});
 await waitFor(()=>expect(read).toHaveBeenCalledTimes(2));
 await act(async()=>{finishes[1](1);await fresh;});
 await act(async()=>{finishes[0](0);await stale;});
 expect(hook.result.current.snapshot).toBe(1);
 act(()=>hook.result.current.invalidate());
 expect(hook.result.current.snapshot).toBeNull();
});
