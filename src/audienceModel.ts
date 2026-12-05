import { distance, offset } from './gis.ts'
import type { Point } from './gis.ts'
import type { FieldSite } from './fieldMeasurements.ts'
import type { ReportCell } from './reportLocations.ts'
import type { SurveyData, SurveyLight, SurveyRoad } from './surveyLighting.ts'

export type Audience = 'child' | 'public'
export type Evidence = 'dark' | 'off' | 'report'
export type Priority = 'priority' | 'check' | 'unknown' | 'routine'
export interface InspectionItem {
  road: SurveyRoad
  minimumLux: number | null
  readingCount: number
  localSites: FieldSite[]
  offLights: SurveyLight[]
  reports: number
  evidence: Evidence[]
  priority: Priority
}
export interface RouteInspectionItem extends InspectionItem { routeLines: Point[][] }
// Survey coordinates are a PDF transcription. Allow a small lateral offset,
// but require the route to follow the surveyed direction, not merely cross it.
export const SURVEY_MATCH_METERS = 5

export function clipSurveyLine(route: readonly Point[], surveyed: readonly Point[]): Point[][] {
  const lines: Point[][] = []
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i]
    const [dx, dy] = offset(a, b), length = Math.hypot(dx, dy)
    if (length < 0.01) continue
    const intervals: [number, number][] = []
    for (let j = 1; j < surveyed.length; j++) {
      const [sx, sy] = offset(a, surveyed[j - 1]), [ex, ey] = offset(a, surveyed[j])
      const size = Math.hypot(ex - sx, ey - sy)
      if (size < 0.01) continue
      const ux = (ex - sx) / size, uy = (ey - sy) / size
      const along = dx * ux + dy * uy
      if (Math.abs(along) / length < Math.SQRT1_2) continue
      let lo = 0, hi = 1
      const constrain = (start: number, change: number, min: number, max: number) => {
        if (Math.abs(change) < 1e-9) return start >= min - 1e-6 && start <= max + 1e-6
        const first = (min - start) / change, second = (max - start) / change
        lo = Math.max(lo, Math.min(first, second)); hi = Math.min(hi, Math.max(first, second))
        return hi > lo
      }
      if (constrain(-sx * ux - sy * uy, along, 0, size) &&
        constrain(sx * uy - sy * ux, -dx * uy + dy * ux, -SURVEY_MATCH_METERS, SURVEY_MATCH_METERS) && hi > lo) intervals.push([lo, hi])
    }
    intervals.sort((a, b) => a[0] - b[0])
    const merged: [number, number][] = []
    for (const interval of intervals) {
      const previous = merged.at(-1)
      if (previous && interval[0] <= previous[1] + 1e-8) previous[1] = Math.max(previous[1], interval[1])
      else merged.push([...interval])
    }
    const at = (t: number): Point => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
    for (const [lo, hi] of merged) {
      const start = at(lo), end = at(hi), previous = lines.at(-1)
      if (previous && distance(previous.at(-1)!, start) < 0.01) previous.push(end)
      else lines.push([start, end])
    }
  }
  return lines.filter(line => line.reduce((sum, point, i) => sum + (i ? distance(line[i - 1], point) : 0), 0) >= 1)
}

export const priorityLabels: Record<Priority, string> = {
  priority: '우선 점검', check: '점검 필요', unknown: '자료 확인', routine: '정기 확인'
}
export const evidenceLabels: Record<Evidence, string> = {
  dark: '저조도 기록', off: '소등 기록', report: '시민 제보'
}

export function pointToLineDistance(point: Point, line: readonly Point[]) {
  let closest = Infinity
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = offset(point, line[i - 1])
    const [bx, by] = offset(point, line[i])
    const dx = bx - ax, dy = by - ay, squared = dx * dx + dy * dy
    const t = squared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / squared)) : 0
    closest = Math.min(closest, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return closest
}

export function buildInspectionItems(data: SurveyData, sites: FieldSite[], reports: ReportCell[], threshold = 5,
  routeLines?: ReadonlyMap<string, Point[][]>): InspectionItem[] {
  const roads = routeLines ? data.roads.filter(road => routeLines.has(road.id)) : data.roads
  const gap = (point: Point, road: SurveyRoad) => Math.min(...(routeLines?.get(road.id) ?? [road.line]).map(line => pointToLineDistance(point, line)))
  const counts = new Map<string, number>()
  for (const report of reports) {
    const nearest = roads.map(road => ({ road, gap: gap(report.point, road) }))
      .filter(item => item.gap <= 15).sort((a, b) => a.gap - b.gap || a.road.id.localeCompare(b.road.id))[0]
    if (nearest) counts.set(nearest.road.id, (counts.get(nearest.road.id) ?? 0) + report.count)
  }
  return roads.map<InspectionItem>(road => {
    const nearby = data.readings.filter(reading => gap(reading.point, road) <= 3)
    const verified = sites.filter(site => site.status !== 'review' && gap(site.point, road) <= 5)
    const values = [...(road.observedLux ?? []), ...nearby.map(reading => reading.lux), ...verified.map(site => site.median)]
    const minimumLux = values.length ? Math.min(...values) : null
    const offLights = data.lights.filter(light => light.state === 'off' && gap(light.point, road) <= 5)
    const reportCount = counts.get(road.id) ?? 0
    const evidence: Evidence[] = []
    if (minimumLux !== null && minimumLux < threshold) evidence.push('dark')
    if (offLights.length) evidence.push('off')
    if (reportCount) evidence.push('report')
    return { road, minimumLux, localSites: verified, readingCount: nearby.length + verified.length + Number(Boolean(road.observedLux)),
      offLights, reports: reportCount, evidence,
      priority: evidence.length >= 2 ? 'priority' : evidence.length ? 'check' : minimumLux === null ? 'unknown' : 'routine' }
  })
}

export function sortInspectionItems(items: InspectionItem[]) {
  const order: Record<Priority, number> = { priority: 0, check: 1, unknown: 2, routine: 3 }
  return [...items].sort((a, b) => order[a.priority] - order[b.priority] || b.evidence.length - a.evidence.length ||
    (a.minimumLux ?? Infinity) - (b.minimumLux ?? Infinity) || b.reports - a.reports || a.road.id.localeCompare(b.road.id))
}

export function routeAttention(line: Point[], items: InspectionItem[]) {
  return items.filter(item => item.evidence.length && clipSurveyLine(line, item.road.line).length > 0)
}

export function buildRouteInspectionItems(route: Point[], data: SurveyData, sites: FieldSite[], reports: ReportCell[], threshold = 5): RouteInspectionItem[] {
  const geometry = new Map(data.roads.map(road => [road.id, clipSurveyLine(route, road.line)] as const).filter(([, lines]) => lines.length))
  return sortInspectionItems(buildInspectionItems(data, sites, reports, threshold, geometry))
    .map(item => ({ ...item, routeLines: geometry.get(item.road.id)! }))
}
