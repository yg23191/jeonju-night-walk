import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Point } from './gis.ts'
import { distance } from './gis.ts'
import { readLocationData } from './locationData.ts'
import type { Building, Place } from './locationData.ts'
import { inWansan } from './wansan.ts'
import { findWalkingPath } from './walkingNetwork.ts'
import type { WalkingNetwork } from './walkingNetwork.ts'
import { RoadGraph, forwardAlley, trimParts, NETWORK_VERSION } from './roadGraph.ts'
import type { RoadPart } from './roadGraph.ts'
import { actionTypes, recentQuery, reasonLabels, reviewStates, rankingCsv, rankingGeoJson } from './segmentReports.ts'
import type { AggregateQuery, ReportReason, ReviewRecord, SegmentAggregate, SegmentReport } from './segmentReports.ts'
import { getMine, getRankings, getReviews, segmentRequest } from './segmentClient.ts'
import type { RankingSnapshot } from './segmentClient.ts'
import { fetchOfficialLamps } from './communityClient.ts'
import { useDarkReports } from './useDarkReports.ts'
import { useFieldMeasurements } from './useFieldMeasurements.ts'
import { useCrimeMap } from './useCrimeMap.ts'
import { FieldPanel } from './FieldPanel.tsx'
import type { FieldSite } from './fieldMeasurements.ts'
import type { MapInstance } from './LocationLayer.tsx'
import { useLighting } from './useLighting.ts'
import { lightingDefaults } from './illumination.ts'
import type { LightingInput, ModelLamp } from './illumination.ts'
import { useDeviceLocation } from './useDeviceLocation.ts'
import { NightMap } from './NightMap.tsx'
import { validateSurvey } from './surveyLighting.ts'
import surveyJson from './yongmeori-survey.json'
import { pointToLineDistance } from './audienceModel.ts'
import './night.css'

