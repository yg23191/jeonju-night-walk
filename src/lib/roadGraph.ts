import { distance, offset } from './gis.ts'
import type { Point } from './gis.ts'
import type { WalkingNetwork } from './walkingNetwork.ts'

export const NETWORK_VERSION = 'wansan-walking-v1'
const roadCellDegrees = .002
export interface RoadEdge { id: string; a: number; b: number; line: [Point, Point]; meters: number }
export interface RoadPart { edgeId: string; start: number; end: number; reverse?: boolean }
export interface RoadSnap { edge: RoadEdge; at: number; gap: number; point: Point }
export const interpolate = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
export const edgePoint = (edge: RoadEdge, at: number) => interpolate(...edge.line, Math.max(0, Math.min(1, at / edge.meters)))

export function projectEdge(point: Point, edge: RoadEdge): RoadSnap {
  const [ax, ay] = offset(point, edge.line[0]), [bx, by] = offset(point, edge.line[1])
  const dx = bx - ax, dy = by - ay, squared = dx * dx + dy * dy
  const t = squared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / squared)) : 0
  return { edge, at: t * edge.meters, gap: Math.hypot(ax + t * dx, ay + t * dy), point: interpolate(...edge.line, t) }
}

export class RoadGraph {
  edges: RoadEdge[] = []
  byId = new Map<string, RoadEdge>()
  adjacent = new Map<number, RoadEdge[]>()
  private cells = new Map<string, RoadEdge[]>()
  network: WalkingNetwork
  constructor(network: WalkingNetwork) {
    this.network = network
    for (const [from, to] of network.edges) {
      const a = Math.min(from, to), b = Math.max(from, to), id = `e${a}-${b}`
      if (this.byId.has(id) || a === b) continue
      const line: [Point, Point] = [network.nodes[a], network.nodes[b]], meters = distance(...line)
      if (meters < 0.01) continue
      const edge = { id, a, b, line, meters }
      this.edges.push(edge); this.byId.set(id, edge)
      for (let x = Math.floor(Math.min(line[0][0],line[1][0])/roadCellDegrees); x <= Math.floor(Math.max(line[0][0],line[1][0])/roadCellDegrees); x++)
        for (let y = Math.floor(Math.min(line[0][1],line[1][1])/roadCellDegrees); y <= Math.floor(Math.max(line[0][1],line[1][1])/roadCellDegrees); y++) {
          const key = `${x},${y}`, bucket = this.cells.get(key)
          if (bucket) bucket.push(edge)
          else this.cells.set(key,[edge])
        }
      for (const node of [a, b]) {
        const edges = this.adjacent.get(node)
        if (edges) edges.push(edge)
        else this.adjacent.set(node,[edge])
      }
    }
  }
  nearest(point: Point, limit = 30): RoadSnap | undefined {
    let best: RoadSnap | undefined
    const candidates = new Set<RoadEdge>()
    const span = Math.ceil(limit / 100) + 1, x = Math.floor(point[0]/roadCellDegrees), y = Math.floor(point[1]/roadCellDegrees)
    for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++)
      for (const edge of this.cells.get(`${x+dx},${y+dy}`) ?? []) candidates.add(edge)
    for (const edge of candidates) {
      if (Math.min(...edge.line.map(p => p[1])) > point[1] + limit / 110000 || Math.max(...edge.line.map(p => p[1])) < point[1] - limit / 110000) continue
      const next = projectEdge(point, edge)
      if (next.gap <= limit && (!best || next.gap < best.gap)) best = next
    }
    return best
  }
  line(part: RoadPart): [Point, Point] {
    const edge = this.byId.get(part.edgeId)!
    return [edgePoint(edge, part.start), edgePoint(edge, part.end)]
  }
  parts(line: Point[]): RoadPart[] {
    const parts: RoadPart[] = []
    for (let i = 1; i < line.length; i++) {
      if (distance(line[i - 1], line[i]) < 0.01) continue
      const snap = this.nearest(interpolate(line[i - 1], line[i], .5), 2)
      if (!snap) continue
      const a = projectEdge(line[i - 1], snap.edge), b = projectEdge(line[i], snap.edge)
      if (a.gap > 2 || b.gap > 2) continue
      parts.push({ edgeId: snap.edge.id, start: Math.min(a.at, b.at), end: Math.max(a.at, b.at), ...(a.at>b.at?{reverse:true}:{}) })
    }
    return parts
  }
}

// Heading is north=0, clockwise. Never save the input location or heading.
export function forwardAlley(graph: RoadGraph, point: Point, heading: number, maxMeters = 150): RoadPart[] | undefined {
  if (!Number.isFinite(heading)) return undefined
  const radians = heading * Math.PI / 180, hx = Math.sin(radians), hy = Math.cos(radians)
  const candidates = graph.edges.map(edge => projectEdge(point, edge)).filter(snap => snap.gap <= 18).flatMap(snap => {
    const [x, y] = offset(...snap.edge.line), magnitude = Math.hypot(x, y)
    const dot = (x * hx + y * hy) / magnitude
    if (Math.abs(dot) < Math.cos(35 * Math.PI / 180)) return []
    const forward = dot > 0
    if ((forward ? snap.edge.meters - snap.at : snap.at) < 1) return []
    return [{ ...snap, forward, score: snap.gap + (1 - Math.abs(dot)) * 15 }]
  }).sort((a, b) => a.score - b.score)
  const first = candidates[0]
  if (!first) return undefined
  const second = candidates.find(c => c.edge.id !== first.edge.id && c.edge.a !== first.edge.a && c.edge.b !== first.edge.b && c.edge.a !== first.edge.b && c.edge.b !== first.edge.a)
  if (second && second.score - first.score < 3) return undefined
  const result: RoadPart[] = []
  const visited = new Set<string>()
  let edge = first.edge, forward = first.forward, at = first.at, remaining = maxMeters
  while (remaining > 0.1 && !visited.has(edge.id)) {
    visited.add(edge.id)
    const end = forward ? Math.min(edge.meters, at + remaining) : Math.max(0, at - remaining)
    result.push({ edgeId: edge.id, start: Math.min(at, end), end: Math.max(at, end), ...(forward?{}:{reverse:true}) })
    remaining -= Math.abs(end - at)
    if (end !== (forward ? edge.meters : 0)) break
    const node = forward ? edge.b : edge.a, position = graph.network.nodes[node]
    const incoming = offset(forward ? edge.line[0] : edge.line[1], position)
    const next = (graph.adjacent.get(node) ?? []).filter(candidate => !visited.has(candidate.id)).filter(candidate => {
      const target = candidate.a === node ? candidate.line[1] : candidate.line[0], outgoing = offset(position, target)
      return (incoming[0] * outgoing[0] + incoming[1] * outgoing[1]) / (Math.hypot(...incoming) * Math.hypot(...outgoing)) >= Math.cos(35 * Math.PI / 180)
    })
    if (next.length !== 1) break
    edge = next[0]; forward = edge.a === node; at = forward ? 0 : edge.meters
  }
  return result.length ? result : undefined
}

export function trimParts(parts: RoadPart[], start: number, end: number): RoadPart[] {
  let cursor = 0
  return parts.flatMap(part => {
    const length = part.end - part.start, lo = Math.max(0, start - cursor), hi = Math.min(length, end - cursor)
    cursor += length
    return hi - lo > .01 ? [{ ...part, start: part.reverse ? part.end-hi : part.start+lo, end: part.reverse ? part.end-lo : part.start+hi }] : []
  })
}
