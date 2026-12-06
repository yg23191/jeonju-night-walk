import assert from 'node:assert/strict'
import test from 'node:test'
import { distance, fromOffset } from '../src/lib/gis.ts'
import type { Point } from '../src/lib/gis.ts'
import { clipSurveyLine, pointToLineDistance } from '../src/lib/routeGeometry.ts'

const origin: Point = [127.1358, 35.8078]
const point = (x: number, y: number) => fromOffset(origin, x, y)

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
