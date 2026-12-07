import { cleanLine, distance, offset, sampleLine, validPoint } from './gis.ts'
import type { Point } from './gis.ts'
import type { ReportCell } from './reportLocations.ts'
import { inWansan } from './wansan.ts'
import { lightingAssumptions } from './settings.ts'

export interface SurveyLight {
  id: string
  point: Point
  state: 'on' | 'off' | 'decorative'
  underLux?: number
  source: string
  note?: string
}

export interface SurveyRoad {
  id: string
  name: string
  line: Point[]
  observedLux?: [number, number]
  improvement?: boolean
  source: string
  note?: string
}

export interface SurveyReading {
  id: string
  point: Point
  lux: number
  source: string
  note?: string
}

export interface SurveyData {
  date: string
  roads: SurveyRoad[]
  lights: SurveyLight[]
  readings: SurveyReading[]
}

export interface SurveySettings {
  fallbackLux: number
  darknessAtFiveMeters: number
  cornerTransmission: number
}

export const surveyDefaults: SurveySettings = { fallbackLux: 100, darknessAtFiveMeters: 0.5, cornerTransmission: lightingAssumptions.cornerTransmission }
export type RoadviewCoverage = Record<string, 'present' | 'absent' | 'mixed' | 'unknown'>

function validLux(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 200000
}

export function validateSurvey(input: unknown): SurveyData {
  const data = input as SurveyData
  if (!data || typeof data.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(data.date) ||
      !Array.isArray(data.roads) || !Array.isArray(data.lights) || !Array.isArray(data.readings) ||
      data.roads.length > 1000 || data.lights.length > 3000 || data.readings.length > 3000) {
    throw new Error('조사 날짜, 구간과 조명 자료를 확인해 주세요.')
  }
  const ids = new Set<string>()
  for (const item of [...data.roads, ...data.lights, ...data.readings]) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id) || typeof item.source !== 'string' || !item.source.trim()) {
      throw new Error('고유 ID와 출처가 필요합니다.')
    }
    ids.add(item.id)
  }
  const roads = data.roads.map(road => {
    if (typeof road.name !== 'string' || !road.name.trim() || !Array.isArray(road.line) || road.line.length > 250 ||
        !road.line.every(point => validPoint(point) && inWansan(point)) ||
        (road.observedLux !== undefined && (!Array.isArray(road.observedLux) || road.observedLux.length !== 2 ||
          !road.observedLux.every(validLux) || road.observedLux[0] > road.observedLux[1]))) {
      throw new Error(`조사 구간의 좌표나 조도 범위를 확인해 주세요. ${road.id}`)
    }
    const line = cleanLine(road.line)
    const length = line.slice(1).reduce((total, point, index) => total + distance(point, line[index]), 0)
    if (length > 1000) throw new Error(`1 km보다 긴 조사 구간은 나눠 주세요. ${road.id}`)
    return { ...road, line }
  })
  for (const light of data.lights) {
    if (!validPoint(light.point) || !inWansan(light.point) || !['on', 'off', 'decorative'].includes(light.state) ||
        (light.underLux !== undefined && !validLux(light.underLux))) {
      throw new Error(`조명 위치나 바로 아래 조도를 확인해 주세요. ${light.id}`)
    }
  }
  for (const reading of data.readings) {
    if (!validPoint(reading.point) || !inWansan(reading.point) || !validLux(reading.lux)) {
      throw new Error(`측정 지점의 좌표나 조도를 확인해 주세요. ${reading.id}`)
    }
  }
  return { ...data, roads, lights: data.lights }
}

function projectToRoad(point: Point, line: Point[], chainage: number[]) {
  let best = { away: Infinity, at: 0 }
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = offset(point, line[i - 1])
    const [bx, by] = offset(point, line[i])
    const dx = bx - ax, dy = by - ay
    const position = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy)))
    const away = Math.hypot(ax + dx * position, ay + dy * position)
    if (away < best.away) best = { away, at: chainage[i - 1] + (chainage[i] - chainage[i - 1]) * position }
  }
  return best
}

function cornerPositions(line: Point[], chainage: number[]) {
  const corners: number[] = []
  for (let i = 1; i < line.length - 1; i++) {
    const [ax, ay] = offset(line[i], line[i - 1])
    const [bx, by] = offset(line[i], line[i + 1])
    const cosine = -(ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by))
    if (cosine < Math.cos(40 * Math.PI / 180)) corners.push(chainage[i])
  }
  return corners
}

