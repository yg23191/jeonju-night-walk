import { distance, offset, sampleLine } from './gis.ts'
import type { Point } from './gis.ts'
import type { Building } from './locationData.ts'
import type { SurveyRoad } from './surveyLighting.ts'
import { RoadGraph, interpolate, projectEdge } from './roadGraph.ts'
import type { RoadEdge } from './roadGraph.ts'
import { findWalkingPath } from './walkingNetwork.ts'
import { clipSurveyLine, pointToLineDistance } from './routeGeometry.ts'
import type { WalkingNetwork } from './walkingNetwork.ts'
import { CrimeSurface } from './crimeRouting.ts'
import type { CrimeRoutingInput } from './crimeRouting.ts'
import { lightingAssumptions } from './settings.ts'

export interface ModelLamp { id: string; point: Point; intensity?: number; height?: number; underLux?: number; off?: boolean; source: string }
export interface ObservedLight { point: Point; lux: number; measuredAt: string; source: string }
export interface LightingInput { network: WalkingNetwork; lamps: ModelLamp[]; readings: ObservedLight[]; roads: SurveyRoad[]; roadsMeasuredAt?:string; buildings: Building[] }
export interface LightValue { lux: number | null; kind: 'measured' | 'estimated' | 'unknown'; measuredAt?: string; source?: string }
export interface LitSample extends LightValue { point: Point; meters: number }
export interface LitRoute { line: Point[]; meters: number; minutes: number; lowMeters: number; unknownMeters: number; measuredMeters: number; samples: LitSample[]; startOffset: number; endOffset: number; crimeMeters?: number; crimeUnknownMeters?: number }
export interface RouteComparison { shortest?: LitRoute; brighter?: LitRoute; alternative: boolean; message?: string; threshold: number; crimeAvoiding?: LitRoute; crimeMessage?: string; crimeRecommended?: 'brighter' | 'crime' }
export const lightingDefaults = { intensity: 300, height: 6, radius: 40, cornerTransmission: lightingAssumptions.cornerTransmission, sampleMeters: 5, darkPenalty: 5, unknownPenalty: 6, walkingMetersPerMinute: 70 }

// Only facilities attached to the selected road portion are displayed. The
// five-metre tolerance includes roadside fixtures without including parallel alleys.
export function lampsOnRoute(line: Point[] | undefined, lamps: ModelLamp[], graph: RoadGraph | undefined): ModelLamp[] {
  if (!line || line.length < 2 || !graph) return []
  const parts=graph.parts(line)
  if (!parts.length) return []
  const west=Math.min(...line.map(p=>p[0]))-5/80000,east=Math.max(...line.map(p=>p[0]))+5/80000,
    south=Math.min(...line.map(p=>p[1]))-5/110000,north=Math.max(...line.map(p=>p[1]))+5/110000
  return lamps.filter(lamp=>{
    const [x,y]=lamp.point
    if(x<west||x>east||y<south||y>north||pointToLineDistance(lamp.point,line)>5)return false
    const snap=graph.nearest(lamp.point,5)
    return Boolean(snap&&parts.some(part=>part.edgeId===snap.edge.id&&snap.at>=part.start-.01&&snap.at<=part.end+.01))
  })
}

const spatialCell={longitude:.0006,latitude:.0005}
class Spatial<T> {
  cells = new Map<string,T[]>()
  addCell(key: string, item: T) {
    const bucket=this.cells.get(key)
    if(bucket)bucket.push(item)
    else this.cells.set(key,[item])
  }
  add(point: Point, item: T) { this.addCell(this.key(point),item) }
  key(point: Point) { return `${Math.floor(point[0]/spatialCell.longitude)},${Math.floor(point[1]/spatialCell.latitude)}` }
  near(point: Point) {
    const x = Math.floor(point[0]/spatialCell.longitude),y = Math.floor(point[1]/spatialCell.latitude), found: T[] = []
    for(let dx=-1;dx<=1;dx++) for(let dy=-1;dy<=1;dy++) found.push(...(this.cells.get(`${x+dx},${y+dy}`)??[]))
    return found
  }
}
function crosses(a: Point, b: Point, c: Point, d: Point) {
  const turn = (p: Point,q: Point,r: Point) => (q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])
  return turn(a,b,c)*turn(a,b,d)<0 && turn(c,d,a)*turn(c,d,b)<0
}
export function lampLux(lamp: ModelLamp, meters: number, blocked: boolean) {
  const height = lamp.height ?? lightingDefaults.height
  const intensity = lamp.intensity ?? (lamp.underLux !== undefined ? lamp.underLux * height * height : lightingDefaults.intensity)
  return intensity * height / (meters * meters + height * height) ** 1.5 * (blocked ? lightingDefaults.cornerTransmission : 1)
}

