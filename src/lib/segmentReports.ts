import { edgePoint, NETWORK_VERSION } from './roadGraph.ts'
import type { RoadGraph, RoadPart } from './roadGraph.ts'
import type { Point } from './gis.ts'
import { inWansan } from './wansan.ts'
import { reportSettings } from './settings.ts'

export type ReportReason = 'dark' | 'uneasy' | 'both'
export const reasonLabels = { dark: '어두워요', uneasy: '지나가기 불안해요', both: '둘 다' }
export const reviewStates = ['미검토', '현장 확인 예정', '확인 완료', '조치 진행', '조치 완료'] as const
export const actionTypes = ['보안등 점검·수리', '추가 조명 검토', '순찰 협의', '재측정'] as const
export interface SegmentReport { id: string; client: string; reason: ReportReason; parts: RoadPart[]; createdAt: string; updatedAt?: string; deleted?: boolean }
export interface ReviewRecord {
  unitId: string; status: typeof reviewStates[number]; action: string; note: string; updatedAt: string; officer: string; version: number
  lux: number | null; measuredAt: string; lightStatus: 'unknown' | 'on' | 'off' | 'broken'; confirmedAt: string
}
export interface SegmentAggregate {
  id: string; unitId: string; edgeId: string; start: number; end: number; length: number; line: [Point, Point]
  count: number; days: number; latest: string; reasons: Record<ReportReason, number>; rank: number; name?: string; review?: ReviewRecord
}
export interface AggregateQuery { from: string; to: string; binMeters: number }
export const dayInKorea = (time: string | number | Date) => new Date(new Date(time).getTime() + 9 * 3600000).toISOString().slice(0, 10)
export function recentQuery(days: number = reportSettings.defaultDays, now: string | number | Date = new Date()): AggregateQuery {
  const to = dayInKorea(now)
  return { from: new Date(Date.parse(to + 'T00:00:00Z') - (days - 1) * 86400000).toISOString().slice(0, 10), to, binMeters: reportSettings.defaultBinMeters }
}
export function validateQuery(query: AggregateQuery) {
  const validDay = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s
  if (!validDay(query.from) || !validDay(query.to) || query.from > query.to || Date.parse(query.to) - Date.parse(query.from) > reportSettings.maxRangeDays * 86400000 ||
    !Number.isFinite(query.binMeters) || query.binMeters < reportSettings.minBinMeters || query.binMeters > reportSettings.maxBinMeters) throw new Error('invalid_query')
  return query
}
export function validateParts(graph: RoadGraph, input: unknown): RoadPart[] {
  if (!Array.isArray(input) || !input.length || input.length > 200) throw new Error('invalid_parts')
  let total = 0
  const parts = input.map(part => {
    const edge = graph.byId.get(part?.edgeId)
    if (!edge || !Number.isFinite(part.start) || !Number.isFinite(part.end) || part.start < 0 || part.end > edge.meters + .01 || part.end - part.start < .1) throw new Error('invalid_parts')
    if (!inWansan(edgePoint(edge,part.start)) || !inWansan(edgePoint(edge,part.end))) throw new Error('invalid_parts')
    total += part.end - part.start
    return { edgeId: edge.id, start: Math.round(part.start * 1000) / 1000, end: Math.min(edge.meters, Math.round(part.end * 1000) / 1000) }
  })
  if (total > 1000) throw new Error('invalid_parts')
  return parts
}

