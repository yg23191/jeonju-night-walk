import { distance } from './gis.ts'
import type { Point, Polygon } from './gis.ts'
import type { SurveyRoad } from './surveyLighting.ts'

export type Bounds = readonly [west: number, south: number, east: number, north: number]
export type Building = readonly [bounds: Bounds, geometry: Polygon[]]
export type Place = readonly [name: string, category: string, location: Point]

export function surveyEndpointPlaces(roads: readonly SurveyRoad[]): Place[] {
  return roads.flatMap(road => road.line.length < 2 ? [] : [
    [`${road.name} · 시작점 (조사 좌표 초안)`, 'survey_endpoint', road.line[0]] as Place,
    [`${road.name} · 끝점 (조사 좌표 초안)`, 'survey_endpoint', road.line[road.line.length - 1]] as Place
  ])
}

export function findPlaces(places: readonly Place[], query: string): Place[] {
  const terms = query.normalize('NFC').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return []
  return places.filter(([name]) => {
    const normalized = name.normalize('NFC').replace(/\s+/g, '').toLowerCase()
    return terms.every(term => normalized.includes(term))
  }).slice(0, 12)
}

export function placeLabel(point: Point, places: Place[], selectedName?: string) {
  if (selectedName) return selectedName
  let match: string | undefined
  let closest = 55
  for (const [name, , location] of places) {
    const gap = distance(point, location)
    if (gap < closest) {
      match = name
      closest = gap
    }
  }
  return match ? (closest <= 1 ? match : `${match} 인근`) : '이름이 등록되지 않은 지점'
}

export function readLocationData<T>(file: string): Promise<T> {
  return fetch(import.meta.env.BASE_URL + 'data/' + file).then(response => {
    if (!response.ok) throw new Error('Location data unavailable')
    return response.json() as Promise<T>
  })
}
