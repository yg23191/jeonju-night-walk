import test from 'node:test'
import assert from 'node:assert/strict'
import { fromOffset } from '../src/lib/gis.ts'
import type { Point } from '../src/lib/gis.ts'
import { CrimeSurface, crimeMask, planCrimeTiles } from '../src/lib/crimeRouting.ts'
import type { CrimeRaster } from '../src/lib/crimeRouting.ts'
import { IlluminationModel } from '../src/lib/illumination.ts'

const origin:Point=[127.14,35.82],p=(x:number,y:number)=>fromOffset(origin,x,y)
const raster=(north=60,marked=true):CrimeRaster=>{
  const [w,s]=p(-20,-20),[e,n]=p(120,north),width=140,height=north+20,mask=new Uint8Array(width*height)
  if(marked)for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(x>=40&&x<100&&Math.abs(north-y)<2)mask[y*width+x]=1
  return{bounds:[w,s,e,n],width,height,mask}
}
const network={nodes:[p(0,0),p(100,0),p(0,35),p(100,35)],edges:[[0,1,0],[0,2,0],[2,3,0],[3,1,0]] as [number,number,number][]}
const model=()=>new IlluminationModel({network,lamps:[],readings:[],roads:[],buildings:[]})

test('transparent WMS pixels are unmarked; unqueried points stay unknown and nearby separate roads stay separate',()=>{
  assert.deepEqual([...crimeMask(new Uint8ClampedArray([255,0,0,0,255,0,0,128]),2,1)],[0,1])
  const surface=new CrimeSurface({tiles:[raster()]})
  assert.equal(surface.value(p(50,0)),true)
  assert.equal(surface.value(p(50,10)),false)
  assert.equal(surface.value(p(50,100)),undefined)
  assert.ok(surface.measure([p(0,0),p(100,0)]).markedMeters>50)
  assert.ok(surface.measure([p(0,100),p(100,100)]).unknownMeters>99)
})

test('crime tile plan is route-bound, high-resolution, covers the baseline with a detour margin, and is empty without a path',()=>{
  const [w,s]=p(-3000,-3000),[e,n]=p(3000,3000),limit=[w,s,e,n] as const
  assert.deepEqual(planCrimeTiles(undefined,limit),[])
  assert.deepEqual(planCrimeTiles([],limit),[])
  const plan=planCrimeTiles([p(0,0),p(100,0)],limit)
  assert.ok(plan.length>0)
  for(const tile of plan){assert.ok(tile.width>=32&&tile.width<=1024);assert.ok(tile.height>=32&&tile.height<=1024);assert.ok(tile.bounds[0]>=w&&tile.bounds[2]<=e)}
  assert.ok(plan.some(t=>p(0,35)[0]>=t.bounds[0]&&p(0,35)[1]<=t.bounds[3]))
})

test('official displayed overlap changes the recommended path while preserving distance and lighting summaries',()=>{
  const before=model().compare(network.nodes[0],network.nodes[1],5)
  assert.equal(before.crimeAvoiding,undefined)
  const after=model().compare(network.nodes[0],network.nodes[1],5,{tiles:[raster()]})
  assert.equal(after.crimeRecommended,'crime')
  assert.ok(after.crimeAvoiding)
  assert.ok(after.crimeAvoiding.crimeMeters!<after.shortest!.crimeMeters!-5)
  assert.equal(after.crimeAvoiding.crimeUnknownMeters,0)
  assert.ok(after.crimeAvoiding.meters>after.shortest!.meters)
  assert.ok(after.crimeAvoiding.unknownMeters>0,'missing lux is still unknown')
})

test('routes outside fetched official coverage are never recommended as a clean detour',()=>{
  const result=model().compare(network.nodes[0],network.nodes[1],5,{tiles:[raster(15)]})
  assert.equal(result.crimeAvoiding,undefined)
  assert.equal(result.crimeRecommended,undefined)
  assert.match(result.crimeMessage!,/유효한 대안/)
})

test('an unmarked baseline and an all-marked network both report why no detour is offered',()=>{
  const empty=model().compare(network.nodes[0],network.nodes[1],5,{tiles:[raster(60,false)]})
  assert.equal(empty.crimeAvoiding,undefined)
  assert.match(empty.crimeMessage!,/미표시가 안전/)
  const full=raster();full.mask.fill(1)
  const all=model().compare(network.nodes[0],network.nodes[1],5,{tiles:[full]})
  assert.equal(all.crimeAvoiding,undefined)
  assert.match(all.crimeMessage!,/유효한 대안/)
})
