import type { SurveyData, SurveyLight, SurveyResult, SurveySettings } from './surveyLighting.ts'
import { surveyCsv } from './surveyLighting.ts'

export interface SurveyLayers {
  measured: boolean
  modeled: boolean
  lights: boolean
  priority: boolean
}

interface Props {
  data: SurveyData
  visible: boolean
  onOpen: () => void
  onClose: () => void
  layers: SurveyLayers
  onLayers: (layers: SurveyLayers) => void
  settings: SurveySettings
  onSettings: (settings: SurveySettings) => void
  results: SurveyResult[]
  roadviewChecking: boolean
  threshold: number
  selected?: SurveyResult
  pickedMeters?: number
  selectedLight?: SurveyLight
  onSelect: (result: SurveyResult) => void
}

const layersList = [
  ['measured', '조사 기록 · 빨간 선'],
  ['modeled', '보간 조도 · 색상 그라데이션'],
  ['lights', '점등 · 소등 · 경관등'],
  ['priority', '현장 개선 의견 · 노란 선'],
] as const

function formatLux(lux: number) {
  return lux.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) + ' lx'
}

function downloadFile(name: string, value: string, type: string) {
  const url = URL.createObjectURL(new Blob([value], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function SurveyPanel({ data, visible, onOpen, onClose, layers, onLayers, settings, onSettings, results, roadviewChecking,
  threshold, selected, pickedMeters, selectedLight, onSelect }: Props) {
  const candidates = results.filter(result => result.supportCandidate || result.patrolCandidate)
    .sort((a, b) => Number(Boolean(b.road.improvement)) - Number(Boolean(a.road.improvement)) ||
      Number(b.observedDark === true) - Number(a.observedDark === true) || b.reports - a.reports)
  const estimateAtPick = selected?.samples.find(sample => sample.meters === pickedMeters)?.estimate
  function exportMap() {
    const map = { type: 'FeatureCollection', date: data.date, locationQuality: 'PDF 정합 초안',
      features: [
        ...data.roads.map(({ line, ...properties }) => ({
          type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties
        })),
        ...[...data.lights, ...data.readings].map(({ point, ...properties }) => ({
          type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties
        }))
      ] }
    downloadFile('yongmeori-survey.geojson', JSON.stringify(map, null, 2), 'application/geo+json;charset=utf-8')
  }

  return <section className="survey-panel" aria-label="용머리마을 조사 지도">
    <div className="section-title"><h2>용머리마을 조사 지도</h2>
      <button className="text-button" onClick={visible ? onClose : onOpen}>{visible ? '지도 숨기기' : '조사 지도 보기'}</button>
    </div>
    {visible && <>
      <p className="muted">{data.date} 조사 · PDF 기반 위치 초안</p>
      <p className="muted" role="status">{roadviewChecking ? '카카오 로드뷰 확인 중' : `로드뷰 없음 ${results.filter(result => result.roadview === 'absent').length}구간 · 보간 상한 10 lx`}</p>
      <div className="layer-controls survey-layers">
        {layersList.map(([key, label]) => <label key={key}>
          <input type="checkbox" checked={layers[key]} onChange={e => onLayers({ ...layers, [key]: e.target.checked })} />{label}
        </label>)}
      </div>
      {layers.modeled && <p className="muted">보간 조도 색상은 보라색에서 밝은 노란색 순입니다.</p>}
      <details className="field-options">
        <summary>조도 보간 설정</summary>
        <div className="field-form">
          <label>수치 없는 점등등 바로 아래 · lx
            <input type="number" min="0" max="500" step="1" value={settings.fallbackLux} onChange={e =>
              onSettings({ ...settings, fallbackLux: Math.max(0, Math.min(500, Number(e.target.value))) })} />
          </label>
          <label>광원에서 5 m 거리의 조도 · lx
            <input type="number" min="0.01" max="10" step="0.01" value={settings.darknessAtFiveMeters} onChange={e =>
              onSettings({ ...settings, darknessAtFiveMeters: Math.max(0.01, Math.min(10, Number(e.target.value))) })} />
          </label>
          <label>모퉁이를 돌아 남는 빛 · {Math.round(settings.cornerTransmission * 100)}%
            <input type="range" min="0" max="1" step="0.05" value={settings.cornerTransmission} onChange={e =>
              onSettings({ ...settings, cornerTransmission: Number(e.target.value) })} />
          </label>
        </div>
        <p className="muted">기록이 없는 점등등의 기본값과 모퉁이 감쇠는 보간값에 적용합니다. 원본 조도 범위는 그대로 표시합니다.</p>
      </details>
      {selected && <div className="survey-detail" aria-live="polite">
        <strong>{selected.road.name}</strong>
        <p>조사 기록 {selected.road.observedLux?.map(formatLux).join(' ~ ') ?? '수치 미기록'}</p>
        {selected.readingsNearRoad.length > 0 && <p>인근 지점 기록 {selected.readingsNearRoad.map(reading => formatLux(reading.lux)).join(', ')}</p>}
        <p>보간값 {selected.modeledMin === null ? '자료 부족' : [selected.modeledMin, selected.modeledMax!].map(formatLux).join(' ~ ')}</p>
        {typeof estimateAtPick === 'number' && <p>선택한 지점의 보간값 {formatLux(estimateAtPick)}</p>}
        <p>로드뷰 {({ present: '확인', absent: '없음 · 보간 상한 10 lx', mixed: '일부 확인', unknown: '미확인' })[selected.roadview]}</p>
        <p>제보 {selected.reports}건 · 주변 소등 {selected.offLights}곳</p>
        {selected.road.note && <p className="muted">{selected.road.note}</p>}
        <p className="muted">원본 {selected.road.source} · 위치 현장 대조 필요</p>
      </div>}
      {selectedLight && <div className="survey-detail" aria-live="polite">
        <strong>{{ on: '점등 확인', off: '소등 기록', decorative: '경관용 소형 형광등' }[selectedLight.state]}</strong>
        {selectedLight.underLux !== undefined ? <p>등 바로 아래 기록 {formatLux(selectedLight.underLux)}</p> :
          selectedLight.state === 'on' && <p>등 아래 수치 미기록 · 보간 기본값 {formatLux(settings.fallbackLux)}</p>}
        {selectedLight.note && <p className="muted">{selectedLight.note}</p>}
        <p className="muted">원본 {selectedLight.source} · 위치 현장 대조 필요</p>
      </div>}
      <details className="field-options">
        <summary>구간과 개선 검토 후보 ({candidates.length}곳)</summary>
        <p className="muted">조명 지원은 현장 개선 표시와 {threshold} lx 미만 기록을 참고합니다. 순찰은 인근 제보가 있는 구간을 검토합니다.</p>
        <div className="routes location-results">
          {[...candidates, ...results.filter(result => !result.supportCandidate && !result.patrolCandidate)].map(result =>
            <button key={result.road.id} aria-pressed={selected?.road.id === result.road.id} onClick={() => onSelect(result)}>
              <span>{result.road.name}</span><span>{[
                result.road.improvement ? '현장 개선' : result.observedDark && '저조도',
                result.patrolCandidate && '순찰 검토'
              ].filter(Boolean).join(' · ') || '조사 기록'}</span>
            </button>)}
        </div>
      </details>
      <div className="layer-controls">
        <button className="text-button" onClick={() => downloadFile('yongmeori-segments.csv',
          '\uFEFF' + surveyCsv(data, results, settings, threshold), 'text/csv;charset=utf-8')}>구간 CSV</button>
        <button className="text-button" onClick={exportMap}>지도 GeoJSON</button>
      </div>
    </>}
  </section>
}
