import type { ReactNode } from 'react'
import { ChipButton } from './ChipControls.tsx'
import type { Point } from '../lib/gis.ts'
import type { Place } from '../lib/locationData.ts'

export interface Endpoint { point:Point; name:string }
interface EndpointProps {
  from?:Endpoint; to?:Endpoint; picking:'from'|'to'; search:string; matches:Place[]; ready:boolean
  onPicking:(end:'from'|'to')=>void; onSearch:(text:string)=>void; onPlace:(point:Point,name:string)=>void
  onExample:()=>void; onSwap:()=>void; onReset:()=>void; children?:ReactNode
}
export function EndpointPanel({from,to,picking,search,matches,ready,onPicking,onSearch,onPlace,onExample,onSwap,onReset,children}:EndpointProps) {
  return <section className="night-card endpoint-panel" id="walk-endpoints"><div className="section-title"><h2>출발과 도착</h2><ChipButton className="text-button" disabled={!ready} onClick={onExample}>예시 경로</ChipButton></div>
          {(['from','to'] as const).map(end=><ChipButton className={'endpoint-choice '+(picking===end?'chosen':'')} key={end} onClick={()=>onPicking(end)}><span>{end==='from'?'출발':'도착'}</span><strong>{(end==='from'?from:to)?.name||'지도에서 선택 또는 장소 검색'}</strong></ChipButton>)}
          <label className="night-search">{picking==='from'?'출발':'도착'} 장소명 검색<input type="search" value={search} onChange={e=>onSearch(e.target.value)} placeholder="전주시청, 학교, 공원…"/></label>
          {search.trim()&&<div className="place-results" role="list">{matches.length?matches.map(([name,,point],i)=><ChipButton key={i} onClick={()=>onPlace(point,name)}>{name}</ChipButton>):<p>완산구 장소 자료에 검색 결과가 없습니다. 지도를 직접 선택해 주세요.</p>}</div>}
          <div className="inline-actions"><ChipButton onClick={onSwap}>출발·도착 바꾸기</ChipButton><ChipButton onClick={onReset}>경로 초기화</ChipButton></div>
          {children}
        </section>
}

export function ThresholdControl({threshold,onChange}:{threshold:number;onChange:(value:number)=>void}) {
  return <section className="night-card threshold-panel"><div className="section-title"><h2>조도 임계값</h2><strong className="threshold-value">{threshold.toFixed(1)} <small>lx</small></strong></div><input className="lux-slider" type="range" aria-label="조도 임계값 lx" min="0.5" max="20" step="0.5" value={threshold} onChange={e=>onChange(Number(e.target.value))}/><div className="slider-labels"><span>0.5 lx</span><span>기본 5 lx</span><span>20 lx</span></div></section>
}
