import { useEffect, useState, type ReactNode } from 'react'
import { ChipButton } from './ChipControls.tsx'
import type { Point } from '../lib/gis.ts'
import type { Place } from '../lib/locationData.ts'
import { luxThreshold } from '../lib/settings.ts'

export interface Endpoint { point:Point; name:string }
interface EndpointProps {
  from?:Endpoint; to?:Endpoint; picking:'from'|'to'; search:string; matches:Place[]; ready:boolean
  onPicking:(end:'from'|'to')=>void; onSearch:(text:string)=>void; onPlace:(point:Point,name:string)=>void
  onExample:()=>void; onSwap:()=>void; onReset:()=>void; children?:ReactNode
}
export function EndpointPanel({from,to,picking,search,matches,ready,onPicking,onSearch,onPlace,onExample,onSwap,onReset,children}:EndpointProps) {
  return <section className="night-card endpoint-panel" id="walk-endpoints"><div className="section-title"><h2>출발과 도착</h2><ChipButton className="text-button" disabled={!ready} onClick={onExample}>예시 경로</ChipButton></div>
          {(['from','to'] as const).map(end=><ChipButton className={'endpoint-choice '+(picking===end?'chosen':'')} key={end} onClick={()=>onPicking(end)}><span>{end==='from'?'출발':'도착'}</span><strong>{(end==='from'?from:to)?.name||'지도에서 선택 또는 장소 검색'}</strong></ChipButton>)}
          <label className="night-search">{picking==='from'?'출발':'도착'} 장소명 검색<input type="search" value={search} onChange={e=>onSearch(e.target.value)} placeholder="장소명, 조사 골목명…"/></label>
          {search.trim()&&<div className="place-results" role="list">{matches.length?matches.map(([name,,point],i)=><ChipButton key={i} onClick={()=>onPlace(point,name)}>{name}</ChipButton>):<p>등록된 완산구 장소·조사 구간에 검색 결과가 없습니다. 지도를 직접 선택해 주세요.</p>}</div>}
          <div className="inline-actions"><ChipButton onClick={onSwap}>출발·도착 바꾸기</ChipButton><ChipButton onClick={onReset}>경로 초기화</ChipButton></div>
          {children}
        </section>
}

const thresholdKeys=new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'])

export function ThresholdControl({threshold,officer,onChange}:{threshold:number;officer:boolean;onChange:(value:number)=>void}) {
  const [interacting,setInteracting]=useState(false)
  const [draft,setDraft]=useState(String(threshold))
  useEffect(()=>{setDraft(String(threshold))},[threshold,officer])

  if(officer)return <section className="night-card threshold-panel threshold-panel--input">
    <input className="lux-input" type="number" aria-label="조도 임계값 lx" title="조도 임계값" min={luxThreshold.min} max={luxThreshold.max} step={luxThreshold.step} value={draft}
      onChange={e=>{
        setDraft(e.target.value)
        if(e.target.value!==''&&e.target.validity.valid)onChange(e.target.valueAsNumber)
      }}
      onBlur={()=>setDraft(String(threshold))}
      onKeyDown={e=>{
        if(e.key==='Escape')setDraft(String(threshold))
        if(e.key==='Enter'||e.key==='Escape')e.currentTarget.blur()
      }}/>
    <span aria-hidden="true">lx</span>
  </section>

  return <section className={'night-card threshold-panel'+(interacting?' is-adjusting':'')}>
    <div className="section-title"><h2>조도 임계값</h2><output className="threshold-value" aria-hidden="true">{threshold.toFixed(1)} <small>lx</small></output></div>
    <input className="lux-slider" type="range" aria-label="조도 임계값 lx" min={luxThreshold.min} max={luxThreshold.max} step={luxThreshold.step} value={threshold}
      onChange={e=>onChange(Number(e.target.value))}
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);setInteracting(true)}}
      onPointerUp={()=>setInteracting(false)} onPointerCancel={()=>setInteracting(false)} onLostPointerCapture={()=>setInteracting(false)}
      onKeyDown={e=>{if(thresholdKeys.has(e.key))setInteracting(true)}}
      onKeyUp={e=>{if(thresholdKeys.has(e.key))setInteracting(false)}} onBlur={()=>setInteracting(false)}/>
  </section>
}
