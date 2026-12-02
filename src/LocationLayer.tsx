import { useEffect, useRef } from 'react'
import type { loadKakaoMap } from './KakaoMap.tsx'
import type { Building, Place } from './locationData.ts'
import type { Point } from './gis.ts'
import type { Estimate } from './light.ts'
import type { RouteLighting } from './routeLighting.ts'
import type { ReportCell } from './reportLocations.ts'
import type { CrimeImage } from './useCrimeMap.ts'
import type { FieldSite } from './fieldMeasurements.ts'
import type { SurveyData, SurveyResult } from './surveyLighting.ts'
import type { SurveyLayers } from './SurveyPanel.tsx'
import { wansanBoundary } from './wansan.ts'

type SDK = Awaited<ReturnType<typeof loadKakaoMap>>
export type MapInstance = { maps: SDK; map: InstanceType<SDK['Map']> }
export const LOW_POINT_LEVEL = 3

function pixels({ map, maps }: MapInstance) {
  const projection = map.getProjection()
  return ([lng, lat]: Point) => projection.containerPointFromCoords(new maps.LatLng(lat, lng))
}

export function pickLowLight(instance: MapInstance, lighting: RouteLighting, position: Point): Estimate | undefined {
  const pixel = pixels(instance)
  const target = pixel(position)
  let nearest: Estimate | undefined
  let minPixels = 13
  if (instance.map.getLevel() <= LOW_POINT_LEVEL) {
    for (const sample of lighting.low) {
      const { x, y } = pixel(sample.point)
      const gap = Math.hypot(x - target.x, y - target.y)
      if (gap < minPixels) {
        minPixels = gap
        nearest = sample
      }
    }
    return nearest
  }
  for (const { line, candidate } of lighting.segments) {
    let a = pixel(line[0])
    for (const point of line.slice(1)) {
      const b = pixel(point)
      const dx = b.x - a.x, dy = b.y - a.y
      const squared = dx * dx + dy * dy
      const fraction = squared ? Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / squared)) : 0
      const gap = Math.hypot(target.x - (a.x + fraction * dx), target.y - (a.y + fraction * dy))
      if (gap < minPixels) {
        minPixels = gap
        nearest = candidate
      }
      a = b
    }
  }
  return nearest
}

export function pickDarkReport(instance: MapInstance, reports: ReportCell[], position: Point) {
  const pixel = pixels(instance)
  const target = pixel(position)
  let closest = 13
  let selected: ReportCell | undefined
  for (const report of reports) {
    const { x, y } = pixel(report.point)
    const gap = Math.hypot(x - target.x, y - target.y)
    if (gap < closest) {
      closest = gap
      selected = report
    }
  }
  return selected
}

export function pickFieldSite(instance: MapInstance, sites: FieldSite[], position: Point) {
  const pixel = pixels(instance)
  const target = pixel(position)
  let closest = 13
  let selected: FieldSite | undefined
  for (const site of sites) {
    const { x, y } = pixel(site.point)
    const gap = Math.hypot(x - target.x, y - target.y)
    if (gap < closest) { closest = gap; selected = site }
  }
  return selected
}

export function pickSurveyRoad(instance: MapInstance, results: SurveyResult[], point: Point) {
  const pixel = pixels(instance)
  const target = pixel(point)
  let closest = 10
  let selected: { result: SurveyResult; sample: SurveyResult['samples'][number] } | undefined
  for (const result of results) {
    for (const sample of result.samples) {
      const { x, y } = pixel(sample.point)
      const gap = Math.hypot(x - target.x, y - target.y)
      if (gap < closest) { closest = gap; selected = { result, sample } }
    }
  }
  return selected
}

export function pickSurveyLight(instance: MapInstance, data: SurveyData, point: Point) {
  const pixel = pixels(instance)
  const target = pixel(point)
  let closest = 10
  let selected: SurveyData['lights'][number] | undefined
  for (const light of data.lights) {
    const { x, y } = pixel(light.point)
    const gap = Math.hypot(x - target.x, y - target.y)
    if (gap < closest) { closest = gap; selected = light }
  }
  return selected
}

interface Props {
  instance: MapInstance
  buildings: Building[]
  places: Place[]
  lighting?: RouteLighting
  selected?: Estimate
  crime?: CrimeImage
  reports?: ReportCell[]
  reportPreview?: Point
  fieldSites?: FieldSite[]
  fieldPreview?: Point
  fieldLocation?: Point
  selectedField?: string
  publicLamps?: Point[]
  survey?: { data: SurveyData; results: SurveyResult[]; layers: SurveyLayers; selected?: string }
}

