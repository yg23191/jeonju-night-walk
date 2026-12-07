import { useEffect, useMemo, useState } from 'react'
import { getCrimeImage } from '../lib/communityClient.ts'
import { crimeMask, planCrimeTiles } from '../lib/crimeRouting.ts'
import type { CrimeRoutingInput } from '../lib/crimeRouting.ts'
import type { Point } from '../lib/gis.ts'
import type { CrimeImage } from '../lib/crimeRouting.ts'
import { findWalkingPath } from '../lib/walkingNetwork.ts'
import type { WalkingNetwork } from '../lib/walkingNetwork.ts'
import { wansanBounds } from '../lib/wansan.ts'
import { crimeMapSettings } from '../lib/settings.ts'

interface CrimeState { key: string; data?: CrimeRoutingInput; images: CrimeImage[]; error: string; busy: boolean }
export function useCrimeRouting(network: WalkingNetwork | undefined, from: Point | undefined, to: Point | undefined, enabled: boolean) {
  const line=useMemo(()=>{
    if(!enabled||!network||!from||!to)return undefined
    const path=findWalkingPath(network,from,to)
    return path&&path.meters>.5?path.line:undefined
  },[network,from,to,enabled])
  const key=line?JSON.stringify([from,to,line]):''
  const [state,setState]=useState<CrimeState>({key:'',images:[],error:'',busy:false})
  useEffect(()=>{
    if(!enabled||!key||!line) {setState({key:'',images:[],error:'',busy:false});return}
    const controller=new AbortController()
    setState({key,images:[],error:'',busy:true})
    async function load() {
      try {
        const plan=planCrimeTiles(line,wansanBounds),results=[]
        // Limit concurrent official requests. A failed tile invalidates the
        // whole routing input; an unqueried area is never assumed unmarked.
        const concurrency=crimeMapSettings.maxConcurrentRequests
        for(let i=0;i<plan.length;i+=concurrency) {
          if(controller.signal.aborted)return
          results.push(...await Promise.all(plan.slice(i,i+concurrency).map(async tile=>{
            const image=await getCrimeImage(tile.bounds,tile.width,tile.height,controller.signal)
            if(image.naturalWidth!==tile.width||image.naturalHeight!==tile.height)throw new Error('invalid_crime_image')
            const canvas=document.createElement('canvas');canvas.width=tile.width;canvas.height=tile.height
            const ctx=canvas.getContext('2d')!;ctx.drawImage(image,0,0)
            return {raster:{...tile,mask:crimeMask(ctx.getImageData(0,0,tile.width,tile.height).data,tile.width,tile.height)},image:{image,bounds:tile.bounds}}
          })))
        }
        if(!controller.signal.aborted)setState({key,data:{tiles:results.map(r=>r.raster)},images:results.map(r=>r.image),busy:false,error:''})
      }catch {
        if(!controller.signal.aborted)setState({key,images:[],busy:false,error:'공식 지도를 확인하지 못해 표시구간 우회 추천을 계산하지 않았습니다. 레이어를 다시 켜서 재시도해 주세요.'})
      }
    }
    load()
    return()=>controller.abort()
  },[enabled,key,line])
  if(!enabled||!key)return {data:undefined,images:[],busy:false,error:'',status:'출발·도착과 경로를 정하면 공식 표시구간을 확인합니다.'}
  if(state.key!==key)return {data:undefined,images:[],busy:true,error:'',status:'경로 주변 공식 표시구간을 확인하고 있습니다.'}
  return {...state,status:state.busy?'경로 주변 공식 표시구간을 확인하고 있습니다.':state.error||'경찰청·생활안전지도 원본 중 선택 경로 안쪽만 표시합니다. 표시 겹침은 이미지 기반 추정이며, 미표시 구간의 안전을 뜻하지 않습니다.'}
}
