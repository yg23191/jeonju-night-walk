import { ChipButton } from './ChipControls.tsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { hasKakaoKey, loadKakaoMap } from '../lib/kakao.ts'
import type { MapInstance } from '../lib/kakao.ts'
import type { Point } from '../lib/gis.ts'
import { fromOffset } from '../lib/gis.ts'
import type { LitRoute } from '../lib/illumination.ts'
import type { ModelLamp } from '../lib/illumination.ts'
import { lampsOnRoute, lightingDefaults } from '../lib/illumination.ts'
import { wansanBounds } from '../lib/wansan.ts'
import type { SegmentAggregate } from '../lib/segmentReports.ts'
import type { RoadGraph, RoadPart } from '../lib/roadGraph.ts'
import type { SurveyData } from '../lib/surveyLighting.ts'
import { clipSurveyLine } from '../lib/routeGeometry.ts'
import type { CrimeImage } from '../lib/crimeRouting.ts'

interface Props {
  from?: Point; to?: Point; routes: {id:string;label:string;route:LitRoute}[]; selected: string; threshold:number
  onRoute:(id:string)=>void; onPoint:(point:Point)=>void
  graph?: RoadGraph; draft:RoadPart[]; manual:boolean; aggregates:SegmentAggregate[]; selectedRow?:string; onRow:(id:string)=>void
  location?:Point; heading?:number; heat:(points:Point[],lampIds:string[])=>Promise<(number|null)[]>; heatReady:boolean; crime?:CrimeImage[]
  points:{point:Point;count:number}[]; survey:SurveyData; showSurvey:boolean; focus?:Point[]; officer:boolean
  lamps:ModelLamp[]; showLamps:boolean
  sidebar:ReactNode; thresholdControl:ReactNode; layerControls:ReactNode
  sidebarOpen:boolean; onSidebarToggle:()=>void
  reportOpen:boolean; onReport:()=>void
}
export function NightMap(props:Props) {
  const container=useRef<HTMLDivElement>(null),[instance,setInstance]=useState<MapInstance>(),[viewport,setViewport]=useState({width:1000,height:680}),[version,setVersion]=useState(0)
  const [error,setError]=useState(''),[heatImage,setHeatImage]=useState<{url:string;route:LitRoute;version:number;heat:Props['heat']}>()
  const pointHandler=useRef(props.onPoint);pointHandler.current=props.onPoint
  const crimeImages=useMemo(()=>{
    return (props.crime??[]).map(tile=>{
      const canvas=document.createElement('canvas');canvas.width=tile.image.naturalWidth;canvas.height=tile.image.naturalHeight
      canvas.getContext('2d')!.drawImage(tile.image,0,0);return{bounds:tile.bounds,href:canvas.toDataURL()}
    })
  },[props.crime])
  useEffect(()=>{
    if(!hasKakaoKey) {setError('카카오 지도 키가 필요합니다. .env.local의 VITE_KAKAO_MAP_JS_KEY와 허용 도메인을 설정해 주세요.');return}
    let active=true,cleanup=()=>{}
    loadKakaoMap().then(maps=>{
      if(!active||!container.current) return
      const map=new maps.Map(container.current,{center:new maps.LatLng(35.811,127.137),level:props.officer?7:5})
      const state={maps,map},click=(e:{latLng:{getLng:()=>number;getLat:()=>number}})=>pointHandler.current([e.latLng.getLng(),e.latLng.getLat()])
      if(props.officer){const bounds=new maps.LatLngBounds();bounds.extend(new maps.LatLng(wansanBounds[1],wansanBounds[0]));bounds.extend(new maps.LatLng(wansanBounds[3],wansanBounds[2]));map.setBounds(bounds,30)}
      const update=()=>setVersion(v=>v+1)
      maps.event.addListener(map,'click',click);maps.event.addListener(map,'bounds_changed',update)
      const resize=()=>{const center=map.getCenter();map.relayout();map.setCenter(center);setViewport({width:container.current!.clientWidth,height:container.current!.clientHeight});update()}
      const observer=new ResizeObserver(resize);observer.observe(container.current);resize()
      setInstance(state)
      cleanup=()=>{observer.disconnect();maps.event.removeListener(map,'click',click);maps.event.removeListener(map,'bounds_changed',update)}
    }).catch(()=>{if(active)setError('카카오 지도를 불러오지 못했습니다. 키·허용 도메인과 인터넷 연결을 확인해 주세요.')})
    return ()=>{active=false;cleanup()}
  },[])
  const selectedRoute=props.from&&props.to?props.routes.find(r=>r.id===props.selected)?.route:undefined
  const routeLamps=useMemo(()=>lampsOnRoute(selectedRoute?.line,props.lamps,props.graph),[selectedRoute,props.lamps,props.graph])
  const glowingLampIds=useMemo(()=>routeLamps.filter(lamp=>!lamp.off).map(lamp=>lamp.id),[routeLamps])
  const focusLine=props.focus ?? selectedRoute?.line
  useEffect(()=>{
    if(!instance||!focusLine?.length)return
    const bounds=new instance.maps.LatLngBounds()
    for(const p of [...focusLine,...(props.from?[props.from]:[]),...(props.to?[props.to]:[])])bounds.extend(new instance.maps.LatLng(p[1],p[0]))
    // Keep endpoints clear of the compact floating lux control and map buttons.
    if(props.thresholdControl)instance.map.setBounds(bounds,90,40,80,40)
    else instance.map.setBounds(bounds,60)
  },[instance,focusLine,viewport.width,viewport.height,Boolean(props.thresholdControl)])
  useEffect(()=>{
    if(!instance||!props.location)return
    instance.map.setCenter(new instance.maps.LatLng(props.location[1],props.location[0]));instance.map.setLevel(3)
  },[instance,props.location])
  useEffect(()=>{
    if(!instance||!props.heatReady||!selectedRoute||!glowingLampIds.length) {setHeatImage(undefined);return}
    let active=true
    setHeatImage(undefined)
    const timer=setTimeout(()=>{
      const step=24,cols=Math.ceil(viewport.width/step)+1,rows=Math.ceil(viewport.height/step)+1,projection=instance.map.getProjection(),points:Point[]=[]
      for(let y=0;y<rows;y++)for(let x=0;x<cols;x++) {
        const p=projection.coordsFromContainerPoint(new instance.maps.Point(x*step,y*step));points.push([p.getLng(),p.getLat()])
      }
      props.heat(points,glowingLampIds).then(values=>{
        if(!active)return
        const canvas=document.createElement('canvas');canvas.width=cols;canvas.height=rows
        const context=canvas.getContext('2d')!,image=context.createImageData(cols,rows)
        values.forEach((value,i)=>{image.data[i*4]=255;image.data[i*4+1]=211;image.data[i*4+2]=104;image.data[i*4+3]=value===null?0:Math.round(Math.min(.8,Math.sqrt(value/12)*.65)*255)})
        context.putImageData(image,0,0);setHeatImage({url:canvas.toDataURL(),route:selectedRoute,version,heat:props.heat})
      }).catch(()=>{})
    },250)
    return ()=>{active=false;clearTimeout(timer)}
  },[instance,version,viewport.width,viewport.height,props.heat,props.heatReady,selectedRoute,glowingLampIds])
  const project=(point:Point):[number,number]=>{
    const p=instance!.map.getProjection().containerPointFromCoords(new instance!.maps.LatLng(point[1],point[0]));return[p.x,p.y]
  }
  const line=(points:readonly Point[])=>points.map(p=>project(p).join(',')).join(' ')
  const visible=(point:Point)=>{const[x,y]=project(point);return x>=-30&&x<=viewport.width+30&&y>=-30&&y<=viewport.height+30}
  const surveyLines=selectedRoute&&props.showSurvey?props.survey.roads.flatMap(road=>clipSurveyLine(selectedRoute.line,road.line).map(part=>({road,line:part}))):[]
  const crimeWidth=instance&&selectedRoute?(()=>{const point=selectedRoute.line[Math.floor(selectedRoute.line.length/2)],[x,y]=project(point),[a,b]=project(fromOffset(point,4,0));return Math.max(5,Math.min(18,Math.hypot(a-x,b-y)*2))})():5
  return <div className="night-map night-map-with-controls" aria-label="완산구 카카오 야간 보행 지도">
    <div className="night-map-toolbar">
      <ChipButton className="night-sidebar-toggle" aria-label={props.sidebarOpen?'지도 패널 접기':'지도 패널 열기'} aria-controls="walk-map-sidebar" aria-expanded={props.sidebarOpen} onClick={props.onSidebarToggle}>{props.reportOpen?'제보 편집':'출발·도착'}<span aria-hidden="true">{props.sidebarOpen?'⌄':'⌃'}</span></ChipButton>
      <div className="night-map-caption">JEONJU <span>완산구 · 카카오 지도</span></div>
      {instance&&<ChipButton className="night-full-area" onClick={()=>{const bounds=new instance.maps.LatLngBounds();bounds.extend(new instance.maps.LatLng(wansanBounds[1],wansanBounds[0]));bounds.extend(new instance.maps.LatLng(wansanBounds[3],wansanBounds[2]));instance.map.setBounds(bounds,30)}}>완산구 전체 보기</ChipButton>}
    </div>
    <div className="night-map-stage">
    <div className={'night-map-sidebar'+(props.sidebarOpen?' is-open':'')} id="walk-map-sidebar">{props.sidebar}</div>
    <div className="night-map-surface">
    <div className="night-map-canvas">
    <div className="night-basemap" ref={container}/>
    {instance&&<svg className="night-overlay" viewBox={`0 0 ${viewport.width} ${viewport.height}`} aria-label="경로·조명·제보 오버레이">
      <defs><mask id="night-dim-mask"><rect width="100%" height="100%" fill="white"/>{selectedRoute&&<polyline points={line(selectedRoute.line)} fill="none" stroke="#a0a0a0" strokeWidth="16" strokeLinecap="round"/>}<rect y={viewport.height-24} width="100%" height="24" fill="black"/></mask>
        <mask id="night-crime-route-mask"><rect width="100%" height="100%" fill="black"/>{selectedRoute&&<polyline points={line(selectedRoute.line)} fill="none" stroke="white" strokeWidth={crimeWidth} strokeLinecap="round" strokeLinejoin="round"/>}</mask>
      </defs>
      <rect className="night-dimmer" width="100%" height="100%" fill="#03142d" opacity={selectedRoute?'.76':'.64'} mask="url(#night-dim-mask)"/>
      {selectedRoute&&crimeImages.length>0&&<g className="night-crime-overlay" mask="url(#night-crime-route-mask)">{crimeImages.map(({bounds,href},i)=>{const[w,s,e,n]=bounds,[x,y]=project([w,n]),[right,bottom]=project([e,s]);return <image key={i} href={href} x={x} y={y} width={right-x} height={bottom-y}/>})}</g>}
      {selectedRoute&&heatImage?.route===selectedRoute&&heatImage.version===version&&heatImage.heat===props.heat&&<image className="night-light-glow" href={heatImage.url} x="-12" y="-12" width={Math.ceil(viewport.width/24)*24+24} height={Math.ceil(viewport.height/24)*24+24} preserveAspectRatio="none"/>}
      {props.manual&&props.graph?.edges.filter(e=>visible(e.line[0])||visible(e.line[1])).map(e=><polyline className="manual-road" key={e.id} points={line(e.line)} fill="none" stroke="#aac0d4" strokeOpacity=".55" strokeWidth="2"/>)}
      {props.aggregates.filter(r=>visible(r.line[0])||visible(r.line[1])).map(row=><g className="map-hit" role="button" tabIndex={0} key={row.id} aria-label={`${row.rank}위 ${row.name} ${row.count}회 제보`} onClick={()=>props.onRow(row.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();props.onRow(row.id)}}}>
        <polyline points={line(row.line)} fill="none" stroke={row.id===props.selectedRow?'#fff1df':'#ff586b'} strokeWidth={row.id===props.selectedRow?7:3+Math.min(6,row.count)} strokeOpacity={Math.min(.95,.3+row.count*.12)}/><polyline points={line(row.line)} fill="none" stroke="transparent" strokeWidth="16"/>
      </g>)}
      {props.routes.filter(r=>r.id!==props.selected).map(r=><g className="map-hit alternate-route" role="button" tabIndex={0} key={r.id} aria-label={`${r.label}로 전환`} onClick={()=>props.onRoute(r.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();props.onRoute(r.id)}}}><polyline points={line(r.route.line)} fill="none" stroke="#89d4ce" strokeWidth="1.5" strokeDasharray="5 6"/><polyline points={line(r.route.line)} fill="none" stroke="transparent" strokeWidth="14"/></g>)}
      {selectedRoute&&<polyline className="active-night-route" points={line(selectedRoute.line)} fill="none" stroke="#6be0cb" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>}
      {surveyLines.map(({road,line:part},i)=><polyline key={`${road.id}-${i}`} points={line(part)} fill="none" stroke="#c1eeed" strokeWidth="5" strokeOpacity=".55"><title>{road.name} · {props.survey.date} 현장 조사</title></polyline>)}
      {selectedRoute?.samples.filter(s=>s.lux!==null&&s.lux<props.threshold).map((sample,i)=>{const[x,y]=project(sample.point);return <circle className="low-lux-point map-sample" key={i} cx={x} cy={y} r="2.3" fill="#ff596e" onClick={()=>props.onPoint(sample.point)}><title>{sample.lux!.toFixed(2)} lx · {sample.kind==='measured'?'실측':'추정'}{sample.measuredAt?` · ${sample.measuredAt}`:''}{sample.source?` · ${sample.source}`:''}</title></circle>})}
      {selectedRoute?.samples.filter(s=>s.lux===null).map((sample,i)=>{const[x,y]=project(sample.point);return <circle className="map-sample" key={i} cx={x} cy={y} r="1.8" fill="none" stroke="#98a8ba" strokeWidth="1" onClick={()=>props.onPoint(sample.point)}><title>자료 부족</title></circle>})}
      {props.showLamps&&(props.officer?props.lamps:routeLamps).filter(l=>visible(l.point)).map(l=>{const[x,y]=project(l.point);return <circle className="map-sample route-lamp" key={l.id} data-lamp-id={l.id} data-off={Boolean(l.off)} cx={x} cy={y} r={l.off?3:2.8} fill={l.off?'#ff8a8a':'#ffe09c'} stroke="#2a2832" strokeWidth="1" onClick={()=>props.onPoint(l.point)}><title>{l.source} · {l.off?'조사 당시 소등':l.underLux!==undefined?`등 아래 실측 ${l.underLux} lx`:`좌표 자료 · 광도 ${lightingDefaults.intensity} cd, 높이 ${lightingDefaults.height} m 가정 · 현재 상태 미확인`}</title></circle>})}
      {props.points.filter(p=>visible(p.point)).map((report,i)=>{const[x,y]=project(report.point);return <g key={i}><circle cx={x} cy={y} r="6" fill="none" stroke="#cd98f0" strokeWidth="2"/><title>기존 점 제보 {report.count}회 · 20 m 좌표 격자 · 기간 미상</title></g>})}
      {props.graph&&props.draft.map((part,i)=><polyline className="draft-report-part" key={i} points={line(props.graph!.line(part))} fill="none" stroke="#ff5b71" strokeWidth="9" strokeOpacity=".5" strokeLinecap="round"/>)}
      {([['출발',props.from],['도착',props.to]] as const).map(([label,point])=>{if(!point)return null;const[x,y]=project(point);return <g className="night-endpoint" key={label} transform={`translate(${x} ${y})`}><circle r="14" fill="#0c2834" stroke="#6be0cb" strokeWidth="2"/><text textAnchor="middle" dominantBaseline="central" fill="#d2fff3" fontSize="10">{label}</text></g>})}
      {props.location&&(()=>{const[x,y]=project(props.location!);return <g transform={`translate(${x} ${y})`}><circle r="16" fill="#459bff" fillOpacity=".18"/><circle r="6" fill="#3e9aff" stroke="white" strokeWidth="2"/>{props.heading!==undefined&&<path className="device-heading" d="M0 -34 L-8 -18 L0 -22 L8 -18 Z" fill="#75b7ff" transform={`rotate(${props.heading})`}/>}<title>현재 위치{props.heading===undefined?' · 방향 정보 없음':` · 방향 ${Math.round(props.heading)}도`}</title></g>})()}
    </svg>}
    {instance&&<div className="night-zoom"><ChipButton aria-label="지도 확대" onClick={()=>instance.map.setLevel(instance.map.getLevel()-1)}>+</ChipButton><ChipButton aria-label="지도 축소" onClick={()=>instance.map.setLevel(instance.map.getLevel()+1)}>−</ChipButton></div>}
    <ChipButton className="night-report-trigger" aria-label="어두운 길 제보 열기" aria-controls="walk-report" aria-expanded={props.reportOpen} title="어두운 길 제보" onClick={props.onReport}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 18v-5a6 6 0 0 1 12 0v5M4 18h16v3H4zM12 2v2M4 5l2 2M20 5l-2 2M1 12h2M21 12h2"/><path d="M9 13a3 3 0 0 1 3-3"/></svg></ChipButton>
    {props.thresholdControl&&<div className="night-map-threshold">{props.thresholdControl}</div>}
    {!instance&&<div className="night-map-error" role="status">{error||'카카오 실제 지도 불러오는 중…'}</div>}
    </div>
    <div className="night-map-layerbar" role="group" aria-label="지도 레이어 선택">{props.layerControls}</div>
    </div>
    </div>
    <span className="night-map-footnote">{!props.showLamps?'조명 위치 표시가 꺼져 있습니다.':props.officer?'현재 화면의 조명 좌표를 표시합니다. 노란빛은 선택 경로의 조도 추정입니다.':selectedRoute?'선택 경로에 포함된 조명만 표시합니다.':'출발·도착점을 정하면 경로에 포함된 조명만 표시합니다.'}</span>
  </div>
}