export function LocationLayer({ instance, buildings, places, lighting, selected, crime, reports, reportPreview,
  fieldSites, fieldPreview, fieldLocation, selectedField, publicLamps, survey }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current!
    const context = canvas.getContext('2d')
    if (!context) return
    const { map, maps } = instance
    let frame = 0

    function draw() {
      frame = 0
      const { clientWidth: width, clientHeight: height } = canvas
      const scale = window.devicePixelRatio || 1
      if (canvas.width !== Math.round(width * scale)) canvas.width = Math.round(width * scale)
      if (canvas.height !== Math.round(height * scale)) canvas.height = Math.round(height * scale)
      const ctx = context!
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, width, height)
      const bounds = map.getBounds()
      const sw = bounds.getSouthWest(), ne = bounds.getNorthEast()
      const west = sw.getLng(), south = sw.getLat(), east = ne.getLng(), north = ne.getLat()
      const pixel = pixels(instance)
      const level = map.getLevel()

      if (level <= 5) {
        ctx.fillStyle = '#735bc43d'
        ctx.strokeStyle = '#5b3cad85'
        ctx.lineWidth = 0.75
        for (const [[xmin, ymin, xmax, ymax], polygons] of buildings) {
          if (xmax < west || xmin > east || ymax < south || ymin > north) continue
          ctx.beginPath()
          for (const polygon of polygons) {
            for (const ring of polygon) {
              ring.forEach((point, i) => {
                const { x, y } = pixel(point)
                if (i === 0) ctx.moveTo(x, y)
                else ctx.lineTo(x, y)
              })
              ctx.closePath()
            }
          }
          ctx.fill('evenodd')
          ctx.stroke()
        }
      }
      if (crime) {
        const [minLng, minLat, maxLng, maxLat] = crime.bounds
        const topLeft = pixel([minLng, maxLat])
        const topRight = pixel([maxLng, maxLat])
        const bottomLeft = pixel([minLng, minLat])
        ctx.save()
        ctx.beginPath()
        for (const ring of wansanBoundary) {
          ring.forEach((point, index) => {
            const { x, y } = pixel(point)
            if (index === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          })
          ctx.closePath()
        }
        ctx.clip('evenodd')
        ctx.transform(topRight.x - topLeft.x, topRight.y - topLeft.y,
          bottomLeft.x - topLeft.x, bottomLeft.y - topLeft.y, topLeft.x, topLeft.y)
        ctx.drawImage(crime.image, 0, 0, 1, 1)
        ctx.restore()
      }
      function dot(point: Point, radius: number, color: string) {
        if (point[0] < west || point[0] > east || point[1] < south || point[1] > north) return
        const { x, y } = pixel(point)
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1
      if (level <= 6) {
        for (const [, , point] of places) dot(point, 3, '#086a80')
        const lampSize = level <= 4 ? 5 : 3
        ctx.fillStyle = '#996900'
        for (const point of publicLamps ?? []) {
          if (point[0] < west || point[0] > east || point[1] < south || point[1] > north) continue
          const { x, y } = pixel(point)
          ctx.fillRect(x - lampSize / 2, y - lampSize / 2, lampSize, lampSize)
        }
      }
      if (lighting) {
        if (level <= LOW_POINT_LEVEL) {
          for (const point of lighting.lamps) dot(point, 4, '#d6930d')
          for (const { point } of lighting.unknown) dot(point, 3, '#7c8593')
          for (const { point } of lighting.low) dot(point, 4, '#e8273c')
        } else {
          ctx.beginPath()
          for (const { line } of lighting.segments) {
            line.forEach((point, index) => {
              const { x, y } = pixel(point)
              if (index === 0) ctx.moveTo(x, y)
              else ctx.lineTo(x, y)
            })
          }
          ctx.lineJoin = 'round'
          ctx.lineCap = 'butt'
          ctx.strokeStyle = '#fff'
          ctx.lineWidth = 8
          ctx.stroke()
          ctx.strokeStyle = '#e8273c'
          ctx.lineWidth = 5.5
          ctx.stroke()
          ctx.strokeStyle = '#fff'
          ctx.lineWidth = 1
          for (const point of lighting.lamps) dot(point, 2.5, '#d6930d')
        }
        if (selected) {
          ctx.strokeStyle = '#fff'
          ctx.lineWidth = 2
          dot(selected.point, 7, '#b4112c')
        }
      }
      function reportMarker(point: Point, radius: number, preview: boolean, count = 1) {
        if (point[0] < west || point[0] > east || point[1] < south || point[1] > north) return
        const { x, y } = pixel(point)
        ctx.fillStyle = preview ? '#fff' : '#6432a0'
        ctx.strokeStyle = preview ? '#6432a0' : '#fff'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(x, y - radius)
        ctx.lineTo(x + radius, y)
        ctx.lineTo(x, y + radius)
        ctx.lineTo(x - radius, y)
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
        if (count > 1 && level <= 5) {
          ctx.font = '600 11px system-ui'
          ctx.strokeStyle = '#fff'
          ctx.lineWidth = 3
          ctx.strokeText(String(count), x + radius + 2, y + 3)
          ctx.fillStyle = '#41276a'
          ctx.fillText(String(count), x + radius + 2, y + 3)
        }
      }
      if (survey) {
        ctx.save()
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        const trace = (line: readonly Point[], color: string, weight: number, dash: number[] = []) => {
          ctx.beginPath()
          line.forEach((point, i) => {
            const { x, y } = pixel(point)
            if (i) ctx.lineTo(x, y)
            else ctx.moveTo(x, y)
          })
          ctx.strokeStyle = color
          ctx.lineWidth = weight
          ctx.setLineDash(dash)
          ctx.stroke()
        }
        for (const { road, samples } of survey.results) {
          if (road.id === survey.selected) trace(road.line, '#fff', 15)
          if (survey.layers.priority && road.improvement) trace(road.line, '#e7b400', 12)
          if (survey.layers.measured && road.observedLux) trace(road.line, '#b91d36', 8)
          if (survey.layers.modeled) {
            for (let i = 1; i < samples.length; i++) {
              const a = samples[i - 1], b = samples[i]
              if (a.estimate === null || b.estimate === null) continue
              const amount = Math.min(1, Math.log1p((a.estimate + b.estimate) / 2 * 5) / Math.log(501))
              trace([a.point, b.point], `hsl(${270 - amount * 220} 90% ${30 + amount * 32}%)`, 4)
            }
          }
          if (!road.observedLux && !road.improvement && survey.layers.measured) trace(road.line, '#596878', 2, [4, 4])
        }
        ctx.setLineDash([])
        if (survey.layers.measured) for (const reading of survey.data.readings) {
          ctx.strokeStyle = '#fff'
          ctx.lineWidth = 1
          dot(reading.point, 3.5, '#a81932')
        }
        if (survey.layers.lights) for (const light of survey.data.lights) {
          if (light.state === 'on') {
            ctx.strokeStyle = '#fff'
            ctx.lineWidth = 1.4
            dot(light.point, 4.5, '#08794b')
          } else {
            const { x, y } = pixel(light.point)
            if (x < 0 || x > width || y < 0 || y > height) continue
            if (light.state === 'off') {
              ctx.beginPath()
              ctx.moveTo(x - 4, y - 4)
              ctx.lineTo(x + 4, y + 4)
              ctx.moveTo(x + 4, y - 4)
              ctx.lineTo(x - 4, y + 4)
              ctx.strokeStyle = '#fff'
              ctx.lineWidth = 4
              ctx.stroke()
              ctx.strokeStyle = '#086740'
              ctx.lineWidth = 2
              ctx.stroke()
            } else {
              ctx.fillStyle = '#7a4900'
              ctx.strokeStyle = '#fff'
              ctx.lineWidth = 2
              ctx.font = 'bold 18px system-ui'
              ctx.strokeText('★', x - 8, y + 6)
              ctx.fillText('★', x - 8, y + 6)
            }
          }
        }
        ctx.restore()
      }
      for (const report of reports ?? []) reportMarker(report.point, 7, false, report.count)
      if (reportPreview) reportMarker(reportPreview, 10, true)
      function fieldMarker(point: Point, color: string, size: number) {
        if (point[0] < west || point[0] > east || point[1] < south || point[1] > north) return
        const { x, y } = pixel(point)
        ctx.fillStyle = color
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 2
        ctx.fillRect(x - size, y - size, size * 2, size * 2)
        ctx.strokeRect(x - size, y - size, size * 2, size * 2)
      }
      for (const site of fieldSites ?? []) {
        const color = site.status === 'dark' ? '#a80d2d' : site.status === 'above' ? '#0d7d6a' : '#657080'
        fieldMarker(site.point, color, site.id === selectedField ? 8 : 6)
      }
      if (fieldPreview) fieldMarker(fieldPreview, '#0e6d9e', 8)
      if (fieldLocation) {
        const { x, y } = pixel(fieldLocation)
        ctx.beginPath()
        ctx.arc(x, y, 7, 0, 2 * Math.PI)
        ctx.fillStyle = '#133653'
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 3
        ctx.fill()
        ctx.stroke()
      }
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw)
    }

    const resize = new ResizeObserver(schedule)
    resize.observe(canvas)
    maps.event.addListener(map, 'bounds_changed', schedule)
    maps.event.addListener(map, 'idle', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      maps.event.removeListener(map, 'bounds_changed', schedule)
      maps.event.removeListener(map, 'idle', schedule)
    }
  }, [instance, buildings, places, lighting, selected, crime, reports, reportPreview,
    fieldSites, fieldPreview, fieldLocation, selectedField, publicLamps, survey])

  return <canvas ref={canvasRef} className="location-layer" aria-hidden="true" />
}
