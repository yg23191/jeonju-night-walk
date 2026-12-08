import { EndpointPanel, ThresholdControl } from './components/RouteControls.tsx'
import { communitySettings, luxThreshold, reportSettings } from './lib/settings.ts'
import type { Endpoint } from './components/RouteControls.tsx'
import { ReportPanel } from './components/ReportPanel.tsx'
import { ReviewEditor } from './components/ReviewEditor.tsx'
import { formatNumber as fmt, formatDate as dateLabel, download } from './lib/format.ts'
import { ChipButton, ChipCheckbox } from './components/ChipControls.tsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Point } from './lib/gis.ts'
import { distance } from './lib/gis.ts'
import { findPlaces, readLocationData, surveyEndpointPlaces } from './lib/locationData.ts'
import type { Building, Place } from './lib/locationData.ts'
import { inWansan } from './lib/wansan.ts'
import { findWalkingPath } from './lib/walkingNetwork.ts'
import type { WalkingNetwork } from './lib/walkingNetwork.ts'
import { RoadGraph, forwardAlley, trimParts, NETWORK_VERSION } from './lib/roadGraph.ts'
import type { RoadPart } from './lib/roadGraph.ts'
import { recentQuery, rankingCsv, rankingGeoJson } from './lib/segmentReports.ts'
import type { AggregateQuery, ReportReason, ReviewRecord, SegmentReport } from './lib/segmentReports.ts'
import { getMine, getRankings, getReviews, segmentRequest } from './lib/segmentClient.ts'
import type { RankingSnapshot } from './lib/segmentClient.ts'
import { fetchOfficialLamps } from './lib/communityClient.ts'
import { useDarkReports } from './hooks/useDarkReports.ts'
import { useFieldMeasurements } from './hooks/useFieldMeasurements.ts'
import { useCrimeRouting } from './hooks/useCrimeRouting.ts'
import { FieldPanel } from './components/FieldPanel.tsx'
import type { FieldSite } from './lib/fieldMeasurements.ts'
import { NightOnboarding } from './components/NightOnboarding.tsx'
import { NightIntro } from './components/NightIntro.tsx'
import { RouteChoicePanel, WorkspaceHeader } from './components/WalkComponents.tsx'
import { useLighting } from './hooks/useLighting.ts'
import type { LightingInput, ModelLamp } from './lib/illumination.ts'
import { useDeviceLocation } from './hooks/useDeviceLocation.ts'
import { NightMap } from './components/NightMap.tsx'
import { validateSurvey } from './lib/surveyLighting.ts'
import surveyJson from './data/yongmeori-survey.json'
import { pointToLineDistance } from './lib/routeGeometry.ts'

const survey=validateSurvey(surveyJson)
const surveyPlaces=surveyEndpointPlaces(survey.roads)
const exampleFrom=surveyEndpointPlaces(survey.roads.filter(road=>road.id==='1A-S2')).at(-1)
const exampleTo=surveyEndpointPlaces(survey.roads.filter(road=>road.id==='2A-S1')).at(0)
const errorText=(e:unknown)=>{
  const code=e instanceof Error?e.message:''
  return ({officer_required:'담당자 로그인이 필요합니다.',login_failed:'계정 또는 비밀번호를 확인해 주세요.',review_conflict:'다른 담당자가 먼저 수정했습니다. 새로고침 후 다시 확인해 주세요.',too_many_reports:'요청이 많습니다. 잠시 후 다시 시도해 주세요.',login_rate_limited:'로그인 시도가 많습니다. 15분 뒤 다시 시도해 주세요.',report_owner_required:'이 브라우저에서 등록한 제보만 수정·삭제할 수 있습니다.'} as Record<string,string>)[code]||'요청을 완료하지 못했습니다. 공유 서버 연결과 입력값을 확인해 주세요.'
}

export function App() {
  const screen=new URLSearchParams(window.location.search).get('screen')
  const [introduced,setIntroduced]=useState(screen==='map'||screen==='review')
  const [role,setRole]=useState<'child'|'public'|undefined>(screen==='map'?'child':screen==='review'?'public':undefined)
  return <div className="night-service">{role?<NightWorkspace officer={role==='public'} onRoleChange={officer=>setRole(officer?'public':'child')}/>:<>
    <div inert={!introduced} aria-hidden={!introduced||undefined}><NightOnboarding onChoose={setRole}/></div>
    {!introduced&&<NightIntro onComplete={()=>setIntroduced(true)}/>}
  </>}</div>
}

