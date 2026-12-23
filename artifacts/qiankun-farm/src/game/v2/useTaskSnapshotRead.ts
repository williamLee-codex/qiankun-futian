import {useCallback,useEffect,useRef,useState} from "react";

/** One in-flight authority read per revision. A committed claim or confirmed
 * scene refresh invalidates older responses without allowing stale republishing. */
export function useTaskSnapshotRead<T>(read:(()=>Promise<T>)|undefined,accepts:(snapshot:T|null|undefined)=>boolean) {
  const [snapshot,setSnapshot]=useState<T|null>(null);
  const sequence=useRef(0);
  const pending=useRef<{sequence:number;promise:Promise<T>}|null>(null);
  const recent=useRef<{sequence:number;at:number;value:T}|null>(null);
  const invalidate=useCallback((clear=true)=>{++sequence.current;if(clear)setSnapshot(null);},[]);
  useEffect(()=>{invalidate();return()=>{++sequence.current;};},[read,invalidate]);
  const publish=useCallback((value:T)=>{++sequence.current;setSnapshot(accepts(value)?value:null);},[accepts]);
  const revision=useCallback(()=>sequence.current,[]);
  const publishIfCurrent=useCallback((value:T,expected:number)=>{
    if(sequence.current!==expected)return false;
    publish(value);return true;
  },[publish]);
  const refresh=useCallback(()=>{
    if(!read)return Promise.reject(new Error("FARM_TASK_READ_UNAVAILABLE"));
    if(pending.current?.sequence===sequence.current)return pending.current.promise;
    // Focus, visibility and opening the same board can fire in one event burst.
    // Never reuse a result across a claim, scene revision or period boundary.
    if(recent.current?.sequence===sequence.current&&Date.now()-recent.current.at<400&&accepts(recent.current.value))return Promise.resolve(recent.current.value);
    const request=++sequence.current;
    const promise=Promise.resolve().then(read).then(value=>{
      const accepted=accepts(value);
      if(request===sequence.current){setSnapshot(accepted?value:null);if(accepted)recent.current={sequence:request,at:Date.now(),value};}
      return value;
    },error=>{if(request===sequence.current)setSnapshot(null);throw error;}).finally(()=>{if(pending.current?.sequence===request)pending.current=null;});
    pending.current={sequence:request,promise};
    return promise;
  },[read,accepts]);
  return {snapshot,publish,invalidate,refresh,revision,publishIfCurrent};
}
