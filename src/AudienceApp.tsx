import { useEffect, useMemo, useRef, useState } from 'react'
import type { Point } from './gis.ts'
import { distance } from './gis.ts'
import { readLocationData } from './locationData.ts'
import type { Place } from './locationData.ts'
import { findWalkingPath } from './walkingNetwork.ts'
import type { WalkingNetwork } from './walkingNetwork.ts'
import { validateSurvey } from './surveyLighting.ts'
import surveyDefinition from './yongmeori-survey.json'
import { buildRouteInspectionItems, evidenceLabels, priorityLabels } from './audienceModel.ts'
import type { Audience, Evidence, InspectionItem } from './audienceModel.ts'
import { NeighborhoodMap } from './NeighborhoodMap.tsx'
import type { NeighborhoodPlace } from './NeighborhoodMap.tsx'
import { useDarkReports } from './useDarkReports.ts'
import { useFieldMeasurements } from './useFieldMeasurements.ts'
import { FieldPanel } from './FieldPanel.tsx'
import type { FieldSite } from './fieldMeasurements.ts'
import './audience.css'

const survey = validateSurvey(surveyDefinition)
const format = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 })
const pointList = survey.roads.flatMap(road => road.line)
const bounds = [Math.min(...pointList.map(p => p[0])), Math.min(...pointList.map(p => p[1])),
  Math.max(...pointList.map(p => p[0])), Math.max(...pointList.map(p => p[1]))]

function IntroIllustration() {
  return <div className="intro-illustration" aria-hidden="true"><span>☾</span><p>출발과 도착을 정하면<br />그 길의 기록이 나타납니다.</p></div>
}

function EvidenceTags({ item }: { item: InspectionItem }) {
  return <div className="evidence-tags">{item.evidence.length ? item.evidence.map(type =>
    <span className={`evidence-tag ${type}`} key={type}>{evidenceLabels[type]}{type === 'off' ? ` ${item.offLights.length}` : type === 'report' ? ` ${item.reports}` : ''}</span>) :
    <span className="evidence-tag">{item.minimumLux === null ? '조도 자료 부족' : '기준 미만 기록 없음'}</span>}</div>
}

export function AudienceApp() {
  const [audience, setAudience] = useState<Audience>()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [audience])

  if (audience) return <div className={`audience-app audience-${audience}`}>
    <header className="workspace-header"><a className="brand" href="#" onClick={e => { e.preventDefault(); setAudience(undefined) }}><span className="brand-symbol">☾</span> 전주 밤길<span className="brand-area">용머리마을</span></a>
      <button className="switch-audience" onClick={() => setAudience(undefined)}>이용 목적 바꾸기 ↗</button></header>
    <Workspace key={audience} audience={audience} />
  </div>

  return <div className="audience-app onboarding">
    <header className="workspace-header"><div className="brand"><span className="brand-symbol">☾</span> 전주 밤길</div><span className="pilot-label">전주 완산구 · 용머리마을 시범 서비스</span></header>
    <main className="onboarding-main">
      <div className="onboarding-copy"><p className="eyebrow">함께 살피는 우리 동네 밤길</p>
        <h1 ref={heading} tabIndex={-1}>오늘 밤길,<br /><em>어떻게 살펴볼까요?</em></h1>
        <p className="intro-description">귀갓길이 궁금한 어린이와<br />동네를 살피는 현장 담당자를 위한 지도예요.</p>
        <div className="audience-choices">
          <button className="audience-card child-card" onClick={() => setAudience('child')}>
            <span className="choice-icon" aria-hidden="true">↗</span><span><small>민간 · 어린이와 보호자</small><strong>귀갓길 찾기</strong><span className="choice-description">갈 곳을 고르고, 길 주변의 주의 기록을 확인해요.</span></span><span className="choice-arrow" aria-hidden="true">→</span>
          </button>
          <button className="audience-card public-card" onClick={() => setAudience('public')}>
            <span className="choice-icon" aria-hidden="true">⌖</span><span><small>공공 · 현장 담당자</small><strong>현장 위험도 확인</strong><span className="choice-description">실측·소등·제보를 보고 먼저 살필 구간을 찾아요.</span></span><span className="choice-arrow" aria-hidden="true">→</span>
          </button>
        </div>
        <p className="onboarding-footnote">가입 없이 시작해요. 선택한 이용 목적은 언제든 바꿀 수 있어요.</p>
      </div>
      <div className="onboarding-visual"><div className="visual-title"><span className="live-dot" />YONGMEORI, JEONJU<span>전주 용머리마을</span></div><IntroIllustration />
        <div className="visual-summary"><strong>밤길의 작은 기록이<br />다음 점검의 출발점이 됩니다.</strong><div><span><b>28</b>조사 구간</span><span><b>59</b>조명 기록</span><span><b>19</b>측정 지점</span></div></div>
        <p className="visual-source">{survey.date} 조사 기록 · 지도 위치는 현장 대조 중</p>
      </div>
    </main>
    <footer className="onboarding-footer">밝기와 현장 기록을 함께 봅니다.<span>현재 점등 상태나 통행 안전을 보장하는 정보는 아닙니다.</span></footer>
  </div>
}