export class IlluminationModel {
  graph: RoadGraph
  lamps = new Spatial<ModelLamp>()
  observations = new Spatial<ObservedLight>()
  buildings = new Spatial<Building>()
  private lampEdges = new Map<string, RoadEdge | undefined>()
  private observedEdges = new Map<ObservedLight,string | undefined>()
  private roadRanges = new Map<string,{start:number;end:number;road:SurveyRoad}[]>()
  private cache = new Map<string,{ at: number; length: number; value: LightValue }[]>()
  input: LightingInput
  constructor(input: LightingInput) {
    this.input = input
    this.graph = new RoadGraph(input.network)
    const off = input.lamps.filter(l => l.off)
    for (const lamp of [...input.lamps].sort((a,b)=>Number(b.underLux!==undefined)-Number(a.underLux!==undefined)))
      if (!lamp.off && !off.some(other => distance(other.point,lamp.point)<4) && !this.lamps.near(lamp.point).some(other=>distance(other.point,lamp.point)<2)) this.lamps.add(lamp.point,lamp)
    for (const reading of input.readings) { this.observations.add(reading.point,reading); this.observedEdges.set(reading,this.graph.nearest(reading.point,6)?.edge.id) }
    for (const road of input.roads) if (road.observedLux) {
      const west=Math.min(...road.line.map(p=>p[0]))-.00007,east=Math.max(...road.line.map(p=>p[0]))+.00007,
        south=Math.min(...road.line.map(p=>p[1]))-.00006,north=Math.max(...road.line.map(p=>p[1]))+.00006
      for(const edge of this.graph.edges) {
        if(Math.max(edge.line[0][0],edge.line[1][0])<west||Math.min(edge.line[0][0],edge.line[1][0])>east||Math.max(edge.line[0][1],edge.line[1][1])<south||Math.min(edge.line[0][1],edge.line[1][1])>north)continue
        const ranges=clipSurveyLine(edge.line,road.line).map(line=>{const a=projectEdge(line[0],edge).at,b=projectEdge(line.at(-1)!,edge).at;return{start:Math.min(a,b),end:Math.max(a,b),road}})
        if(ranges.length)this.roadRanges.set(edge.id,[...(this.roadRanges.get(edge.id)??[]),...ranges])
      }
    }
    for (const building of input.buildings) {
      const [w,s,e,n] = building[0]
      // Footprints are spatially indexed by every covered cell; no building is invented.
      for(let x=Math.floor(w/spatialCell.longitude);x<=Math.floor(e/spatialCell.longitude);x++) for(let y=Math.floor(s/spatialCell.latitude);y<=Math.floor(n/spatialCell.latitude);y++) {
        this.buildings.addCell(`${x},${y}`,building)
      }
    }
  }
  blocked(a: Point,b: Point,lightEdge?: RoadEdge, targetEdge?: RoadEdge) {
    if (lightEdge && targetEdge && lightEdge.id !== targetEdge.id) {
      const shared = [lightEdge.a,lightEdge.b].find(id=>id===targetEdge.a||id===targetEdge.b)
      if (shared!==undefined) {
        const corner=this.graph.network.nodes[shared], incoming=offset(a,corner),outgoing=offset(corner,b)
        const cosine=(incoming[0]*outgoing[0]+incoming[1]*outgoing[1])/(Math.hypot(...incoming)*Math.hypot(...outgoing))
        if (cosine < Math.cos(40*Math.PI/180)) return true
      }
    }
    const candidates = new Set([...this.buildings.near(a),...this.buildings.near(b)])
    for(const [,polygons] of candidates) for(const polygon of polygons) for(const ring of polygon) for(let i=1;i<ring.length;i++) if(crosses(a,b,ring[i-1],ring[i])) return true
    return false
  }
  value(point: Point, edge?: RoadEdge): LightValue {
    const reading = this.observations.near(point).filter(r=>distance(r.point,point)<=3 && (!edge || this.observedEdges.get(r)===edge.id))
      .sort((a,b)=>Date.parse(b.measuredAt)-Date.parse(a.measuredAt)||distance(a.point,point)-distance(b.point,point))[0]
    if(reading) return {lux:reading.lux,kind:'measured',measuredAt:reading.measuredAt,source:reading.source}
    // Whole-road ranges are conservative dated observations, not point readings.
    if(edge) {
      const at=projectEdge(point,edge).at,ranges=(this.roadRanges.get(edge.id)??[]).filter(r=>at>=r.start-.01&&at<=r.end+.01)
      const road=ranges.sort((a,b)=>a.road.observedLux![0]-b.road.observedLux![0])[0]?.road
      if(road)return{lux:road.observedLux![0],kind:'measured',measuredAt:this.input.roadsMeasuredAt,source:`${road.source} · 구간 범위 최솟값`}
    }
    return this.modeledValue(point,edge)
  }
  glow(point: Point, lampIds: ReadonlySet<string>): number | null {
    return this.modeledValue(point,this.graph.nearest(point,3)?.edge,lampIds).lux
  }
  private modeledValue(point: Point, edge?: RoadEdge, lampIds?: ReadonlySet<string>): LightValue {
    let lux=0,count=0
    for(const lamp of this.lamps.near(point)) {
      if(lampIds&&!lampIds.has(lamp.id))continue
      const meters=distance(lamp.point,point)
      if(meters>lightingDefaults.radius) continue
      if(!this.lampEdges.has(lamp.id)) this.lampEdges.set(lamp.id,this.graph.nearest(lamp.point,30)?.edge)
      lux+=lampLux(lamp,meters,this.blocked(lamp.point,point,this.lampEdges.get(lamp.id),edge));count++
    }
    return count ? {lux,kind:'estimated'} : {lux:null,kind:'unknown'}
  }
  edgeProfile(edge: RoadEdge) {
    let profile=this.cache.get(edge.id)
    if(!profile) {
      const count=Math.max(1,Math.ceil(edge.meters/lightingDefaults.sampleMeters)),length=edge.meters/count
      profile=Array.from({length:count},(_,i)=>({at:(i+.5)*length,length,value:this.value(interpolate(...edge.line,(i+.5)/count),edge)}))
      this.cache.set(edge.id,profile)
    }
    return profile
  }
  cost(a: Point,b: Point,edgeIndex: number,threshold: number) {
    const [from,to]=this.input.network.edges[edgeIndex],edge=this.graph.byId.get(`e${Math.min(from,to)}-${Math.max(from,to)}`)
    if(!edge) return distance(a,b)*(1+lightingDefaults.unknownPenalty)
    const first=projectEdge(a,edge).at,last=projectEdge(b,edge).at,lo=Math.min(first,last),hi=Math.max(first,last)
    let penalty=0
    for(const {at,length,value} of this.edgeProfile(edge)) {
      const overlap=Math.max(0,Math.min(hi,at+length/2)-Math.max(lo,at-length/2))
      penalty+=overlap*(value.lux===null?lightingDefaults.unknownPenalty:value.lux<threshold?lightingDefaults.darkPenalty:0)
    }
    return distance(a,b)+penalty
  }
  analyze(line: Point[],startOffset=0,endOffset=0): LitRoute | undefined {
    if(line.length<2 || line.every(p=>distance(p,line[0])<.01)) return undefined
    const { samples,midpoints,length }=sampleLine(line,lightingDefaults.sampleMeters)
    const evaluate=(p:{point:Point;meters:number})=>({...p,...this.value(p.point,this.graph.nearest(p.point,2)?.edge)})
    const points=samples.map(evaluate),mids=midpoints.map(evaluate)
    return {line,meters:length,minutes:Math.ceil(length/lightingDefaults.walkingMetersPerMinute),samples:points,startOffset,endOffset,
      lowMeters:0,unknownMeters:mids.reduce((sum,p,i)=>sum+(p.lux===null?samples[i+1].meters-samples[i].meters:0),0),
      measuredMeters:mids.reduce((sum,p,i)=>sum+(p.kind==='measured'?samples[i+1].meters-samples[i].meters:0),0),
      // Internal midpoint values are retained separately through the summary method.
      ...{ midpoints:mids,intervals:samples.slice(1).map((p,i)=>p.meters-samples[i].meters) } } as LitRoute & {midpoints:LitSample[];intervals:number[]}
  }
  compare(from: Point,to: Point,threshold: number,crime?:CrimeRoutingInput): RouteComparison {
    if(!Number.isFinite(threshold)||threshold<=0||threshold>50) throw new Error('invalid_threshold')
    const shortest=findWalkingPath(this.input.network,from,to)
    if(!shortest) return {threshold,alternative:false,message:'보행망에서 연결할 수 없는 지점입니다.'}
    const bright=findWalkingPath(this.input.network,from,to,(a,b,index)=>this.cost(a,b,index,threshold))
    const surface=crime?new CrimeSurface(crime):undefined
    const describe=(path:NonNullable<typeof shortest>)=>{
      const result=this.analyze(path.line,path.startOffset,path.endOffset) as (LitRoute & {midpoints:LitSample[];intervals:number[]})|undefined
      if(!result) return undefined
      result.lowMeters=result.midpoints.reduce((sum,p,i)=>sum+(p.lux!==null&&p.lux<threshold?result.intervals[i]:0),0)
      if(surface){const stats=surface.measure(path.line);result.crimeMeters=stats.markedMeters;result.crimeUnknownMeters=stats.unknownMeters}
      return result
    }
    const first=describe(shortest),second=bright&&describe(bright)
    const different=Boolean(second && first && (Math.abs(first.meters-second.meters)>.05 || first.line.length!==second.line.length || first.line.some((p,i)=>!second.line[i]||distance(p,second.line[i])>.1)))
    const useful=Boolean(different&&first&&second&&second.lowMeters+second.unknownMeters<first.lowMeters+first.unknownMeters-.5)
    const result:RouteComparison={threshold,shortest:first,brighter:useful?second:undefined,alternative:useful,message:useful?undefined:'거리와 저조도·자료 부족 비용을 고려했을 때 유효한 밝기 우선 대체 경로가 없습니다.'}
    if(surface&&first) {
      const same=(a:LitRoute,b:LitRoute)=>a.line.length===b.line.length&&a.line.every((p,i)=>distance(p,b.line[i])<.1)
      const candidates=[...(result.brighter?[result.brighter]:[])]
      if((first.crimeMeters??0)>5)for(const weight of [8,30,100]) {
        const path=findWalkingPath(this.input.network,from,to,(a,b,index)=>{
          const stats=surface.segment(a,b)
          return this.cost(a,b,index,threshold)+stats.markedMeters*weight+stats.unknownMeters*20
        })
        const candidate=path&&describe(path)
        if(candidate)candidates.push(candidate)
      }
      const best=candidates.filter(r=>!same(r,first)&&(r.crimeUnknownMeters??Infinity)<.1&&
        (r.crimeMeters??Infinity)<(first.crimeMeters??0)-5&&r.meters<=first.meters*1.8+150)
        .sort((a,b)=>(a.crimeMeters??0)-(b.crimeMeters??0)||a.meters-b.meters)[0]
      if(best) {
        if(result.brighter&&same(best,result.brighter))result.crimeRecommended='brighter'
        else {result.crimeAvoiding=best;result.crimeRecommended='crime'}
        result.crimeMessage=`공식 표시구간 겹침을 약 ${Math.round(first.crimeMeters!-best.crimeMeters!)} m 줄이는 대안입니다. 거리·저조도·자료 부족도 함께 고려했습니다. 이미지 기반 참고 추천이며 통행 안전을 보장하지 않습니다.`
      } else result.crimeMessage=(first.crimeUnknownMeters??0)>.1?'공식 지도 조회 범위가 부족해 우회 대안을 추천하지 않았습니다.':
        (first.crimeMeters??0)<=5?'최단 경로와 겹치는 공식 표시구간이 없거나 매우 짧습니다. 미표시가 안전을 뜻하지는 않습니다.':
        '조회 범위와 이동 거리 조건 안에서 공식 표시구간을 덜 통과하는 유효한 대안을 찾지 못했습니다.'
    }
    return result
  }
}