export function surveyLightContribution(underLux: number, meters: number, corners: number, settings: SurveySettings) {
  if (underLux <= 0) return 0
  const atFive = Math.min(underLux * 0.9, settings.darknessAtFiveMeters)
  return underLux * Math.exp(Math.log(atFive / underLux) * meters / 5) * settings.cornerTransmission ** corners
}

export function calculateSurvey(data: SurveyData, settings: SurveySettings, reports: ReportCell[] = [], threshold = 5,
  roadview: RoadviewCoverage = {}) {
  const roads = data.roads.map(road => {
    const chainage = [0]
    for (let i = 1; i < road.line.length; i++) chainage.push(chainage[i - 1] + distance(road.line[i - 1], road.line[i]))
    return { road, chainage, corners: cornerPositions(road.line, chainage), reports: 0 }
  })
  for (const report of reports) {
    let closest: typeof roads[number] | undefined
    let away = 15
    for (const road of roads) {
      const next = projectToRoad(report.point, road.road.line, road.chainage).away
      if (next < away) { closest = road; away = next }
    }
    if (closest) closest.reports += report.count
  }

  return roads.map(({ road, chainage, corners, reports }) => {
    const nearby = data.lights.map(light => ({ light, ...projectToRoad(light.point, road.line, chainage) })).filter(light => light.away <= 5)
    const active = nearby.filter(({ light }) => light.state === 'on' || (light.state === 'decorative' && light.underLux !== undefined))
    const samples = sampleLine(road.line, 1).samples.map(({ point, meters }) => {
      const estimate = active.length ? active.reduce((sum, { light, away, at }) => {
        const turns = corners.filter(corner => (corner > at && corner <= meters) || (corner < at && corner >= meters)).length
        return sum + surveyLightContribution(light.underLux ?? settings.fallbackLux, Math.hypot(away, meters - at), turns, settings)
      }, 0) : null
      const capped = estimate !== null && roadview[road.id] === 'absent' ? Math.min(10, estimate) : estimate
      return { point, meters, estimate: capped }
    })
    const values = samples.flatMap(sample => sample.estimate === null ? [] : [sample.estimate])
    const readingsNearRoad = data.readings.filter(reading => projectToRoad(reading.point, road.line, chainage).away <= 3)
    const modeledMin = values.length ? Math.min(...values) : null
    const modeledMax = values.length ? Math.max(...values) : null
    const observedDark = road.observedLux === undefined && !readingsNearRoad.length ? null :
      (road.observedLux?.[0] ?? Infinity) < threshold || readingsNearRoad.some(reading => reading.lux < threshold)
    return { road, samples, modeledMin, modeledMax, observedDark, reports, readingsNearRoad, cornerCount: corners.length,
      roadview: roadview[road.id] ?? 'unknown',
      length: chainage.at(-1)!, onLights: active.length, offLights: nearby.filter(({ light }) => light.state === 'off').length,
      supportCandidate: Boolean(road.improvement) || observedDark === true, patrolCandidate: reports > 0 }
  })
}

export type SurveyResult = ReturnType<typeof calculateSurvey>[number]

export function surveyCsv(data: SurveyData, results: SurveyResult[], settings: SurveySettings, threshold: number) {
  const header = 'segment_id,segment_name,survey_date,source,location_quality,length_m,observed_min_lux,observed_max_lux,point_lux,estimated_min_lux,estimated_max_lux,roadview_sample_status,turns,active_lights,off_lights,community_reports,field_improvement,support_candidate,patrol_candidate,threshold_lux,fallback_lux,target_at_5m,corner_transmission,notes,geometry_geojson'
  const decimal = (value: number | null) => value === null ? '' : Number(value.toFixed(3))
  return [header, ...results.map(({ road, length, modeledMin, modeledMax, readingsNearRoad, roadview, cornerCount, onLights, offLights, reports, supportCandidate, patrolCandidate }) => [
    road.id, road.name, data.date, road.source, 'PDF_정합_검토용', decimal(length), road.observedLux?.[0], road.observedLux?.[1],
    readingsNearRoad.map(reading => reading.lux).join('|'), decimal(modeledMin), decimal(modeledMax), roadview, cornerCount, onLights, offLights, reports, Boolean(road.improvement),
    supportCandidate, patrolCandidate, threshold, settings.fallbackLux, settings.darknessAtFiveMeters, settings.cornerTransmission,
    road.note, JSON.stringify({ type: 'LineString', coordinates: road.line })
  ].map(value => {
    const text = String(value ?? '')
    return '"' + (typeof value === 'string' && /^[=+\-@\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
  }).join(','))].join('\r\n')
}