function Workspace({ audience }: { audience: Audience }) {
  const child = audience === 'child'
  const workspaceHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { workspaceHeading.current?.focus() }, [])
  const reports = useDarkReports()
  const field = useFieldMeasurements()
  const [network, setNetwork] = useState<WalkingNetwork>()
  const [placeData, setPlaceData] = useState<Place[]>()
  const [networkFailed, setNetworkFailed] = useState(false)
  const [fromId, setFrom] = useState('')
  const [toId, setTo] = useState('')
  const [customPlaces, setCustomPlaces] = useState<NeighborhoodPlace[]>([])
  const [picking, setPicking] = useState<'from' | 'to'>('from')
  const [selected, setSelected] = useState('')
  const [filter, setFilter] = useState<Evidence | 'all'>('all')
  const [showLights, setShowLights] = useState(!child)
  const [pending, setPending] = useState<{ point: Point; site?: FieldSite }>()

  useEffect(() => {
    let active = true
    readLocationData<WalkingNetwork>('wansan-walking.json').then(data => { if (active) setNetwork(data) }).catch(() => { if (active) setNetworkFailed(true) })
    readLocationData<Place[]>('wansan-places.json').then(data => { if (active) setPlaceData(data) }).catch(() => { if (active) setPlaceData([]) })
    return () => { active = false }
  }, [])

  const places = useMemo<NeighborhoodPlace[]>(() => {
    const local = placeData?.filter(([, , p]) => p[0] >= bounds[0] && p[0] <= bounds[2] && p[1] >= bounds[1] && p[1] <= bounds[3]).slice(0, 60)
    return [...(local ?? []).map(([name, , point], index) => ({ id: `place-${index}`, name, point })), ...customPlaces]
  }, [placeData, customPlaces])
  const from = places.find(place => place.id === fromId), to = places.find(place => place.id === toId)
  const samePlace = Boolean(from && to && distance(from.point, to.point) < 0.1)
  const route = useMemo(() => network && from && to && !samePlace ? findWalkingPath(network, from.point, to.point) : undefined, [network, from, to, samePlace])
  const items = useMemo(() => route ? buildRouteInspectionItems(route.line, survey, field.sites, reports.reports, field.rules.threshold) : [], [route, field.sites, reports.reports, field.rules.threshold])
  const attention = items.filter(item => item.evidence.length)
  const current = items.find(item => item.road.id === selected)
  const list = filter === 'all' ? items : items.filter(item => item.evidence.includes(filter))
  const attentionCount = items.filter(item => item.evidence.length).length
  const reportsKnown = reports.mode === 'local' || reports.mode === 'shared'

  function choosePlace(id: string) {
    if (picking === 'from') { setFrom(id); setPicking('to') } else setTo(id)
    setSelected('')
  }
  function choosePoint(point: Point) {
    const id = `custom-${picking}`
    setCustomPlaces(previous => [...previous.filter(place => place.id !== id), { id, name: `지도에서 선택한 ${picking === 'from' ? '출발점' : '도착점'}`, point }])
    choosePlace(id)
  }
  function exampleRoute() {
    if (places.length < 2) return
    setFrom(places[0].id); setTo(places[Math.min(7, places.length - 1)].id); setSelected('')
  }

  return <main className="workspace-main">
    <section className="workspace-intro"><div><p className="eyebrow">{child ? '민간 · 귀갓길 안내' : '공공 · 현장 점검'}</p>
      <h1 ref={workspaceHeading} tabIndex={-1}>{child ? '어디로 가고 싶나요?' : '오늘, 먼저 살필 밤길'}</h1>
      <p>{child ? '용머리마을에서 갈 곳을 고르고 길 주변의 기록을 살펴봐요.' : '용머리마을의 조도·소등·제보를 각각 확인하고 점검 순서를 정하세요.'}</p></div>
      <div className="record-date"><span>조사 기록 기준</span><strong>{survey.date}</strong><small>위치 초안 · 현재 상태 재확인 필요</small></div>
    </section>
    {!child && <div className="overview-cards" aria-label="선택한 경로 내 조사 현황">
      <div><span>경로 내 살펴볼 구간</span><strong>{attentionCount}<small> / {items.length}</small></strong></div>
      <div><span>저조도 기록 구간</span><strong>{items.filter(item => item.evidence.includes('dark')).length}</strong></div>
      <div><span>조사 당시 소등</span><strong>{new Set(items.flatMap(item => item.offLights.map(light => light.id))).size}<small>곳</small></strong></div>
      <div><span>{reports.mode === 'local' ? '이 기기에서 기록한 제보' : '연결된 시민 제보'}</span><strong>{reportsKnown ? items.reduce((sum, item) => sum + item.reports, 0) : '—'}<small>{reportsKnown ? '건' : '미확인'}</small></strong></div>
    </div>}
    <div className="workspace-layout">
      <aside className="workspace-sidebar">
        <section className="workspace-panel route-planner"><div className="section-title"><h2>{child ? '갈 곳을 골라요' : '점검 경로 설정'}</h2><button className="text-button" disabled={places.length < 2 || !network} onClick={exampleRoute}>예시 경로</button></div>
          <p className="panel-description">목록에서 고르거나 실제 지도를 눌러 출발·도착점을 설정해요.</p>
          {(['from', 'to'] as const).map(end => <label className="route-input" key={end}><span>{end === 'from' ? '출발' : '도착'}</span>
            <select aria-label={end === 'from' ? '출발 장소' : '도착 장소'} value={end === 'from' ? fromId : toId} onFocus={() => setPicking(end)} onChange={e => { end === 'from' ? setFrom(e.target.value) : setTo(e.target.value); setSelected('') }}>
              <option value="">{end === 'from' ? '어디에서 출발하나요?' : '어디로 갈까요?'}</option>{places.map(place => <option key={place.id} value={place.id}>{place.name}</option>)}</select></label>)}
          <div className="route-actions"><button onClick={() => setPicking(picking === 'from' ? 'to' : 'from')}>지도에서 {picking === 'from' ? '출발' : '도착'} 장소 선택 중</button><button onClick={() => { setFrom(toId); setTo(fromId); setSelected('') }}>출발·도착 바꾸기</button><button disabled={!fromId && !toId} onClick={() => { setFrom(''); setTo(''); setSelected(''); setPicking('from') }}>경로 초기화</button></div>
          <div className="route-state" role="status">{networkFailed ? '보행 경로 자료를 불러오지 못했어요. 새로고침해 주세요.' : !network ? '동네 보행 경로를 불러오고 있어요.' : samePlace ? '서로 다른 두 장소를 골라주세요.' : !from || !to ? '출발·도착점을 모두 정하면 경로와 겹치는 조사 구간만 표시돼요.' : !route ? '이 두 장소를 잇는 보행 경로를 확인하지 못했어요. 다른 장소를 골라주세요.' : <><strong>{format(Math.round(route.meters))} m</strong><span>기본 보행 경로 · 거리 기준</span></>}</div>
          {route && <p className="panel-description">출발·도착점과 보행망 사이에 각각 약 {Math.round(route.startOffset)} m, {Math.round(route.endOffset)} m의 차이가 있어요. 연결 지점은 현장에서 확인해 주세요.</p>}
          {placeData?.length === 0 && <p className="notice">장소 목록을 불러오지 못했어요. 실제 지도를 눌러 출발·도착점을 설정해 주세요.</p>}
        </section>
        {!child && <section className="workspace-panel inspection-list"><div className="section-title"><h2>점검 우선순위</h2><span className="small-count">{list.length}구간</span></div>
          <div className="inspection-filters" aria-label="점검 기록 필터">{(['all', 'dark', 'off', 'report'] as const).map(value => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === 'all' ? '전체' : evidenceLabels[value]}</button>)}</div>
          <div className="inspection-scroll">{list.length ? list.map((item, index) => <button className={`inspection-row ${selected === item.road.id ? 'selected' : ''}`} key={item.road.id} aria-pressed={selected === item.road.id} onClick={() => setSelected(item.road.id)}>
            <span className="inspection-rank">{String(index + 1).padStart(2, '0')}</span><span className="inspection-row-body"><span className={`priority-label ${item.priority}`}>{priorityLabels[item.priority]}</span><strong>{item.road.name}</strong><EvidenceTags item={item} /></span><span aria-hidden="true">↗</span></button>) : <p className="empty-records">{!route ? '출발·도착점을 먼저 설정해 주세요.' : '이 경로에 포함된 조사 구간 중 해당 기록이 없습니다.'}</p>}</div>
          <details className="priority-explanation"><summary>점검 순서를 정하는 기준</summary><p>저조도·소등·제보 중 겹치는 항목이 많은 구간을 먼저 표시합니다. 같은 경우 기록 최저 조도와 제보 수를 참고합니다. 조도 기록이 없는 구간은 자료 확인 대상으로 표시합니다. 범죄 발생 확률을 나타내는 등급은 아닙니다.</p></details>
        </section>}
        <section className="workspace-panel source-panel"><h2>{child ? '이 지도는 이렇게 봐요' : '자료와 확인 범위'}</h2><p>{child ? '색이 있는 부분은 선택한 경로에 포함된 조사 구간이에요. 표시가 없는 길도 밝다고 확인된 것은 아니에요.' : '선택한 경로에 포함된 조사 부분만 표시합니다. 실측·소등은 조사 당시 기록이며 PDF에서 옮긴 위치는 현장 대조가 필요합니다. 보간값과 로드뷰 여부는 점검 순위 계산에 사용하지 않습니다.'}</p>
          <div className="source-status"><span className="live-dot" />{reports.mode === 'shared' ? '공유 제보 연결됨' : reports.mode === 'unavailable' ? '공유 제보 연결 실패 · 기록 누락 가능' : reports.mode === 'loading' ? '제보 연결 확인 중' : '시민 제보는 이 브라우저에만 저장됨'}</div></section>
      </aside>
      <div className="workspace-map-column"><div className="workspace-map-tools"><span>완산구 <b>용머리마을</b></span><label><input type="checkbox" disabled={!route} checked={showLights} onChange={e => setShowLights(e.target.checked)} />경로 내 조명 기록 보기</label></div>
        <NeighborhoodMap data={survey} items={items} selected={selected} onRoad={setSelected} places={placeData ? places : []} onPlace={choosePlace} onPoint={choosePoint} from={from} to={to} route={route?.line} showLights={showLights} />
        <div className="audience-legend">{route ? <><span><i className="legend-route" />보행 경로</span><span><i className="legend-priority" />우선 점검</span><span><i className="legend-attention" />점검·주의 기록</span><span><i className="legend-routine" />기준 미만 기록 없음</span><span><i className="legend-unknown" />조도 자료 확인 필요</span></> : <span>출발·도착점을 설정하기 전에는 조사 구간과 조명 기록이 표시되지 않습니다.</span>}</div>
        {current ? <section className="workspace-panel selected-record" aria-label="선택 구간 상세"><div className="section-title"><span className={`priority-label ${current.priority}`}>{priorityLabels[current.priority]}</span><button className="text-button" onClick={() => setSelected('')}>닫기</button></div><h2>{current.road.name}</h2><EvidenceTags item={current} />
          <dl className="record-metrics"><div><dt>기록 최저 조도</dt><dd>{current.minimumLux === null ? '자료 없음' : `${format(current.minimumLux)} lx`}</dd></div><div><dt>주변 소등 기록</dt><dd>{current.offLights.length}곳</dd></div><div><dt>인근 제보</dt><dd>{reportsKnown ? `${current.reports}건` : '미확인'}</dd></div></dl>
          {current.road.observedLux && <p>원본 조사 구간 전체의 조도 범위 {current.road.observedLux.map(format).join(' ~ ')} lx · 표시된 일부 경로만의 실측값은 아닙니다.</p>}<p className="record-source">도로 방향과 5 m 이내 위치 오차로 매칭한 경로 부분입니다.</p><p className="record-source">{current.road.source} · {survey.date} · 위치 현장 대조 필요</p>{current.localSites.map(site => <p className="record-source" key={site.id}>이 기기 실측 · {site.siteName || site.id} · 중앙값 {format(site.median)} lx · {new Date(site.measuredAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}</p>)}{current.road.note && <p className="record-source">{current.road.note}</p>}</section> : child && route ? <section className="workspace-panel route-attention" aria-label="경로에 포함된 주의 기록"><h2>가는 길에서 함께 살펴봐요</h2>
          <p>{attention.length ? `선택한 경로에 포함된 주의 기록 ${attention.length}개 구간을 찾았어요.` : '이 경로에 포함된 주의 기록을 찾지 못했어요. 조사하지 않은 곳도 있어요.'}</p><div className="attention-links">{attention.map(item => <button key={item.road.id} onClick={() => setSelected(item.road.id)}>{item.road.name}<span>기록 보기 →</span></button>)}</div></section> : <section className="workspace-panel map-help"><span aria-hidden="true">⌖</span><p>{!route ? '먼저 출발점과 도착점을 설정해 주세요. 그 사이 경로에 포함된 조사 기록만 표시합니다.' : '경로에 표시된 조사 구간이나 목록을 선택하면 점검 근거를 확인할 수 있습니다.'}</p></section>}
        {!child && <details className="workspace-panel field-work"><summary>현장 실측 기록 · CSV 관리</summary><p className="panel-description">직접 확인한 측정 좌표를 입력해 주세요. 기록은 이 브라우저에 저장되며 CSV로 백업할 수 있습니다.</p><FieldPanel field={field} active={false} locating={false} visible={true} coordinateOnly onVisible={() => {}} pending={pending && { ...pending, label: pending.site?.siteName || '직접 지정한 측정 지점' }} onStart={() => {}} onCancel={() => setPending(undefined)} mapReady={false} onCoordinates={point => setPending({ point })} onSaved={() => setPending(undefined)} onSite={site => setPending({ point: site.point, site })} titleFor={site => site.siteName || site.id} /></details>}
      </div>
    </div>
    <footer className="workspace-footer">보행망 © OpenStreetMap contributors · 장소 © Overture Maps 및 원자료 기여자 · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">자료 출처</a><span>아동의 집 주소와 이동 이력을 서버에 저장하지 않습니다.</span></footer>
  </main>
}
