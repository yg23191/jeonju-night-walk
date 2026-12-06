import { useCallback, useEffect, useRef, useState } from 'react'
import type { Point } from '../lib/gis.ts'
import type { LightingInput, RouteComparison } from '../lib/illumination.ts'
import type { CrimeRoutingInput } from '../lib/crimeRouting.ts'

export function useLighting(input: LightingInput | undefined, from: Point | undefined, to: Point | undefined, threshold: number,crime?:CrimeRoutingInput) {
  const worker=useRef<Worker>(undefined),sequence=useRef(0)
  const pending=useRef(new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void}>())
  const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [comparison,setComparison]=useState<RouteComparison>()
  const computedFor=useRef<{from:Point;to:Point;threshold:number;input:LightingInput|undefined;crime?:CrimeRoutingInput}>(undefined)
  const request=useCallback((type:string,data:object={})=>new Promise<any>((resolve,reject)=>{
    const id=++sequence.current
    if(!worker.current) {reject(new Error('조도 모델 준비 중'));return}
    pending.current.set(id,{resolve,reject});worker.current.postMessage({id,type,...data})
  }),[])
  useEffect(()=>{
    if(!input) return
    setReady(false);setComparison(undefined);setError('')
    const instance=new Worker(new URL('../lib/lighting.worker.ts',import.meta.url),{type:'module'})
    worker.current=instance
    instance.onmessage=event=>{
      const response=event.data,entry=pending.current.get(response.id)
      if(!entry) return
      pending.current.delete(response.id)
      if(response.type==='error') entry.reject(new Error(response.message));else entry.resolve(response)
    }
    instance.onerror=()=>{
      for(const item of pending.current.values()) item.reject(new Error('조도 계산기를 실행하지 못했습니다.'))
      pending.current.clear()
    }
    let active=true
    request('init',{input}).then(()=>{if(active)setReady(true)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false;instance.terminate();worker.current=undefined;for(const item of pending.current.values())item.reject(new Error('계산 취소'));pending.current.clear()}
  },[input,request])
  useEffect(()=>{
    setComparison(undefined);setBusy(false)
    if(!ready || !from || !to) return
    let active=true
    setBusy(true);setError('')
    const timer=window.setTimeout(()=>{
      request('route',{from,to,threshold,crime}).then(value=>{if(active){computedFor.current={from,to,threshold,input,crime};setComparison(value.result)}}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setBusy(false)})
    },180)
    return ()=>{active=false;window.clearTimeout(timer)}
  },[ready,from,to,threshold,input,crime,request])
  const heat=useCallback(async(points:Point[],lampIds:string[]):Promise<(number|null)[]>=>{
    if(!ready) return points.map(()=>null)
    return (await request('heat',{points,lampIds})).values
  },[ready,request])
  const current=computedFor.current
  return {ready,busy,error,comparison:current?.from===from&&current?.to===to&&current?.threshold===threshold&&current?.input===input&&current?.crime===crime?comparison:undefined,heat}
}
