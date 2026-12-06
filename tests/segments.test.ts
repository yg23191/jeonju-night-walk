import test from 'node:test'
import assert from 'node:assert/strict'
import { fromOffset, distance } from '../src/lib/gis.ts'
import type { Point } from '../src/lib/gis.ts'
import { RoadGraph, forwardAlley } from '../src/lib/roadGraph.ts'
import { aggregateReports, rankingCsv, rankingGeoJson, validateParts, recentQuery } from '../src/lib/segmentReports.ts'
import type { SegmentReport } from '../src/lib/segmentReports.ts'
import { IlluminationModel, lampLux, lampsOnRoute } from '../src/lib/illumination.ts'

const origin:Point=[127.1358,35.8078], p=(x:number,y:number)=>fromOffset(origin,x,y)
const graph=new RoadGraph({nodes:[p(0,0),p(100,0),p(0,5),p(100,5)],edges:[[0,1,0],[2,3,0]]})
const query={from:'2026-11-06',to:'2026-12-05',binMeters:10}
const report=(id:string,client:string,start:number,end:number,date='2026-12-05T03:00:00.000Z',edgeId='e0-1'):SegmentReport=>({id,client,reason:'dark',parts:[{edgeId,start,end}],createdAt:date})
const at=(rows:ReturnType<typeof aggregateReports>,meter:number)=>rows.find(r=>r.start<=meter&&r.end>meter)

