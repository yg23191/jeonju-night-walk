import assert from 'node:assert/strict'
import test from 'node:test'
import { distance, fromOffset } from '../src/gis.ts'
import type { Point } from '../src/gis.ts'
import { buildInspectionItems, buildRouteInspectionItems, clipSurveyLine, pointToLineDistance, routeAttention, sortInspectionItems } from '../src/audienceModel.ts'
import type { FieldSite } from '../src/fieldMeasurements.ts'
import type { SurveyData } from '../src/surveyLighting.ts'

const origin: Point = [127.1358, 35.8078]
const point = (x: number, y: number) => fromOffset(origin, x, y)
const road = (id: string, y: number) => ({ id, name: id, line: [point(0, y), point(100, y)], source: '조사 원본' })
const data = (roads = [road('A', 0)]): SurveyData => ({ date: '2026-11-30', roads, lights: [], readings: [] })

test('missing measurements remain unknown and are never treated as bright or zero lux', () => {
  const [item] = buildInspectionItems(data(), [], [])
  assert.equal(item.minimumLux, null)
  assert.equal(item.priority, 'unknown')
  assert.deepEqual(item.evidence, [])
})

test('unreviewed field readings cannot establish darkness; valid readings use the configured threshold', () => {
  const site: FieldSite = { id: 'F', point: point(10, 0), median: 2, count: 1, measuredAt: '2026-12-05T00:00:00Z',
    heightM: null, direction: '', status: 'review', reviewReason: '조건 미확인' }
  assert.equal(buildInspectionItems(data(), [site], [])[0].minimumLux, null)
  const reviewed: FieldSite = { ...site, heightM: 1, direction: '수평·위쪽', count: 3, status: 'dark' }
  assert.deepEqual(buildInspectionItems(data(), [reviewed], [])[0].evidence, ['dark'])
  assert.deepEqual(buildInspectionItems(data(), [reviewed], [], 1)[0].evidence, [])
  assert.equal(buildInspectionItems(data(), [reviewed], [], 1)[0].priority, 'routine')
})

test('a report contributes only to the nearest road and distant reports are ignored', () => {
  const items = buildInspectionItems(data([road('A', 0), road('B', 20)]), [], [
    { point: point(25, 1), count: 3 }, { point: point(50, 200), count: 10 }
  ])
  assert.equal(items[0].reports, 3)
  assert.equal(items[1].reports, 0)
  assert.equal(items.reduce((sum, item) => sum + item.reports, 0), 3)
})

test('only nearby recorded off lamps contribute to the off-light signal', () => {
  const survey = data()
  survey.lights = [
    { id: 'off', point: point(20, 1), state: 'off', source: '조사' },
    { id: 'on', point: point(30, 1), state: 'on', source: '조사' },
    { id: 'decorative', point: point(40, 1), state: 'decorative', source: '조사' },
    { id: 'far-off', point: point(50, 40), state: 'off', source: '조사' }
  ]
  const [item] = buildInspectionItems(survey, [], [])
  assert.deepEqual(item.offLights.map(light => light.id), ['off'])
  assert.deepEqual(item.evidence, ['off'])
  assert.equal(item.minimumLux, null)
})

test('multiple independent evidence types rank first without mutating source records', () => {
  const survey = data([road('unknown', 0), road('dark', 20), road('multiple', 40)])
  survey.roads[1].observedLux = [0.5, 1]
  survey.roads[2].observedLux = [2, 4]
  survey.lights = [{ id: 'L', point: point(50, 40), state: 'off', source: '조사' }]
  const original = JSON.stringify(survey)
  const sorted = sortInspectionItems(buildInspectionItems(survey, [], []))
  assert.deepEqual(sorted.map(item => item.road.id), ['multiple', 'dark', 'unknown'])
  assert.equal(sorted[0].priority, 'priority')
  assert.equal(JSON.stringify(survey), original)
})

test('route attention contains only nearby evidence and does not imply full route coverage', () => {
  const survey = data([road('near', 0), road('far', 80), road('no-record', 5)])
  survey.roads[0].observedLux = [1, 2]
  survey.roads[1].observedLux = [0.1, 0.2]
  const items = buildInspectionItems(survey, [], [])
  assert.deepEqual(routeAttention([point(0, 3), point(100, 3)], items).map(item => item.road.id), ['near'])
  assert.deepEqual(routeAttention([], items), [])
  assert.ok(Math.abs(pointToLineDistance(point(50, 10), survey.roads[0].line) - 10) < 0.01)
})

test('only the overlapping part is cut from the chosen route, preserving the route coordinates', () => {
  const route = [point(0, 2), point(50, 2), point(100, 2)]
  const surveyLine = [point(20, 0), point(70, 0)]
  const original = JSON.stringify([route, surveyLine])
  const [part] = clipSurveyLine(route, surveyLine)
  assert.equal(part.length, 3)
  assert.ok(distance(part[0], point(20, 2)) < 0.01)
  assert.ok(distance(part.at(-1)!, point(70, 2)) < 0.01)
  assert.ok(part.every(p => pointToLineDistance(p, route) < 0.01))
  assert.equal(JSON.stringify([route, surveyLine]), original)
})

test('crossings, nearby separate roads, missing endpoints and zero-length routes show no survey', () => {
  const surveyed = [point(0, 0), point(100, 0)]
  for (const route of [[], [point(10, 0)], [point(10, 0), point(10, 0)],
    [point(50, -30), point(50, 30)], [point(0, 6), point(100, 6)], [point(110, 0), point(140, 0)]]) {
    assert.deepEqual(clipSurveyLine(route, surveyed), [])
    assert.deepEqual(buildRouteInspectionItems(route, data(), [], []), [])
  }
})

test('reverse routes and gaps are preserved without joining unobserved sections', () => {
  const surveyed = [point(0, 0), point(100, 0)]
  const reverse = clipSurveyLine([point(80, 0), point(20, 0)], surveyed)
  assert.ok(distance(reverse[0][0], point(80, 0)) < 0.01)
  assert.ok(distance(reverse[0].at(-1)!, point(20, 0)) < 0.01)
  const parts = clipSurveyLine([point(0, 0), point(30, 0), point(30, 30), point(70, 30), point(70, 0), point(100, 0)], surveyed)
  assert.equal(parts.length, 2)
  assert.ok(distance(parts[0].at(-1)!, point(30, 0)) < 0.01)
  assert.ok(distance(parts[1][0], point(70, 0)) < 0.01)
})

test('point evidence outside the visible route part is excluded, including gaps', () => {
  const survey = data()
  survey.lights = [{ id: 'outside', point: point(90, 0), state: 'off', source: 'survey' }]
  survey.readings = [{ id: 'outside', point: point(85, 0), lux: 0.1, source: 'survey' }]
  const [item] = buildRouteInspectionItems([point(0, 0), point(30, 0)], survey, [], [{ point: point(90, 0), count: 5 }])
  assert.equal(item.minimumLux, null)
  assert.deepEqual(item.offLights, [])
  assert.equal(item.reports, 0)
  assert.equal(item.priority, 'unknown')
  const gapped = buildRouteInspectionItems([point(0, 0), point(30, 0), point(30, 30), point(70, 30), point(70, 0), point(100, 0)], survey, [], [{ point: point(50, 0), count: 7 }])
  assert.equal(gapped[0].reports, 0)
})