export function aggregateReports(graph: RoadGraph, reports: SegmentReport[], query: AggregateQuery): SegmentAggregate[] {
  validateQuery(query)
  const grouped = new Map<string, { part: RoadPart; report: SegmentReport; day: string }[]>()
  const ids = new Set<string>()
  for (const report of reports) {
    if (ids.has(report.id)) continue
    ids.add(report.id)
    const day = dayInKorea(report.createdAt)
    if (report.deleted || day < query.from || day > query.to) continue
    for (const part of report.parts) {
      if (!graph.byId.has(part.edgeId)) continue
      grouped.set(part.edgeId, [...(grouped.get(part.edgeId) ?? []), { part, report, day }])
    }
  }
  const rows: SegmentAggregate[] = []
  for (const [edgeId, entries] of grouped) {
    const edge = graph.byId.get(edgeId)!
    // Exact report endpoints subdivide the nominal bins: a partial overlap never
    // increments an entire 10 m bin or an adjacent parallel road.
    const breaks = new Set<number>()
    for (const { part } of entries) {
      breaks.add(part.start); breaks.add(part.end)
      for (let at = Math.ceil(part.start / query.binMeters) * query.binMeters; at < part.end; at += query.binMeters) breaks.add(at)
    }
    const positions = [...breaks].sort((a, b) => a - b)
    for (let i = 1; i < positions.length; i++) {
      const start = positions[i - 1], end = positions[i], middle = (start + end) / 2
      if (end - start < .001) continue
      const covering = entries.filter(({ part }) => part.start <= middle && part.end > middle)
      const owners = new Map<string, typeof covering>()
      for (const entry of covering) {
        const key = entry.report.client + ':' + entry.day
        owners.set(key, [...(owners.get(key) ?? []), entry])
      }
      if (!owners.size) continue
      const reasons = { dark: 0, uneasy: 0, both: 0 }
      for (const entries of owners.values()) {
        const labels = new Set(entries.map(e => e.report.reason))
        const reason = labels.has('both') || (labels.has('dark') && labels.has('uneasy')) ? 'both' : entries[0].report.reason
        reasons[reason]++
      }
      const latest = covering.reduce((latest, e) => e.report.createdAt > latest ? e.report.createdAt : latest, '')
      const unitId = `${edgeId}:${query.binMeters}:${Math.floor((start + .00001) / query.binMeters)}`
      rows.push({ id: `${unitId}:${start.toFixed(3)}-${end.toFixed(3)}`, unitId, edgeId, start, end, length: end - start,
        line: [edgePoint(edge, start), edgePoint(edge, end)], count: owners.size, days: new Set(covering.map(e => e.day)).size, latest, reasons, rank: 0 })
    }
  }
  rows.sort((a, b) => b.count - a.count || b.days - a.days || b.latest.localeCompare(a.latest) || a.id.localeCompare(b.id))
  return rows.map((row, index) => ({ ...row, rank: index + 1 }))
}

const csvCell = (value: unknown) => '"' + String(value ?? '').replace(/^([=+\-@\t\r\n])/, "'$1").replaceAll('"', '""') + '"'
export function rankingCsv(rows: SegmentAggregate[], query: AggregateQuery, generatedAt: string) {
  const headers = ['rank','id','road_name','length_m','report_count','report_days','latest_report','dark','uneasy','both','status','action','note','lux','measured_at','light_status','confirmed_at','from','to','bin_m','generated_at','network_version','count_rule']
  return '\uFEFF' + [headers, ...rows.map(r => [r.rank,r.id,r.name ?? r.edgeId,Number(r.length.toFixed(3)),r.count,r.days,r.latest,r.reasons.dark,r.reasons.uneasy,r.reasons.both,
    r.review?.status ?? '미검토',r.review?.action,r.review?.note,r.review?.lux,r.review?.measuredAt,r.review?.lightStatus ?? 'unknown',r.review?.confirmedAt,query.from,query.to,query.binMeters,generatedAt,NETWORK_VERSION,'browser+KST_day+overlapping_road_interval'])].map(row => row.map(csvCell).join(',')).join('\r\n')
}
export function rankingGeoJson(rows: SegmentAggregate[], query: AggregateQuery, generatedAt: string) {
  return { type: 'FeatureCollection', metadata: { ...query, generatedAt, networkVersion: NETWORK_VERSION, rule: 'browser+KST_day+overlapping_road_interval', pointReportsIncluded: false },
    features: rows.map(({ line, ...properties }) => ({ type: 'Feature', id: properties.id, properties, geometry: { type: 'LineString', coordinates: line } })) }
}