test('route lamps stay hidden until a path exists and exclude parallel roads and untraversed road portions',()=>{
  const lamps=[{id:'included',point:p(25,1),source:'fixture'},{id:'parallel',point:p(25,4),source:'fixture'},
    {id:'past-end',point:p(80,0),source:'fixture'},{id:'far',point:p(25,-6),source:'fixture'}]
  assert.deepEqual(lampsOnRoute(undefined,lamps,graph),[])
  assert.deepEqual(lampsOnRoute([p(10,0)],lamps,graph),[])
  assert.deepEqual(lampsOnRoute([p(10,0),p(40,0)],lamps,graph).map(l=>l.id),['included'])
  assert.deepEqual(lampsOnRoute([p(40,0),p(10,0)],lamps,graph).map(l=>l.id),['included'])
  assert.deepEqual(lampsOnRoute([p(60,0),p(90,0)],lamps,graph).map(l=>l.id),['past-end'])
  assert.deepEqual(lampsOnRoute([],lamps,graph),[])
})
test('glow uses only selected lamp IDs, never outside lamps or unrelated measured values',()=>{
  const lamps=[{id:'route',point:p(25,0),source:'fixture'},{id:'outside',point:p(75,0),source:'fixture'}]
  const model=new IlluminationModel({network:graph.network,lamps,readings:[{point:p(75,0),lux:100,measuredAt:'2026-12-05T00:00:00Z',source:'meter'}],roads:[],buildings:[]})
  assert.equal(model.glow(p(75,0),new Set(['route'])),null)
  assert.equal(model.glow(p(25,0),new Set()),null)
  assert.ok(model.glow(p(25,0),new Set(['route']))!>0)
  assert.equal(model.value(p(75,0),graph.edges[0]).lux,100)
})
test('partial overlaps count only the actual common road interval, including sub-bin endpoints',()=>{
  const rows=aggregateReports(graph,[report('A','one',0,30),report('B','two',20,50)],query)
  assert.equal(at(rows,10)?.count,1);assert.equal(at(rows,25)?.count,2);assert.equal(at(rows,40)?.count,1)
  const partial=aggregateReports(graph,[report('A','one',0,23),report('B','two',21,37)],query)
  assert.equal(at(partial,20.5)?.count,1);assert.equal(at(partial,22)?.count,2);assert.equal(at(partial,24)?.count,1)
})
test('close parallel alleys stay separate by road identity',()=>{
  const rows=aggregateReports(graph,[report('A','one',0,30),report('B','two',0,30,undefined,'e2-3')],query)
  assert.equal(rows.length,6);assert.ok(rows.every(r=>r.count===1));assert.equal(new Set(rows.map(r=>r.edgeId)).size,2)
})
test('retries, repeated parts, and same-browser daily repeats increment each interval only once',()=>{
  const a=report('A','one',0,30),b=report('B','one',20,50)
  a.parts.push({...a.parts[0]})
  const rows=aggregateReports(graph,[a,a,b],query)
  assert.equal(at(rows,25)?.count,1)
  assert.equal(at(rows,40)?.count,1)
  const next=aggregateReports(graph,[a,b,report('C','one',20,30,'2026-12-04T03:00:00.000Z')],query)
  assert.equal(at(next,25)?.count,2);assert.equal(at(next,25)?.days,2)
})
test('edits and deletions remove previous coverage, dates use Korea midnight, periods are inclusive',()=>{
  const deleted={...report('A','one',0,30),deleted:true}
  const edited=report('B','two',30,50,'2026-12-04T15:00:00.000Z')
  const rows=aggregateReports(graph,[deleted,edited,report('C','three',0,10,'2026-11-05T14:59:59.000Z')],query)
  assert.equal(at(rows,5),undefined);assert.equal(at(rows,35)?.count,1)
  assert.equal(aggregateReports(graph,[edited],{...query,to:'2026-12-04'}).length,0)
  assert.equal(recentQuery(7,'2026-12-05T03:00:00Z').from,'2026-11-29')
})
test('rank ties use distinct dates then recent timestamp, exports share ranks, metadata and exact geometry',()=>{
  const rows=aggregateReports(graph,[report('A','one',0,10),report('B','two',0,10,'2026-12-04T03:00:00Z'),report('C','three',20,30),report('D','four',20,30)],query)
  assert.equal(rows[0].start,0);assert.equal(rows[0].days,2)
  const geo=rankingGeoJson(rows,query,'2026-12-05T05:00:00Z')
  const csv=rankingCsv(rows,query,geo.metadata.generatedAt)
  assert.equal(geo.features.length,rows.length);assert.equal(geo.metadata.binMeters,10)
  assert.ok(csv.includes(rows[0].id));assert.ok(csv.includes(query.from));assert.equal(geo.features[0].properties.rank,1)
})
test('invalid lengths, unknown roads, and invalid query ranges are rejected',()=>{
  assert.throws(()=>validateParts(graph,[{edgeId:'e0-1',start:-1,end:30}]))
  assert.throws(()=>validateParts(graph,[{edgeId:'no-road',start:0,end:30}]))
  assert.throws(()=>aggregateReports(graph,[],{...query,from:'2026-12-06'}))
})
test('forward heading selects a straight alley and stops at the first corner; ambiguous parallel roads require manual selection',()=>{
  const straight=new RoadGraph({nodes:[p(0,0),p(40,0),p(60,0),p(60,30)],edges:[[0,1,0],[1,2,0],[2,3,0]]})
  const parts=forwardAlley(straight,p(10,0),90)!
  assert.deepEqual(parts.map(p=>p.edgeId),['e0-1','e1-2'])
  assert.ok(Math.abs(parts.reduce((s,p)=>s+p.end-p.start,0)-50)<.01)
  assert.equal(forwardAlley(graph,p(20,2.5),90),undefined)
  assert.equal(forwardAlley(straight,p(10,0),NaN),undefined)
})
test('corner model retains exactly 5 percent and measured values override model estimates',()=>{
  const lamp={id:'L',point:p(0,0),source:'coordinates-only'}
  assert.equal(lampLux(lamp,10,true),lampLux(lamp,10,false)*.05)
  const model=new IlluminationModel({network:graph.network,lamps:[lamp],readings:[{point:p(10,0),lux:.2,measuredAt:'2026-12-05T01:00:00Z',source:'meter'}],roads:[],buildings:[]})
  assert.deepEqual(model.value(p(10,0),graph.edges[0]),{lux:.2,kind:'measured',measuredAt:'2026-12-05T01:00:00Z',source:'meter'})
  assert.equal(model.value(p(500,500)).kind,'unknown');assert.equal(model.value(p(500,500)).lux,null)
})
test('changing actual lux or threshold changes brighter-route selection and dark distance',()=>{
  const nodes=[p(0,0),p(50,0),p(100,0),p(50,40)],network={nodes,edges:[[0,1,0],[1,2,0],[0,3,0],[3,2,0]] as [number,number,number][]}
  const roads=[{id:'short',name:'short',source:'survey',line:[nodes[0],nodes[1],nodes[2]],observedLux:[1,1] as [number,number]},
    {id:'detour',name:'detour',source:'survey',line:[nodes[0],nodes[3],nodes[2]],observedLux:[10,10] as [number,number]}]
  const model=new IlluminationModel({network,lamps:[],readings:[],roads,buildings:[]})
  const high=model.compare(nodes[0],nodes[2],5),low=model.compare(nodes[0],nodes[2],.5)
  assert.ok(high.alternative);assert.ok(high.brighter!.meters>high.shortest!.meters)
  assert.ok(high.brighter!.lowMeters<high.shortest!.lowMeters)
  assert.equal(low.alternative,false);assert.equal(low.shortest!.lowMeters,0)
  const changed=new IlluminationModel({network,lamps:[],readings:[],roads:roads.map(r=>({...r,observedLux:[10,10]})),buildings:[]})
  assert.equal(changed.compare(nodes[0],nodes[2],5).alternative,false)
})
test('unknown data receives a penalty and is never treated as a bright measured zero',()=>{
  const model=new IlluminationModel({network:graph.network,lamps:[],readings:[],roads:[],buildings:[]})
  const result=model.compare(graph.network.nodes[0],graph.network.nodes[1],5)
  assert.ok(result.shortest!.unknownMeters>99)
  assert.equal(result.shortest!.lowMeters,0)
  assert.ok(model.cost(graph.network.nodes[0],graph.network.nodes[1],0,5)>distance(...graph.edges[0].line)*6)
})

