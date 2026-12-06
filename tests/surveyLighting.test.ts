import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fromOffset } from '../src/lib/gis.ts'
import type { Point } from '../src/lib/gis.ts'
import { calculateSurvey, surveyCsv, surveyDefaults, surveyLightContribution, validateSurvey } from '../src/lib/surveyLighting.ts'

const anchor: Point = [127.1358, 35.8078]
const inMeters = (x: number, y: number) => fromOffset(anchor, x, y)
const sheet = 'PDF 1쪽 위'

test('observed drop at five meters and five percent corner multiplier are adjustable', () => {
  const direct = [0, 1, 2, 3, 4, 5].map(meters => surveyLightContribution(100, meters, 0, surveyDefaults))
  assert.equal(direct[0], 100)
  assert.ok(direct.every((value, index) => index === 0 || value < direct[index - 1]))
  assert.ok(Math.abs(direct[5] - 0.5) < 1e-9)
  assert.equal(surveyLightContribution(100, 3, 1, surveyDefaults), direct[3] * 0.05)
})

test('roadview limit affects estimates, leaving observed road and lamp measurements intact', () => {
  const data = validateSurvey({ date: '2026-11-30', readings: [],
    roads: [{ id: 'S', name: '테스트 보행로', line: [anchor, inMeters(3, 0), inMeters(3, 9)], source: sheet, observedLux: [15, 50] }],
    lights: [{ id: 'L', point: anchor, state: 'on', source: sheet },
      { id: 'X', point: inMeters(2, 0), state: 'off', underLux: 150, source: sheet },
      { id: '*', point: inMeters(3, 4), state: 'decorative', source: sheet }]
  })
  const [result] = calculateSurvey(data, surveyDefaults, [], 5, { S: 'absent' })
  assert.deepEqual(result.road.observedLux, [15, 50])
  assert.equal(result.modeledMax, 10)
  assert.equal(result.onLights, 1)
  assert.equal(result.offLights, 1)
  assert.equal(result.cornerCount, 1)
  assert.equal(result.supportCandidate, false)
  assert.equal(result.patrolCandidate, false)
  assert.match(surveyCsv(data, [result], surveyDefaults, 5), /"absent"/)
  assert.equal(calculateSurvey(data, surveyDefaults)[0].modeledMax, 100)
})

test('all ten PDF images contribute to the validated dataset and measured ranges preserve both readings', () => {
  const data = validateSurvey(JSON.parse(readFileSync(new URL('../src/data/yongmeori-survey.json', import.meta.url), 'utf8')))
  const all = [...data.roads, ...data.lights, ...data.readings].map(row => row.source).join(' · ')
  for (let page = 1; page <= 5; page++) {
    for (const side of ['위', '아래']) assert.ok(all.includes(`${page}쪽 ${side}`))
  }
  assert.ok(data.roads.some(road => road.observedLux?.join('/') === '0.15/0.15'))
  assert.ok(data.roads.some(road => road.observedLux?.join('/') === '15/50'))
  assert.ok(data.lights.some(light => light.state === 'decorative'))
})
