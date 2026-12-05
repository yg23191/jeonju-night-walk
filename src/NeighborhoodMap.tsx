import { useEffect, useRef, useState } from 'react'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { Point } from './gis.ts'
import type { SurveyData } from './surveyLighting.ts'
import { pointToLineDistance, SURVEY_MATCH_METERS } from './audienceModel.ts'
import type { RouteInspectionItem } from './audienceModel.ts'

export interface NeighborhoodPlace { id: string; name: string; point: Point }
interface Props {
  data: SurveyData
  items: RouteInspectionItem[]
  selected?: string
  onRoad: (id: string) => void
  places: NeighborhoodPlace[]
  onPlace: (id: string) => void
  onPoint: (point: Point) => void
  from?: NeighborhoodPlace
  to?: NeighborhoodPlace
  route?: Point[]
  showLights: boolean
}
const colors = { priority: '#e93c58', check: '#d77509', unknown: '#667b91', routine: '#087f67' }
const latLng = (p: Point): L.LatLngTuple => [p[1], p[0]]

export function NeighborhoodMap({ data, items, selected, onRoad, places, onPlace, onPoint, from, to, route, showLights }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<L.Map>()
  const [, redraw] = useState(0)
  const [viewport, setViewport] = useState({ width: 1000, height: 660 })
  const [tiles, setTiles] = useState<'loading' | 'ready' | 'error'>('loading')
  const pointHandler = useRef(onPoint)
  pointHandler.current = onPoint

  useEffect(() => {
    if (!container.current) return
    const element = container.current
    const instance = L.map(element, { zoomControl: false, zoomAnimation: false, fadeAnimation: false })
    L.control.zoom({ position: 'bottomright' }).addTo(instance)
    const initial = L.latLngBounds(data.roads.flatMap(road => road.line).map(latLng))
    instance.fitBounds(initial, { padding: [35, 35], maxZoom: 17 })
    let loaded = false
    const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    })
    layer.on('tileload', () => { loaded = true; setTiles('ready') })
    layer.on('tileerror', () => { if (!loaded) setTiles('error') })
    layer.addTo(instance)
    instance.on('move zoom resize', () => redraw(value => value + 1))
    instance.on('click', (event: L.LeafletMouseEvent) => pointHandler.current([event.latlng.lng, event.latlng.lat]))
    const resize = () => {
      instance.invalidateSize({ pan: false })
      setViewport({ width: element.clientWidth, height: element.clientHeight })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    setMap(instance)
    return () => { observer.disconnect(); instance.remove() }
  }, [data])

  useEffect(() => {
    if (!map || !route?.length) return
    map.fitBounds(L.latLngBounds([...route, ...(from ? [from.point] : []), ...(to ? [to.point] : [])].map(latLng)), { padding: [45, 45], maxZoom: 18, animate: false })
  }, [map, route, from, to])

  function project(point: Point): [number, number] {
    const p = map!.latLngToContainerPoint(latLng(point))
    return [p.x, p.y]
  }
  const polyline = (line: readonly Point[]) => line.map(point => project(point).join(',')).join(' ')
  const routeItems = route?.length ? items : []
  const lights = showLights && route?.length ? data.lights.filter(light => routeItems.some(item =>
    item.routeLines.some(line => pointToLineDistance(light.point, line) <= SURVEY_MATCH_METERS))) : []

  return <div className="neighborhood-map has-basemap">
    <div className="neighborhood-basemap" ref={container} role="region" aria-label="OpenStreetMap 실제 지도 · 클릭하여 출발 또는 도착 선택" />
    {map && tiles === 'ready' && <svg className="neighborhood-overlay" viewBox={`0 0 ${viewport.width} ${viewport.height}`} role="group" aria-label="선택한 경로와 겹치는 조사 구간">
      {route && <g className="walking-route"><polyline points={polyline(route)} fill="none" stroke="#fff" strokeWidth="12" />
        <polyline points={polyline(route)} fill="none" stroke="#2878e8" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" /></g>}
      {routeItems.map(item => <g key={item.road.id} className="interactive-road" role="button" tabIndex={0}
        aria-label={`${item.road.name} 경로에 포함된 조사 기록 보기`} aria-pressed={selected === item.road.id}
        onClick={() => onRoad(item.road.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRoad(item.road.id) } }}>
        {item.routeLines.map((line, index) => <g key={index}>
          <polyline points={polyline(line)} fill="none" stroke="#fff" strokeWidth={selected === item.road.id ? 12 : 9} />
          <polyline className="survey-route-part" points={polyline(line)} fill="none" stroke={colors[item.priority]} strokeWidth={selected === item.road.id ? 8 : 5} strokeDasharray={item.minimumLux === null && !item.evidence.length ? '5 7' : undefined} />
          <polyline points={polyline(line)} fill="none" stroke="transparent" strokeWidth="18" />
        </g>)}
      </g>)}
      {lights.map(light => {
        const [x, y] = project(light.point)
        return <g className="survey-light" key={light.id} transform={`translate(${x} ${y})`}><title>{light.state === 'off' ? '조사 당시 소등' : '조사 당시 점등·경관등'}</title>
          <circle r="5" fill={light.state === 'off' ? '#e93c58' : '#e8bd48'} stroke="#fff" strokeWidth="2" />
          {light.state === 'off' && <path d="m-3 -3 6 6 m0 -6 -6 6" stroke="#fff" strokeWidth="1.5" />}</g>
      })}
      {places.map(place => {
        const [x, y] = project(place.point)
        return <g key={place.id} transform={`translate(${x} ${y})`} className="interactive-place" role="button" tabIndex={0}
          aria-label={`${place.name} 선택`} onClick={() => onPlace(place.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPlace(place.id) } }}>
          <circle r="18" fill="transparent" /><circle r="7" fill="#fff" stroke="#466780" strokeWidth="2" /><circle r="2" fill="#466780" /><title>{place.name}</title></g>
      })}
      {([['출발', from, '#8bbcff'], ['도착', to, '#77e1c3']] as const).map(([label, place, color]) => {
        if (!place) return null
        const [x, y] = project(place.point)
        return <g key={label} transform={`translate(${x} ${y})`}><circle r="17" fill={color} stroke="#081522" strokeWidth="3" />
          <text textAnchor="middle" dominantBaseline="central" fontSize="12" fill="#071521" fontWeight="700">{label}</text></g>
      })}
    </svg>}
    <div className="map-caption"><span className="live-dot" />용머리마을 <span>OpenStreetMap</span></div>
    {tiles !== 'ready' && <div className="map-load-state" role="status">{tiles === 'error' ? <>실제 지도를 불러오지 못했습니다.<button onClick={() => window.location.reload()}>다시 불러오기</button></> : '실제 지도를 불러오고 있습니다.'}</div>}
    <div className="neighborhood-map-note">조사 좌표는 PDF 기반 초안 · 현장 대조 필요</div>
  </div>
}
