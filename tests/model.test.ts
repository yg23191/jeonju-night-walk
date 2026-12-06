import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { distance, sampleLine, fromOffset } from '../src/lib/gis.ts'
import { inWansan } from '../src/lib/wansan.ts'
import { findWalkingPath } from '../src/lib/walkingNetwork.ts'
import { placeLabel } from '../src/lib/locationData.ts'
import { reportCell, reportCellKey } from '../src/lib/reportLocations.ts'
import { defaultFieldRules, fieldCsv, mergeFieldReadings, readFieldCsv, readFieldCsvBytes, summarizeFieldReadings } from '../src/lib/fieldMeasurements.ts'

test('field CSV imports Korean site names in UTF-8 and Windows Korean encoding', () => {
  const prefix = 'id,longitude,latitude,lux,measured_at,site_name\r\nWS-01,127.1468,35.8244,3,2026-11-26T20:00:00+09:00,'
  const encoder = new TextEncoder()
  const utf8 = encoder.encode(`\uFEFF${prefix}전주`)
  const koreanBytes = Uint8Array.from([...encoder.encode(prefix), 0xc0, 0xfc, 0xc1, 0xd6])
  assert.equal(readFieldCsvBytes(utf8.buffer)[0].siteName, '전주')
  assert.deepEqual(readFieldCsvBytes(koreanBytes.buffer), readFieldCsvBytes(utf8.buffer))
  assert.throws(() => readFieldCsvBytes(Uint8Array.of(0xff).buffer), /CSV UTF-8/)
})

test('field readings use the median of the latest comparable repeats and round-trip through CSV', () => {
  const csv = `id,longitude,latitude,lux,measured_at,height_m,direction,repeat_no
WS-01,127.1468,35.8244,1.5,2026-11-26T20:00:00+09:00,1,수평·위쪽,1
WS-01,127.1468,35.8244,4,2026-11-26T20:00:00+09:00,1,수평·위쪽,2
WS-01,127.1468,35.8244,8,2026-11-26T20:00:00+09:00,1,수평·위쪽,3
WS-01,127.1468,35.8244,80,2026-11-26T19:00:00+09:00,1,수평·위쪽,1`
  const readings = readFieldCsv(csv)
  assert.deepEqual(readFieldCsv(fieldCsv(readings)),readings)
  assert.equal(mergeFieldReadings(readings,readings).length,4)
  const [site] = summarizeFieldReadings(readings,defaultFieldRules)
  assert.equal(site.median,4)
  assert.equal(site.count,3)
  assert.equal(site.status,'dark')
  assert.equal(summarizeFieldReadings(readings,{threshold:4,minReadings:3})[0].status,'above')
  assert.equal(summarizeFieldReadings(readings.slice(0,2),defaultFieldRules)[0].status,'review')
  assert.throws(() => readFieldCsv(csv.replace('127.1468','126.978')),/완산구/)
  assert.throws(() => readFieldCsv(csv.replace('2026-11-26','2099-11-26')),/측정 시각/)
  assert.throws(() => readFieldCsv(csv.replace('2026-11-26','2026-04-31')),/측정 시각/)
  assert.throws(() => readFieldCsv(csv + ',extra'),/열 개수/)

  const corrected = { ...readings[0], lux: 9 }
  assert.throws(() => mergeFieldReadings(readings,[corrected]),/이미 저장된 측정/)
  assert.equal(summarizeFieldReadings(readings,defaultFieldRules)[0].median,4)

  const formulaFields = [{...readings[0], id: '=WS-01', direction: "'+위쪽", siteName: '=경기전 서쪽 보행로'}]
  const backup = fieldCsv(formulaFields)
  assert.ok(backup.includes("'=WS-01"))
  assert.deepEqual(readFieldCsv(backup),formulaFields)

  const namedReading = { ...readings[0], siteName: '경기전 서쪽 보행로' }
  const named = mergeFieldReadings(readings, [namedReading])
  assert.equal(named.length, readings.length)
  assert.deepEqual(mergeFieldReadings(named, readings), named)
  assert.equal(summarizeFieldReadings(named, defaultFieldRules)[0].siteName, namedReading.siteName)
  assert.equal(summarizeFieldReadings([...named, { ...readings[2], repeat: 4, siteName: '경기전 서쪽 횡단보도' }],
    defaultFieldRules)[0].siteName, '경기전 서쪽 횡단보도')
  assert.throws(() => mergeFieldReadings(named, [{ ...namedReading, siteName: '다른 이름' }]), /이미 저장된 측정/)

  const mixed = [...readings, {...readings[0], direction:'수직·진행 방향', repeat:4}]
  const [review] = summarizeFieldReadings(mixed,defaultFieldRules)
  assert.equal(review.status,'review')
  assert.match(review.reviewReason!,/서로 다른 센서 조건/)
  assert.deepEqual(summarizeFieldReadings([...mixed].reverse(),defaultFieldRules),[review])
})


test('public report cells are coarse, consistent and limited to Wansan', () => {
  const a = reportCell([127.14682,35.82430])
  const b = reportCell([127.14681,35.82432])
  assert.ok(a && b)
  assert.equal(reportCellKey(a),reportCellKey(b))
  assert.deepEqual(reportCell(a),a)
  assert.equal(reportCell([127.161,35.849]),undefined)
  assert.equal(reportCell([127.1468,'35.8244']),undefined)
})

test('endpoint labels prefer the selected name and identify nearby public places', () => {
  const place = [['전주시청','government',[127.1468,35.8244]]] as const
  assert.equal(placeLabel([127.1468,35.8244],[...place]),'전주시청')
  assert.equal(placeLabel([127.1469,35.8244],[...place]),'전주시청 인근')
  assert.equal(placeLabel([127.1469,35.8244],[...place],'선택한 장소'),'선택한 장소')
  assert.equal(placeLabel([127.131,35.81],[...place]),'이름이 등록되지 않은 지점')
})

test('actual point selection is limited to Wansan-gu', () => {
  assert.equal(inWansan([127.148, 35.824]), true)
  assert.equal(inWansan([127.161, 35.849]), false)
  assert.equal(inWansan([126.978, 37.566]), false)
})

test('the example can be routed through the Wansan-gu walking network', () => {
  const network = JSON.parse(readFileSync(new URL('../public/data/wansan-walking.json', import.meta.url), 'utf8'))
  const route = findWalkingPath(network,[127.147983,35.824229],[127.149739,35.815119])
  assert.ok(route && route.meters > 800 && route.line.length > 3)
  assert.ok(route.line.every(inWansan))
  assert.equal(findWalkingPath(network,[126.978,37.566],[127.15015,35.81613]),undefined)
})

const world=(x:number,y:number)=>fromOffset([127.1358,35.8078],x,y)

test('5 m sampling follows a bend and includes both exact endpoints', () => {
  const a = world(-120, 0), b = world(-108, 0), c = world(-108, 11)
  const { samples, midpoints, length } = sampleLine([a,a,b,c])
  assert.deepEqual(samples[0].point,a)
  assert.deepEqual(samples.at(-1)?.point,c)
  assert.deepEqual(samples.slice(0,-1).map(p => p.meters),[0,5,10,15,20])
  assert.equal(samples[3].point[0],b[0])
  assert.ok(length > 22.9 && length < 23.1)
  assert.equal(midpoints.length,samples.length-1)
  assert.ok(distance(samples[3].point,b) < 3.1)
})