function NightWorkspace({officer,onRoleChange}:{officer:boolean;onRoleChange:(officer:boolean)=>void}) {
  const [network,setNetwork]=useState<WalkingNetwork>(),[places,setPlaces]=useState<Place[]>([]),[buildings,setBuildings]=useState<Building[]>([]),[lamps,setLamps]=useState<ModelLamp[]>([])
  const [loaded,setLoaded]=useState(false),[dataNotice,setDataNotice]=useState('')
  const [from,setFrom]=useState<Endpoint>(),[to,setTo]=useState<Endpoint>(),[picking,setPicking]=useState<'from'|'to'>('from'),[search,setSearch]=useState('')
  const [threshold,setThreshold]=useState<number>(luxThreshold.initial),[selectedRoute,setSelectedRoute]=useState('shortest'),[showSurvey,setShowSurvey]=useState(false),[showCrime,setShowCrime]=useState(true),[showPoints,setShowPoints]=useState(true)
  const [reportOpen,setReportOpen]=useState(false),[sidebarOpen,setSidebarOpen]=useState(false)
  const reportHeading=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{if(reportOpen&&sidebarOpen)reportHeading.current?.focus({preventScroll:false})},[reportOpen,sidebarOpen])
  const [showLamps,setShowLamps]=useState(true)
  const [query,setQuery]=useState<AggregateQuery>(()=>recentQuery()),[period,setPeriod]=useState(String(reportSettings.defaultDays)),[snapshot,setSnapshot]=useState<RankingSnapshot>(),[selectedRow,setSelectedRow]=useState('')
  const [shared,setShared]=useState(false),[sharedNotice,setSharedNotice]=useState('공유 서버 연결 확인 중'),[reviews,setReviews]=useState<ReviewRecord[]>([])
  const [mine,setMine]=useState<Omit<SegmentReport,'client'>[]>([]),[notice,setNotice]=useState(''),[saving,setSaving]=useState(false)
  const [draft,setDraft]=useState<RoadPart[]>([]),[trim,setTrim]=useState<[number,number]>([0,0]),[reason,setReason]=useState<ReportReason>('dark'),[editingReport,setEditingReport]=useState<string>(),[manual,setManual]=useState(false),[manualStart,setManualStart]=useState<Point>()
  const submission=useRef<string>(undefined),mutationBusy=useRef(false)
  const refreshId=useRef(0)
  const [session,setSession]=useState<{token:string;username:string;expiresAt:string}>(),[loginName,setLoginName]=useState('reviewer'),[loginPassword,setLoginPassword]=useState('')
  const [pendingField,setPendingField]=useState<{point:Point;site?:FieldSite}>()
  const reports=useDarkReports(),field=useFieldMeasurements(),device=useDeviceLocation()
  const graph=useMemo(()=>network?new RoadGraph(network):undefined,[network])
  const refresh=useCallback(async()=>{
    const id=++refreshId.current
    try {
      const [ranking,own,sharedReviews]=await Promise.all([getRankings(query),getMine(),getReviews()])
      if(id!==refreshId.current)return
      setSnapshot(ranking);setMine(own);setReviews(previous=>JSON.stringify(previous)===JSON.stringify(sharedReviews)?previous:sharedReviews);setShared(true);setSharedNotice(`공유 서버 연결됨 · ${communitySettings.refreshMs/1000}초마다 갱신`)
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
  useEffect(()=>{refresh();const interval=setInterval(()=>{if(!document.hidden)refresh()},communitySettings.refreshMs);const focus=()=>{if(!document.hidden)refresh()};document.addEventListener('visibilitychange',focus);return()=>{clearInterval(interval);document.removeEventListener('visibilitychange',focus)}},[refresh])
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
  const crime=useCrimeRouting(network,from?.point,to?.point,showCrime&&reports.safemap)
  const lighting=useLighting(input,from?.point,to?.point,threshold,crime.data)
  const routes=useMemo(()=>[
    ...(lighting.comparison?.shortest?[{id:'shortest',label:'최단 경로',route:lighting.comparison.shortest}]:[]),
    ...(lighting.comparison?.brighter?[{id:'brighter',label:'밝기 우선',route:lighting.comparison.brighter}]:[]),
    ...(lighting.comparison?.crimeAvoiding?[{id:'crime',label:'공식 표시구간 우회',route:lighting.comparison.crimeAvoiding}]:[])
  ],[lighting.comparison])
  useEffect(()=>{
    if(lighting.comparison)setSelectedRoute(lighting.comparison.crimeRecommended||(lighting.comparison.brighter?'brighter':'shortest'))
  },[lighting.comparison])
  const activeParts=useMemo(()=>trimParts(draft,...trim),[draft,trim])
  const draftMeters=draft.reduce((sum,p)=>sum+p.end-p.start,0)
  const row=snapshot?.rows.find(r=>r.id===selectedRow)
  const focus=useMemo(()=>row?.line,[row])
  const matches=useMemo(()=>findPlaces([...places,...surveyPlaces],search),[search,places])
  function beginDraft(parts:RoadPart[],id?:string) {setDraft(parts);setTrim([0,parts.reduce((sum,p)=>sum+p.end-p.start,0)]);setEditingReport(id);submission.current=id??crypto.randomUUID();setManual(false);setManualStart(undefined);setNotice('선택한 구간을 확인하고 시작·끝을 조절한 뒤 등록해 주세요.')}
  function cancelDraft(){setDraft([]);setManual(false);setManualStart(undefined);setEditingReport(undefined);submission.current=undefined}
  function chooseEndpoint(point:Point,name:string) {
    if(picking==='from'){setFrom({point,name});setPicking('to')}else setTo({point,name})
    setSearch('')
  }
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
    chooseEndpoint(point,name)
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
  function openReport(){setReportOpen(true);setSidebarOpen(true);reportHeading.current?.focus()}
  function showRouteInputs(){setReportOpen(false);setSidebarOpen(true);setManual(false);setManualStart(undefined)}
  function closeReport(){showRouteInputs();setSidebarOpen(false);document.querySelector<HTMLButtonElement>('.night-report-trigger')?.focus({preventScroll:true})}
  const layerControls=<div className="night-layer-tools"><ChipCheckbox checked={showSurvey} onChange={e=>setShowSurvey(e.target.checked)}>용머리 실측 구간</ChipCheckbox><ChipCheckbox checked={showLamps} onChange={e=>setShowLamps(e.target.checked)}>가로등·보안등 위치</ChipCheckbox><ChipCheckbox checked={showPoints} onChange={e=>setShowPoints(e.target.checked)}>기존 점 제보</ChipCheckbox><ChipCheckbox checked={showCrime} disabled={!reports.safemap} onChange={e=>setShowCrime(e.target.checked)}>공식 범죄주의구간{!reports.safemap?' · 서버 키 미설정':''}</ChipCheckbox></div>
  const endpointPanel=<EndpointPanel from={from} to={to} picking={picking} search={search} matches={matches} ready={Boolean(network)} onPicking={setPicking} onSearch={setSearch}
    onPlace={chooseEndpoint}
    onExample={()=>{
      if(!exampleFrom||!exampleTo){setNotice('예시 경로의 조사 지점을 찾지 못했습니다. 지도에서 출발과 도착을 선택해 주세요.');return}
      setFrom({point:exampleFrom[2],name:exampleFrom[0]});setTo({point:exampleTo[2],name:exampleTo[0]})
      setThreshold(luxThreshold.initial);setSearch('');setShowSurvey(true);setShowLamps(true);setShowCrime(true)
      setReportOpen(false);setSidebarOpen(true)
    }}
    onSwap={()=>{setFrom(to);setTo(from)}} onReset={()=>{setFrom(undefined);setTo(undefined);setPicking('from')}}>
    {from&&to&&<RouteChoicePanel routes={routes} lighting={lighting} hasEndpoints crimeBusy={crime.busy} crimeError={crime.error} selected={selectedRoute} onSelect={setSelectedRoute}/>}
  </EndpointPanel>
  const reportPanel=<ReportPanel headingRef={reportHeading} device={device} ready={Boolean(graph)} manual={manual} hasManualStart={Boolean(manualStart)} hasDraft={Boolean(draft.length)} trim={trim} draftMeters={draftMeters} reason={reason} saving={saving} shared={shared} canSubmit={Boolean(activeParts.length)} editingReport={editingReport} mine={mine}
    onClose={closeReport} onAhead={reportAhead} onManual={()=>{cancelDraft();setManual(true);setNotice('지도에서 제보 시작점과 끝점을 차례로 선택해 주세요.')}} onSave={saveReport} onCancel={cancelDraft} onTrim={setTrim} onReason={setReason}
    onEdit={report=>{setReason(report.reason);beginDraft(report.parts,report.id)}} onDelete={deleteReport}/>
  return <div className={'night-app '+(officer?'night-officer':'night-civil')}><WorkspaceHeader officer={officer} onRoleChange={onRoleChange} onReport={openReport} onEndpoints={showRouteInputs}/>
    <main className="night-shell" aria-label="야간 보행 지도">{officer&&<h1 className="visually-hidden">주민 제보 기반 우선 검토 순위</h1>}
      <div className="night-grid"><aside className="night-controls">

        {officer&&<section className="night-card query-panel"><h2>조회 기간·집계 기준</h2><label>기간<select aria-label="조회 기간" value={period} onChange={e=>{setPeriod(e.target.value);if(e.target.value!=='custom')setQuery({...recentQuery(Number(e.target.value)),binMeters:query.binMeters})}}>{reportSettings.periodDays.map(days=><option value={days} key={days}>최근 {days}일</option>)}<option value="custom">직접 지정</option></select></label>{period==='custom'&&<div className="date-query"><label>시작일<input type="date" aria-label="조회 시작일" value={query.from} max={query.to} onChange={e=>{if(e.target.value)setQuery({...query,from:e.target.value})}}/></label><label>종료일<input type="date" aria-label="조회 종료일" value={query.to} min={query.from} onChange={e=>{if(e.target.value)setQuery({...query,to:e.target.value})}}/></label></div>}<label>기본 집계 길이<select aria-label="집계 길이 m" value={query.binMeters} onChange={e=>setQuery({...query,binMeters:Number(e.target.value)})}>{reportSettings.binMeters.map(n=><option value={n} key={n}>{n} m</option>)}</select></label><p className="night-muted">실제 겹침 끝점에서 더 나눠 집계합니다. 동일 브라우저·한국 날짜·도로 부분당 1회입니다.</p><div className="inline-actions"><ChipButton onClick={refresh}>새로고침</ChipButton><ChipButton disabled={!snapshot} onClick={()=>exportRanking('csv')}>CSV 내보내기</ChipButton><ChipButton disabled={!snapshot} onClick={()=>exportRanking('geojson')}>GeoJSON 내보내기</ChipButton></div><p className="night-muted">조회 {snapshot?.query.from||query.from} ~ {snapshot?.query.to||query.to} · 생성 {snapshot?dateLabel(snapshot.generatedAt):'—'}</p></section>}

      </aside>
      <div className="night-map-column" id="walk-map">
        <NightMap sidebar={reportOpen?reportPanel:endpointPanel} sidebarOpen={sidebarOpen} onSidebarToggle={()=>setSidebarOpen(open=>!open)} layerControls={layerControls} reportOpen={reportOpen} onReport={openReport} thresholdControl={<ThresholdControl threshold={threshold} officer={officer} onChange={setThreshold}/>} from={from?.point} to={to?.point} routes={routes} selected={selectedRoute} threshold={threshold} onRoute={setSelectedRoute} onPoint={choosePoint} graph={graph} draft={activeParts} manual={manual} aggregates={snapshot?.rows??[]} selectedRow={selectedRow} onRow={setSelectedRow} location={device.location} heading={device.heading} heat={lighting.heat} heatReady={lighting.ready} crime={crime.images} points={showPoints?reports.reports:[]} survey={survey} showSurvey={showSurvey} focus={focus} officer={officer} lamps={input?.lamps??[]} showLamps={showLamps}/>
        <div className="night-legend"><span><i className="legend-teal"/>선택 경로</span><span><i className="legend-dash"/>대체 경로</span><span><i className="legend-yellow"/>조명 추정</span><span><i className="legend-red"/>임계값 미만</span><span><i className="legend-unknown"/>자료 부족</span><span>실측 · 추정은 표본 설명에서 구분</span></div>
        {dataNotice&&<p className="night-notice" role="status">{dataNotice}</p>}
        {showCrime&&crime.data&&<p className="night-muted">{crime.status}</p>}
        {(notice||device.notice)&&<p className="night-notice" role="status">{notice||device.notice}</p>}
        {officer&&<section className="night-card ranking-panel" id="walk-ranking"><div className="section-title"><h2>주민 제보 기반 우선 검토 순위</h2><span>{snapshot?.rows.length??0}개 부분 구간</span></div>{!shared?<p className="night-muted">{sharedNotice}</p>:!snapshot?.rows.length?<p className="night-muted">이 기간에 접수된 구간 제보가 없습니다.</p>:<div className="ranking-scroll"><table><thead><tr><th>순위·도로/공공장소</th><th>길이</th><th>제보</th><th>날짜 수</th><th>최근 제보</th></tr></thead><tbody>{snapshot.rows.map(item=><tr key={item.id} className={selectedRow===item.id?'selected':''}><td><ChipButton onClick={()=>setSelectedRow(item.id)}>{item.rank}. {item.name}<small>{item.review?.status||'미검토'}</small></ChipButton></td><td>{fmt(item.length)} m</td><td>{item.count}회</td><td>{item.days}일</td><td>{dateLabel(item.latest)}</td></tr>)}</tbody></table></div>}</section>}
        {row&&<section className="night-card report-detail"><div className="section-title"><h2>{row.rank}위 · {row.name}</h2><ChipButton className="text-button" onClick={()=>setSelectedRow('')}>닫기</ChipButton></div><p>{row.count}회 · {row.days}개 날짜 · {row.length.toFixed(1)} m · 최근 {dateLabel(row.latest)}</p><p className="night-muted">조회 {snapshot?.query.from} ~ {snapshot?.query.to} · 사유: 어두워요 {row.reasons.dark}, 불안해요 {row.reasons.uneasy}, 둘 다 {row.reasons.both}</p><p className="night-muted">실측: {row.review?.lux!==null&&row.review?.lux!==undefined?`${row.review.lux} lx · ${dateLabel(row.review.measuredAt)}`:nearbyReadings.length?`${nearbyReadings.map(r=>r.lux+' lx').join(', ')} · ${survey.date}`:nearestSurvey.some(r=>r.observedLux)?`${nearestSurvey.filter(r=>r.observedLux).map(r=>r.observedLux!.join('~')+' lx · 원본 조사 구간 범위').join(', ')} · ${survey.date}`:'자료 미확인'}</p><p className="night-muted">소등·고장 확인: {row.review?.lightStatus&&row.review.lightStatus!=='unknown'?`${{on:'점등 확인',off:'소등 관찰',broken:'고장 확인'}[row.review.lightStatus]} · ${dateLabel(row.review.confirmedAt)}`:observedOff.length?`조사 당시 소등 관찰 ${observedOff.length}곳 · ${survey.date} · 고장 여부 자료 미확인`:'자료 미확인'}</p><p className="night-muted">공식 범죄주의구간은 지도 하단 레이어로 별도 확인합니다. 제보 순위에 합산하지 않습니다.</p>{officer&&<ReviewEditor key={row.unitId+':'+(row.review?.version??0)} row={row} session={session} onSaved={async()=>{setNotice('담당자 검토 기록을 저장했습니다.');await refresh()}} onError={e=>setNotice(errorText(e))}/>}</section>}
        {officer&&<section className="night-card officer-login"><h2>담당자 검토·조치</h2>{session?<><p>{session.username} 로그인 · {dateLabel(session.expiresAt)}까지</p><ChipButton className="secondary-action" onClick={async()=>{try{await segmentRequest('officer/logout','POST',{},session.token)}finally{setSession(undefined)}}}>로그아웃</ChipButton></>:<form onSubmit={async e=>{e.preventDefault();try{const value=await segmentRequest<{token:string;username:string;expiresAt:string}>('officer/login','POST',{username:loginName,password:loginPassword});setSession(value);setLoginPassword('');setNotice('담당자로 로그인했습니다. 지도나 순위에서 구간을 선택해 주세요.')}catch(error){setNotice(errorText(error))}}}><p className="night-muted">순위 열람은 공개이며 검토·조치 수정은 인증된 담당자만 가능합니다.</p><label>담당자 계정<input autoComplete="username" value={loginName} onChange={e=>setLoginName(e.target.value)}/></label><label>비밀번호<input type="password" autoComplete="current-password" value={loginPassword} onChange={e=>setLoginPassword(e.target.value)}/></label><ChipButton className="primary-action" disabled={!shared}>담당자 로그인</ChipButton></form>}</section>}
        {officer&&<details className="night-card field-records"><summary>용머리마을 현장 실측·CSV 관리</summary><p className="night-muted">이 브라우저에 저장된 검토 완료 실측은 조도 계산에 반영됩니다. 여러 기기에 공유할 실측과 시설 상태는 인증 후 구간 검토에 기록해 주세요.</p><FieldPanel field={field} active={false} locating={false} visible={true} coordinateOnly onVisible={()=>{}} pending={pendingField&&{...pendingField,label:pendingField.site?.siteName||'직접 지정한 측정 지점'}} onStart={()=>{}} onCancel={()=>setPendingField(undefined)} mapReady={false} onCoordinates={point=>setPendingField({point})} onSaved={()=>setPendingField(undefined)} onSite={site=>setPendingField({point:site.point,site})} titleFor={site=>site.siteName||site.id}/></details>}
      </div></div><footer className="night-footer">지도 © Kakao · 보행망 © OpenStreetMap contributors · 건물·장소 © Overture Maps 및 원자료 기여자 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">출처</a><span>휴대폰 위치·방향과 귀갓길 이동 이력은 서버에 저장하지 않습니다.</span></footer>
    </main></div>
}