const survey=validateSurvey(surveyJson)
const fmt=(value:number)=>Math.round(value).toLocaleString('ko-KR')
const dateLabel=(value:string)=>value?new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'자료 미확인'
const toInput=(value:string)=>value?new Date(Date.parse(value)+9*3600000).toISOString().slice(0,16):''
function download(name:string,text:string,type:string) {const url=URL.createObjectURL(new Blob([text],{type})),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
const errorText=(e:unknown)=>{
  const code=e instanceof Error?e.message:''
  return ({officer_required:'담당자 로그인이 필요합니다.',login_failed:'계정 또는 비밀번호를 확인해 주세요.',review_conflict:'다른 담당자가 먼저 수정했습니다. 새로고침 후 다시 확인해 주세요.',too_many_reports:'요청이 많습니다. 잠시 후 다시 시도해 주세요.',login_rate_limited:'로그인 시도가 많습니다. 15분 뒤 다시 시도해 주세요.',report_owner_required:'이 브라우저에서 등록한 제보만 수정·삭제할 수 있습니다.'} as Record<string,string>)[code]||'요청을 완료하지 못했습니다. 공유 서버 연결과 입력값을 확인해 주세요.'
}

export function NightWalkApp() {
  const [role,setRole]=useState<'child'|'public'>()
  if(!role)return <div className="night-app"><header className="night-header"><b>☾ 전주 밤길</b><span>완산구 야간 보행 지도</span></header><main className="night-welcome"><p className="night-eyebrow">함께 살피는 밤길</p><h1>오늘은 어떤 길을<br/>살펴볼까요?</h1><p>실제 지도에서 길을 찾고, 눈앞의 어두운 골목을 기록합니다.</p><div className="night-role-choices"><button onClick={()=>setRole('child')}><small>민간 · 어린이와 보호자</small><strong>귀갓길 찾기 ↗</strong><span>거리와 밝기를 비교하고 어두운 길을 제보해요.</span></button><button onClick={()=>setRole('public')}><small>공공 · 현장 담당자</small><strong>우선 검토 지도 ↗</strong><span>주민 제보를 모아 현장 확인과 조치를 기록합니다.</span></button></div><p className="night-muted">현장 기록과 모델 추정을 구분합니다. 현재 점등 상태와 통행 안전을 보장하지 않습니다.</p></main></div>
  return <NightWorkspace key={role} officer={role==='public'} onBack={()=>setRole(undefined)}/>
}

function NightWorkspace({officer,onBack}:{officer:boolean;onBack:()=>void}) {
  const [network,setNetwork]=useState<WalkingNetwork>(),[places,setPlaces]=useState<Place[]>([]),[buildings,setBuildings]=useState<Building[]>([]),[lamps,setLamps]=useState<ModelLamp[]>([])
  const [loaded,setLoaded]=useState(false),[dataNotice,setDataNotice]=useState(''),[instance,setInstance]=useState<MapInstance>()
  const [from,setFrom]=useState<{point:Point;name:string}>(),[to,setTo]=useState<{point:Point;name:string}>(),[picking,setPicking]=useState<'from'|'to'>('from'),[search,setSearch]=useState('')
  const [threshold,setThreshold]=useState(5),[selectedRoute,setSelectedRoute]=useState('shortest'),[showSurvey,setShowSurvey]=useState(false),[showCrime,setShowCrime]=useState(false),[showPoints,setShowPoints]=useState(true)
  const [showLamps,setShowLamps]=useState(true)
  const [query,setQuery]=useState<AggregateQuery>(()=>recentQuery()),[period,setPeriod]=useState('30'),[snapshot,setSnapshot]=useState<RankingSnapshot>(),[selectedRow,setSelectedRow]=useState('')
  const [shared,setShared]=useState(false),[sharedNotice,setSharedNotice]=useState('공유 서버 연결 확인 중'),[reviews,setReviews]=useState<ReviewRecord[]>([])
  const [mine,setMine]=useState<Omit<SegmentReport,'client'>[]>([]),[notice,setNotice]=useState(''),[saving,setSaving]=useState(false)
  const [draft,setDraft]=useState<RoadPart[]>([]),[trim,setTrim]=useState<[number,number]>([0,0]),[reason,setReason]=useState<ReportReason>('dark'),[editingReport,setEditingReport]=useState<string>(),[manual,setManual]=useState(false),[manualStart,setManualStart]=useState<Point>()
  const submission=useRef<string>(undefined),mutationBusy=useRef(false)
  const refreshId=useRef(0)
  const [session,setSession]=useState<{token:string;username:string;expiresAt:string}>(),[loginName,setLoginName]=useState('reviewer'),[loginPassword,setLoginPassword]=useState('')
  const [pendingField,setPendingField]=useState<{point:Point;site?:FieldSite}>()
  const reports=useDarkReports(),field=useFieldMeasurements(),device=useDeviceLocation()
  const graph=useMemo(()=>network?new RoadGraph(network):undefined,[network])
  const crime=useCrimeMap(instance,showCrime,reports.safemap)
  const refresh=useCallback(async()=>{
    const id=++refreshId.current
    try {
      const [ranking,own,sharedReviews]=await Promise.all([getRankings(query),getMine(),getReviews()])
      if(id!==refreshId.current)return
      setSnapshot(ranking);setMine(own);setReviews(previous=>JSON.stringify(previous)===JSON.stringify(sharedReviews)?previous:sharedReviews);setShared(true);setSharedNotice('공유 서버 연결됨 · 30초마다 갱신')
    }catch{if(id===refreshId.current){setShared(false);setSharedNotice('공유 서버 미연결 · 구간 제보와 검토 저장을 사용할 수 없습니다.')}}
  },[query])
  useEffect(()=>{let active=true;const failures:string[]=[]
    Promise.all([
      readLocationData<WalkingNetwork>('wansan-walking.json').then(v=>{if(active)setNetwork(v)}).catch(()=>failures.push('보행망')),
      readLocationData<Place[]>('wansan-places.json').then(v=>{if(active)setPlaces(v.filter(p=>inWansan(p[2])))}).catch(()=>failures.push('장소 검색')),
      readLocationData<Building[]>('wansan-buildings.json').then(v=>{if(active)setBuildings(v)}).catch(()=>failures.push('건물 형태')),
      fetchOfficialLamps(new AbortController().signal,true).then(sources=>{if(active)setLamps(previous=>[...previous,...sources.flatMap(s=>(s.points??[]).map((point,i)=>({id:`${s.type}-${i}`,point,source:`전주시 ${s.type==='security'?'보안등':'가로등'} 좌표 · ${s.asOf||'기준일 미상'}`})))])}).catch(()=>failures.push('공식 조명 좌표')),
      readLocationData<Point[]>('wansan-registered-lights.json').then(points=>{if(active)setLamps(previous=>[...previous,...points.map((point,i)=>({id:`osm-${i}`,point,source:'OSM 등록 가로등 좌표 · 현재 상태 미확인'}))])}).catch(()=>failures.push('OSM 등록 조명'))
    ]).then(()=>{if(active){setLoaded(true);setDataNotice(failures.length?`${failures.join(', ')} 자료를 불러오지 못했습니다. 해당 자료는 미확인으로 처리합니다.`:'')}})
    return()=>{active=false}
  },[])
  useEffect(()=>{refresh();const interval=setInterval(()=>{if(!document.hidden)refresh()},30000);const focus=()=>{if(!document.hidden)refresh()};document.addEventListener('visibilitychange',focus);return()=>{clearInterval(interval);document.removeEventListener('visibilitychange',focus)}},[refresh])
  useEffect(()=>{if(session&&Date.parse(session.expiresAt)<=Date.now())setSession(undefined)},[snapshot,session])
  const input=useMemo<LightingInput|undefined>(()=>{
    if(!network||!loaded)return
    const reviewReadings=reviews.flatMap(review=>{
      if(review.lux===null||!review.measuredAt||!graph)return[]
      const [edgeId,binText,bucketText]=review.unitId.split(':'),edge=graph.byId.get(edgeId)
      if(!edge)return[]
      const start=Number(binText)*Number(bucketText),end=Math.min(edge.meters,start+Number(binText)),[a,b]=graph.line({edgeId,start,end})
      return [{point:[(a[0]+b[0])/2,(a[1]+b[1])/2] as Point,lux:review.lux,measuredAt:review.measuredAt,source:'담당자 확인 실측'}]
    })
    const activeSurvey=survey.lights.filter(l=>l.state!=='decorative'||l.underLux!==undefined)
    const official=lamps.filter(l=>!survey.lights.some(s=>distance(l.point,s.point)<4))
    return {network,buildings,lamps:[...official,...activeSurvey.map(l=>({id:l.id,point:l.point,underLux:l.underLux,off:l.state==='off',source:l.source}))],roads:survey.roads,roadsMeasuredAt:survey.date+'T12:00:00+09:00',
      readings:[...survey.readings.map(r=>({point:r.point,lux:r.lux,measuredAt:survey.date+'T12:00:00+09:00',source:r.source})),...field.sites.filter(s=>s.status!=='review').map(s=>({point:s.point,lux:s.median,measuredAt:s.measuredAt,source:'이 브라우저 현장 실측'})),...reviewReadings]}
  },[network,loaded,buildings,lamps,field.sites,reviews,graph])
  const lighting=useLighting(input,from?.point,to?.point,threshold)
  const routes=useMemo(()=>[
    ...(lighting.comparison?.shortest?[{id:'shortest',label:'최단 경로',route:lighting.comparison.shortest}]:[]),
    ...(lighting.comparison?.brighter?[{id:'brighter',label:'밝기 우선',route:lighting.comparison.brighter}]:[])
  ],[lighting.comparison])
  useEffect(()=>{
    if(lighting.comparison)setSelectedRoute(lighting.comparison.brighter?'brighter':'shortest')
  },[lighting.comparison])
  const activeParts=useMemo(()=>trimParts(draft,...trim),[draft,trim])
  const draftMeters=draft.reduce((sum,p)=>sum+p.end-p.start,0)
  const row=snapshot?.rows.find(r=>r.id===selectedRow)
  const focus=useMemo(()=>row?.line,[row])
  const matches=useMemo(()=>search.trim()?places.filter(([name])=>name.replaceAll(' ','').toLowerCase().includes(search.replaceAll(' ','').toLowerCase())).slice(0,12):[],[search,places])
  function beginDraft(parts:RoadPart[],id?:string) {setDraft(parts);setTrim([0,parts.reduce((sum,p)=>sum+p.end-p.start,0)]);setEditingReport(id);submission.current=id??crypto.randomUUID();setManual(false);setManualStart(undefined);setNotice('선택한 구간을 확인하고 시작·끝을 조절한 뒤 등록해 주세요.')}
  function cancelDraft(){setDraft([]);setManual(false);setManualStart(undefined);setEditingReport(undefined);submission.current=undefined}
  function choosePoint(point:Point) {
    if(!inWansan(point)){setNotice('완산구 경계 안쪽의 지점을 선택해 주세요.');return}
    if(manual&&graph&&network){
      const snap=graph.nearest(point,20)
      if(!snap){setNotice('보행로 가까이에서 구간을 선택해 주세요.');return}
      if(!manualStart){setManualStart(snap.point);setNotice('제보할 구간의 끝점을 선택해 주세요.');return}
      const route=findWalkingPath(network,manualStart,snap.point),parts=route&&graph.parts(route.line)
      if(!parts?.length||route!.meters>1000){setNotice('연결된 보행로에서 1 km 이내의 끝점을 선택해 주세요.');return}
      beginDraft(parts,editingReport);return
    }
    const name='지도에서 선택한 '+(picking==='from'?'출발지':'도착지')
    if(picking==='from'){setFrom({point,name});setPicking('to')}else setTo({point,name})
  }
  function reportAhead(){
    if(!graph||!device.location||device.heading===undefined||(device.accuracy??Infinity)>30){setManual(true);setManualStart(undefined);setNotice('위치·방향을 사용할 수 없어 직접 선택합니다. 지도에서 시작점과 끝점을 차례로 눌러 주세요.');return}
    const parts=forwardAlley(graph,device.location,device.heading)
    if(!parts){setManual(true);setManualStart(undefined);setNotice('앞쪽 골목을 하나로 특정하지 못했습니다. 지도에서 구간을 직접 선택해 주세요.');return}
    beginDraft(parts)
  }
  async function saveReport(){
    if(mutationBusy.current||!activeParts.length||!shared)return
    mutationBusy.current=true;setSaving(true)
    const id=submission.current??(submission.current=crypto.randomUUID())
    try {await segmentRequest(editingReport?'segments/'+editingReport:'segments',editingReport?'PATCH':'POST',{id,reason,parts:activeParts,networkVersion:NETWORK_VERSION});cancelDraft();setNotice('공유 지도에 등록했습니다. 동일 브라우저·동일 날짜의 겹치는 부분은 1회로 집계합니다.');await refresh()}
    catch(e){setNotice(errorText(e))}finally{mutationBusy.current=false;setSaving(false)}
  }
  async function deleteReport(id:string){if(mutationBusy.current)return;mutationBusy.current=true;setSaving(true);try{await segmentRequest('segments/'+id,'DELETE');await refresh();if(editingReport===id)cancelDraft();setNotice('제보를 삭제하고 집계를 갱신했습니다.')}catch(e){setNotice(errorText(e))}finally{mutationBusy.current=false;setSaving(false)}}
  function exportRanking(type:'csv'|'geojson'){if(!snapshot)return;const name=`wansan-${snapshot.query.from}-${snapshot.query.to}`;download(name+'.'+type,type==='csv'?rankingCsv(snapshot.rows,snapshot.query,snapshot.generatedAt):JSON.stringify(rankingGeoJson(snapshot.rows,snapshot.query,snapshot.generatedAt),null,2),type==='csv'?'text/csv;charset=utf-8':'application/geo+json')}
  const nearestSurvey=useMemo(()=>row?survey.roads.filter(road=>pointToLineDistance(row.line[0],road.line)<=5):[],[row])
  const nearbyReadings=useMemo(()=>row?survey.readings.filter(r=>pointToLineDistance(r.point,row.line)<=3):[],[row])
  const observedOff=useMemo(()=>row?survey.lights.filter(l=>l.state==='off'&&pointToLineDistance(l.point,row.line)<=5):[],[row])
  return <div className={'night-app '+(officer?'night-officer':'night-civil')}><header className="night-header"><b>☾ 전주 밤길 <small>완산구</small></b><div><span>{officer?'공공 · 현장 검토':'민간 · 귀갓길 안내'}</span><button onClick={onBack}>이용 목적 바꾸기 ↗</button></div></header>
    <main className="night-shell"><div className="night-title"><div><p className="night-eyebrow">{officer?'함께 기록하고, 순서대로 확인합니다':'오늘 밤, 조금 더 밝은 길로'}</p><h1>{officer?'주민 제보 기반 우선 검토 순위':'어디로 걸어갈까요?'}</h1><p>{officer?'제보 횟수 → 제보 날짜 수 → 최근 제보일 순 · 범죄 위험도 등급이 아닙니다.':'두 지점을 고르면 거리와 밝기를 함께 비교해요.'}</p></div><span className={'connection '+(shared?'connected':'')}>{sharedNotice}</span></div>
      {dataNotice&&<p className="night-notice" role="status">{dataNotice}</p>}
      <div className="night-grid"><aside className="night-controls">
        <section className="night-card"><div className="section-title"><h2>출발과 도착</h2><button className="text-button" disabled={!network} onClick={()=>{setFrom({point:[127.147983,35.824229],name:'전주시청'});setTo({point:[127.149739,35.815119],name:'경기전'})}}>예시 경로</button></div>
          {(['from','to'] as const).map(end=><button className={'endpoint-choice '+(picking===end?'chosen':'')} key={end} onClick={()=>setPicking(end)}><span>{end==='from'?'출발':'도착'}</span><strong>{(end==='from'?from:to)?.name||'지도에서 선택 또는 장소 검색'}</strong></button>)}
          <label className="night-search">{picking==='from'?'출발':'도착'} 장소명 검색<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="전주시청, 학교, 공원…"/></label>
          {search.trim()&&<div className="place-results" role="list">{matches.length?matches.map(([name,,point],i)=><button key={i} onClick={()=>{if(picking==='from'){setFrom({point,name});setPicking('to')}else setTo({point,name});setSearch('')}}>{name}</button>):<p>완산구 장소 자료에 검색 결과가 없습니다. 지도를 직접 선택해 주세요.</p>}</div>}
          <div className="inline-actions"><button onClick={()=>{setFrom(to);setTo(from)}}>출발·도착 바꾸기</button><button onClick={()=>{setFrom(undefined);setTo(undefined);setPicking('from')}}>경로 초기화</button></div>
        </section>
        <section className="night-card"><div className="section-title"><h2>조도 임계값</h2><strong className="threshold-value">{threshold.toFixed(1)} <small>lx</small></strong></div><input className="lux-slider" type="range" aria-label="조도 임계값 lx" min="0.5" max="20" step="0.5" value={threshold} onChange={e=>setThreshold(Number(e.target.value))}/><div className="slider-labels"><span>0.5 lx</span><span>기본 5 lx</span><span>20 lx</span></div><p className="night-muted">값을 바꾸면 경로를 다시 탐색해 밝기 우선 경로를 표시합니다. 유효한 대안이 없으면 최단 경로를 표시합니다. 임계값 미만은 빨간 점, 자료 부족은 별도로 구분합니다.</p></section>
        <section className="night-card route-comparison" aria-live="polite"><h2>두 경로 비교</h2>{lighting.busy?<p className="night-muted">조도와 보행 경로 계산 중…</p>:!lighting.ready?<p className="night-muted">{lighting.error||'보행망·실측·조명 모델을 준비합니다.'}</p>:!from||!to?<p className="night-muted">출발지와 도착지를 정해 주세요.</p>:lighting.error?<p className="night-notice">{lighting.error}</p>:<>{routes.map(({id,label,route})=><button className={'route-option '+(selectedRoute===id?'active':'')} key={id} onClick={()=>setSelectedRoute(id)} aria-pressed={selectedRoute===id}><strong>{label}<span>{fmt(route.meters)} m · 약 {route.minutes}분</span></strong><dl><div><dt>임계값 미만</dt><dd>{fmt(route.lowMeters)} m</dd></div><div><dt>자료 부족</dt><dd>{fmt(route.unknownMeters)} m</dd></div><div><dt>추가 이동</dt><dd>+{fmt(Math.max(0,route.meters-(lighting.comparison?.shortest?.meters??0)))} m</dd></div><div><dt>실측 적용</dt><dd>{fmt(route.measuredMeters)} m</dd></div></dl></button>)}{lighting.comparison?.message&&<p className="night-muted">{lighting.comparison.message}</p>}{lighting.comparison?.shortest&&<p className="night-muted">선택 위치와 보행망 간 오차: 출발 {fmt(lighting.comparison.shortest.startOffset)} m · 도착 {fmt(lighting.comparison.shortest.endOffset)} m. 소요 시간은 분당 70 m 기준입니다.</p>}</>}
        </section>
        <section className="night-card report-card"><h2>눈앞의 어두운 길 제보</h2><p className="night-muted">직선 골목부터 첫 모퉁이까지 선택하고 등록 전에 수정합니다.</p><button className="secondary-action" onClick={device.start}>내 위치·방향 사용</button>{device.notice&&<p className="night-muted">{device.notice}{device.accuracy!==undefined?` · 위치 오차 약 ${fmt(device.accuracy)} m`:''}</p>}<button className="primary-action" disabled={!graph} onClick={reportAhead}>앞쪽 길이 어두워요</button><button className="text-button" disabled={!graph} onClick={()=>{cancelDraft();setManual(true);setNotice('지도에서 제보 시작점과 끝점을 차례로 선택해 주세요.')}}>지도에서 구간 직접 선택</button>
          {manual&&<p className="night-notice">{manualStart?'끝점을 선택해 주세요.':'시작점을 선택해 주세요.'}</p>}
          {!!draft.length&&<div className="draft-editor"><p>선택 길이 <b>{fmt(trim[1]-trim[0])} m</b></p><label>시작점 {fmt(trim[0])} m<input type="range" aria-label="제보 시작점 m" min="0" max={draftMeters} step="0.5" value={trim[0]} onChange={e=>setTrim([Math.min(Number(e.target.value),trim[1]-.5),trim[1]])}/></label><label>끝점 {fmt(trim[1])} m<input type="range" aria-label="제보 끝점 m" min="0" max={draftMeters} step="0.5" value={trim[1]} onChange={e=>setTrim([trim[0],Math.max(trim[0]+.5,Number(e.target.value))])}/></label><label>제보 사유<select aria-label="제보 사유" value={reason} onChange={e=>setReason(e.target.value as ReportReason)}>{Object.entries(reasonLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><button className="primary-action" disabled={!shared||saving||!activeParts.length} onClick={saveReport}>{saving?'저장 중…':editingReport?'제보 수정 등록':'구간 제보 등록'}</button><button className="text-button" disabled={saving} onClick={cancelDraft}>취소</button></div>}
          <p className="night-muted">구간과 서버 등록 시각만 저장합니다. 현재 위치·휴대폰 방향은 저장하지 않습니다.</p>
          {!!mine.length&&<details><summary>이 브라우저의 구간 제보 {mine.length}건</summary>{mine.slice(0,20).map(report=><div className="own-report" key={report.id}><span>{dateLabel(report.createdAt)} · {reasonLabels[report.reason]}</span><button disabled={saving} onClick={()=>{setReason(report.reason);beginDraft(report.parts,report.id)}}>수정</button><button disabled={saving} onClick={()=>deleteReport(report.id)}>삭제</button></div>)}</details>}
        </section>
        {officer&&<section className="night-card"><h2>조회 기간·집계 기준</h2><label>기간<select aria-label="조회 기간" value={period} onChange={e=>{setPeriod(e.target.value);if(e.target.value!=='custom')setQuery({...recentQuery(Number(e.target.value)),binMeters:query.binMeters})}}><option value="7">최근 7일</option><option value="30">최근 30일</option><option value="90">최근 90일</option><option value="custom">직접 지정</option></select></label>{period==='custom'&&<div className="date-query"><label>시작일<input type="date" aria-label="조회 시작일" value={query.from} max={query.to} onChange={e=>{if(e.target.value)setQuery({...query,from:e.target.value})}}/></label><label>종료일<input type="date" aria-label="조회 종료일" value={query.to} min={query.from} onChange={e=>{if(e.target.value)setQuery({...query,to:e.target.value})}}/></label></div>}<label>기본 집계 길이<select aria-label="집계 길이 m" value={query.binMeters} onChange={e=>setQuery({...query,binMeters:Number(e.target.value)})}>{[5,10,20,50].map(n=><option value={n} key={n}>{n} m</option>)}</select></label><p className="night-muted">실제 겹침 끝점에서 더 나눠 집계합니다. 동일 브라우저·한국 날짜·도로 부분당 1회입니다.</p><div className="inline-actions"><button onClick={refresh}>새로고침</button><button disabled={!snapshot} onClick={()=>exportRanking('csv')}>CSV 내보내기</button><button disabled={!snapshot} onClick={()=>exportRanking('geojson')}>GeoJSON 내보내기</button></div><p className="night-muted">조회 {snapshot?.query.from||query.from} ~ {snapshot?.query.to||query.to} · 생성 {snapshot?dateLabel(snapshot.generatedAt):'—'}</p></section>}
        <details className="night-card"><summary>데이터·모델 가정</summary><p className="night-muted">실측 지점 3 m 이내를 우선 사용합니다. 조사 도로에 조도 범위만 있으면 해당 도로의 원본 최솟값을 보수적으로 적용합니다. 조명 좌표만 있는 시설은 광도 {lightingDefaults.intensity} cd·높이 {lightingDefaults.height} m·영향 반경 {lightingDefaults.radius} m를 가정합니다. 거리의 제곱과 입사각에 따라 감쇠하고 건물 차폐·보행로 모퉁이 뒤에서는 광원 기여 {lightingDefaults.cornerTransmission*100}%를 남깁니다. 별도 실측이 있으면 모델보다 실측을 우선합니다. 시설의 현재 점등·고장 상태가 미확인인 좌표는 추정용입니다.</p><p className="night-muted">경로 비용 = 거리 + 임계값 미만 거리 × 5 + 자료 부족 거리 × 6. 실측 {survey.date}, 공식 보안등 공개 좌표 2025-02-10 기준이며 위치·시점 오차가 있습니다. 로드뷰 유무는 밝기의 근거로 쓰지 않습니다.</p></details>
      </aside>
      <div className="night-map-column"><div className="night-layer-tools"><label><input type="checkbox" checked={showSurvey} onChange={e=>setShowSurvey(e.target.checked)}/>용머리 실측 구간</label><label><input type="checkbox" disabled={!routes.length} checked={showLamps} onChange={e=>setShowLamps(e.target.checked)}/>가로등·보안등 위치</label><label><input type="checkbox" checked={showPoints} onChange={e=>setShowPoints(e.target.checked)}/>기존 점 제보</label><label><input type="checkbox" checked={showCrime} disabled={!reports.safemap} onChange={e=>setShowCrime(e.target.checked)}/>공식 범죄주의구간{!reports.safemap?' · 서버 키 미설정':''}</label></div>
        <NightMap from={from?.point} to={to?.point} routes={routes} selected={selectedRoute} threshold={threshold} onRoute={setSelectedRoute} onPoint={choosePoint} onInstance={setInstance} graph={graph} draft={activeParts} manual={manual} aggregates={snapshot?.rows??[]} selectedRow={selectedRow} onRow={setSelectedRow} location={device.location} heading={device.heading} heat={lighting.heat} heatReady={lighting.ready} crime={crime.image} points={showPoints?reports.reports:[]} survey={survey} showSurvey={showSurvey} focus={focus} officer={officer} lamps={input?.lamps??[]} showLamps={showLamps}/>
        <div className="night-legend"><span><i className="legend-teal"/>선택 경로</span><span><i className="legend-dash"/>대체 경로</span><span><i className="legend-yellow"/>조명 추정</span><span><i className="legend-red"/>임계값 미만</span><span><i className="legend-unknown"/>자료 부족</span><span>실측 · 추정은 표본 설명에서 구분</span></div>
        <p className="night-muted">구간 제보: 도로 ID·실제 겹침 기반 {query.binMeters} m 단위 · 기존 점 제보: 약 20 m 좌표 격자, 등록 날짜 미상으로 기간 순위에 합산하지 않습니다.</p>{showCrime&&<p className="night-muted">{crime.status}</p>}
        {(notice||device.notice)&&<p className="night-notice" role="status">{notice||device.notice}</p>}
        {officer&&<section className="night-card ranking-panel"><div className="section-title"><h2>주민 제보 기반 우선 검토 순위</h2><span>{snapshot?.rows.length??0}개 부분 구간</span></div>{!shared?<p className="night-muted">{sharedNotice}</p>:!snapshot?.rows.length?<p className="night-muted">이 기간에 접수된 구간 제보가 없습니다.</p>:<div className="ranking-scroll"><table><thead><tr><th>순위·도로/공공장소</th><th>길이</th><th>제보</th><th>날짜 수</th><th>최근 제보</th></tr></thead><tbody>{snapshot.rows.map(item=><tr key={item.id} className={selectedRow===item.id?'selected':''}><td><button onClick={()=>setSelectedRow(item.id)}>{item.rank}. {item.name}<small>{item.review?.status||'미검토'}</small></button></td><td>{fmt(item.length)} m</td><td>{item.count}회</td><td>{item.days}일</td><td>{dateLabel(item.latest)}</td></tr>)}</tbody></table></div>}</section>}
        {row&&<section className="night-card report-detail"><div className="section-title"><h2>{row.rank}위 · {row.name}</h2><button className="text-button" onClick={()=>setSelectedRow('')}>닫기</button></div><p>{row.count}회 · {row.days}개 날짜 · {row.length.toFixed(1)} m · 최근 {dateLabel(row.latest)}</p><p className="night-muted">조회 {snapshot?.query.from} ~ {snapshot?.query.to} · 사유: 어두워요 {row.reasons.dark}, 불안해요 {row.reasons.uneasy}, 둘 다 {row.reasons.both}</p><p className="night-muted">실측: {row.review?.lux!==null&&row.review?.lux!==undefined?`${row.review.lux} lx · ${dateLabel(row.review.measuredAt)}`:nearbyReadings.length?`${nearbyReadings.map(r=>r.lux+' lx').join(', ')} · ${survey.date}`:nearestSurvey.some(r=>r.observedLux)?`${nearestSurvey.filter(r=>r.observedLux).map(r=>r.observedLux!.join('~')+' lx · 원본 조사 구간 범위').join(', ')} · ${survey.date}`:'자료 미확인'}</p><p className="night-muted">소등·고장 확인: {row.review?.lightStatus&&row.review.lightStatus!=='unknown'?`${{on:'점등 확인',off:'소등 관찰',broken:'고장 확인'}[row.review.lightStatus]} · ${dateLabel(row.review.confirmedAt)}`:observedOff.length?`조사 당시 소등 관찰 ${observedOff.length}곳 · ${survey.date} · 고장 여부 자료 미확인`:'자료 미확인'}</p><p className="night-muted">공식 범죄주의구간은 상단 레이어로 별도 확인합니다. 제보 순위에 합산하지 않습니다.</p>{officer&&<ReviewEditor key={row.unitId+':'+(row.review?.version??0)} row={row} session={session} onSaved={async()=>{setNotice('담당자 검토 기록을 저장했습니다.');await refresh()}} onError={e=>setNotice(errorText(e))}/>}</section>}
        {officer&&<section className="night-card officer-login"><h2>담당자 검토·조치</h2>{session?<><p>{session.username} 로그인 · {dateLabel(session.expiresAt)}까지</p><button className="secondary-action" onClick={async()=>{try{await segmentRequest('officer/logout','POST',{},session.token)}finally{setSession(undefined)}}}>로그아웃</button></>:<form onSubmit={async e=>{e.preventDefault();try{const value=await segmentRequest<{token:string;username:string;expiresAt:string}>('officer/login','POST',{username:loginName,password:loginPassword});setSession(value);setLoginPassword('');setNotice('담당자로 로그인했습니다. 지도나 순위에서 구간을 선택해 주세요.')}catch(error){setNotice(errorText(error))}}}><p className="night-muted">순위 열람은 공개이며 검토·조치 수정은 인증된 담당자만 가능합니다.</p><label>담당자 계정<input autoComplete="username" value={loginName} onChange={e=>setLoginName(e.target.value)}/></label><label>비밀번호<input type="password" autoComplete="current-password" value={loginPassword} onChange={e=>setLoginPassword(e.target.value)}/></label><button className="primary-action" disabled={!shared}>담당자 로그인</button></form>}</section>}
        {officer&&<details className="night-card field-records"><summary>용머리마을 현장 실측·CSV 관리</summary><p className="night-muted">이 브라우저에 저장된 검토 완료 실측은 조도 계산에 반영됩니다. 여러 기기에 공유할 실측과 시설 상태는 인증 후 구간 검토에 기록해 주세요.</p><FieldPanel field={field} active={false} locating={false} visible={true} coordinateOnly onVisible={()=>{}} pending={pendingField&&{...pendingField,label:pendingField.site?.siteName||'직접 지정한 측정 지점'}} onStart={()=>{}} onCancel={()=>setPendingField(undefined)} mapReady={false} onCoordinates={point=>setPendingField({point})} onSaved={()=>setPendingField(undefined)} onSite={site=>setPendingField({point:site.point,site})} titleFor={site=>site.siteName||site.id}/></details>}
      </div></div><footer className="night-footer">지도 © Kakao · 보행망 © OpenStreetMap contributors · 건물·장소 © Overture Maps 및 원자료 기여자 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">출처</a><span>휴대폰 위치·방향과 귀갓길 이동 이력은 서버에 저장하지 않습니다.</span></footer>
    </main></div>
}

function ReviewEditor({row,session,onSaved,onError}:{row:SegmentAggregate;session?:{token:string};onSaved:()=>Promise<void>;onError:(error:unknown)=>void}) {
  const [status,setStatus]=useState(row.review?.status??'미검토'),[action,setAction]=useState(row.review?.action??''),[note,setNote]=useState(row.review?.note??'')
  const [lux,setLux]=useState(row.review?.lux?.toString()??''),[measuredAt,setMeasuredAt]=useState(toInput(row.review?.measuredAt??'')),[lightStatus,setLightStatus]=useState(row.review?.lightStatus??'unknown'),[confirmedAt,setConfirmedAt]=useState(toInput(row.review?.confirmedAt??'')),[busy,setBusy]=useState(false)
  return <form className="review-editor" onSubmit={async e=>{e.preventDefault();if(!session||busy)return;setBusy(true);try{await segmentRequest('reviews','PUT',{unitId:row.unitId,status,action,note,lux:lux===''?null:Number(lux),measuredAt:measuredAt?measuredAt+':00+09:00':'',lightStatus,confirmedAt:confirmedAt?confirmedAt+':00+09:00':'',expectedVersion:row.review?.version??0},session.token);await onSaved()}catch(error){onError(error)}finally{setBusy(false)}}}>
    <p className="night-muted">검토는 같은 도로의 {row.unitId.split(':')[1]} m 집계 단위에 연결됩니다. 현재 상태: {row.review?.status||'미검토'}{row.review?` · ${row.review.officer} · ${dateLabel(row.review.updatedAt)}`:''}</p>
    <fieldset disabled={!session||busy}><label>검토 상태<select aria-label="검토 상태" value={status} onChange={e=>setStatus(e.target.value as typeof status)}>{reviewStates.map(s=><option key={s}>{s}</option>)}</select></label><label>조치 구분<select aria-label="조치 구분" value={action} onChange={e=>setAction(e.target.value)}><option value="">선택 안 함</option>{actionTypes.map(a=><option key={a}>{a}</option>)}</select></label><label>조치 내용<textarea maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/></label><div className="review-grid"><label>실측 조도 lx<input type="number" min="0" max="200000" step="0.01" value={lux} onChange={e=>setLux(e.target.value)}/></label><label>측정일시 · 한국 시간<input type="datetime-local" required={lux!==''} value={measuredAt} onChange={e=>setMeasuredAt(e.target.value)}/></label><label>시설 상태<select aria-label="시설 상태" value={lightStatus} onChange={e=>setLightStatus(e.target.value as typeof lightStatus)}><option value="unknown">자료 미확인</option><option value="on">점등 확인</option><option value="off">소등 관찰</option><option value="broken">고장 확인</option></select></label><label>확인일시 · 한국 시간<input type="datetime-local" required={lightStatus!=='unknown'} value={confirmedAt} onChange={e=>setConfirmedAt(e.target.value)}/></label></div><button className="primary-action" type="submit">{busy?'저장 중…':'검토·조치 저장'}</button></fieldset>{!session&&<p className="night-muted">담당자 로그인 후 수정할 수 있습니다.</p>}
  </form>
}