test('whole-road measurements apply only to the matched portion, and timestamps compare actual timezones',()=>{
  const model=new IlluminationModel({network:graph.network,lamps:[],buildings:[],roads:[{id:'partial',name:'partial',source:'survey',line:[p(20,0),p(40,0)],observedLux:[1,3]}],readings:[
    {point:p(30,0),lux:2,measuredAt:'2026-12-05T12:00:00+09:00',source:'earlier'},
    {point:p(30,0),lux:8,measuredAt:'2026-12-05T05:00:00Z',source:'latest'}
  ]})
  assert.equal(model.value(p(10,0),graph.edges[0]).kind,'unknown')
  assert.equal(model.value(p(25,0),graph.edges[0]).lux,1)
  assert.equal(model.value(p(30,0),graph.edges[0]).lux,8)
  assert.equal(model.value(p(50,0),graph.edges[0]).kind,'unknown')
})
test('building obstruction and a shared-vertex corner attenuate actual model contributions to five percent',()=>{
  const lamp={id:'L',point:p(0,0),source:'coordinates'},ring=[p(4,-3),p(6,-3),p(6,3),p(4,3),p(4,-3)]
  const building=[[ring[0][0],ring[0][1],ring[2][0],ring[2][1]],[[ring]]] as import('../src/lib/locationData.ts').Building
  const model=new IlluminationModel({network:graph.network,lamps:[lamp],readings:[],roads:[],buildings:[building]})
  assert.ok(Math.abs(model.value(p(10,0),graph.edges[0]).lux!-lampLux(lamp,distance(lamp.point,p(10,0)),true))<1e-9)
  const cornerNetwork={nodes:[p(0,0),p(20,0),p(20,20)],edges:[[0,1,0],[1,2,0]] as [number,number,number][]},cornerLamp={...lamp,point:p(10,0)}
  const corner=new IlluminationModel({network:cornerNetwork,lamps:[cornerLamp],readings:[],roads:[],buildings:[]})
  const value=corner.value(p(20,10),corner.graph.byId.get('e1-2'))
  assert.ok(Math.abs(value.lux!-lampLux(cornerLamp,distance(cornerLamp.point,p(20,10)),true))<1e-9)
})
