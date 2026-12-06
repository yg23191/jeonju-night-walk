import { distance, offset } from './gis.ts'
import type { Point } from './gis.ts'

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
