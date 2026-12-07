import { distance, offset } from './gis.ts'
import type { Point } from './gis.ts'
import type { Bounds } from './locationData.ts'
import { crimeMapSettings } from './settings.ts'
export interface CrimeImage { image: HTMLImageElement; bounds: Bounds }

// WMS display overlap, not a crime probability or an official road risk score.
export interface CrimeRaster { bounds: Bounds; width: number; height: number; mask: Uint8Array }
export interface CrimeRoutingInput { tiles: CrimeRaster[] }
export const crimeRoutingDefaults = { sampleMeters: 5, pixelMeters: 4, matchMeters: 2, paddingMeters: 800, maxTiles: 25 }

export function planCrimeTiles(line: readonly Point[] | undefined, limit: Bounds): { bounds: Bounds; width: number; height: number }[] {
  if (!line || line.length < 2) return []
  const latitude = line.reduce((sum,p)=>sum+p[1],0)/line.length
  const lngMeter = 111195*Math.cos(latitude*Math.PI/180), latMeter=111195, pad=crimeRoutingDefaults.paddingMeters
  const bounds: Bounds = [Math.max(limit[0],Math.min(...line.map(p=>p[0]))-pad/lngMeter),
    Math.max(limit[1],Math.min(...line.map(p=>p[1]))-pad/latMeter),
    Math.min(limit[2],Math.max(...line.map(p=>p[0]))+pad/lngMeter),
    Math.min(limit[3],Math.max(...line.map(p=>p[1]))+pad/latMeter)]
  const width=(bounds[2]-bounds[0])*lngMeter, height=(bounds[3]-bounds[1])*latMeter
  if (width<=0||height<=0) return []
  const {minImagePixels,maxImagePixels}=crimeMapSettings
  const columns=Math.ceil(width/(maxImagePixels*crimeRoutingDefaults.pixelMeters)), rows=Math.ceil(height/(maxImagePixels*crimeRoutingDefaults.pixelMeters))
  if (columns*rows>crimeRoutingDefaults.maxTiles) throw new Error('crime_area_too_large')
  return Array.from({length:rows*columns},(_,i)=>{
    const x=i%columns,y=Math.floor(i/columns),dx=(bounds[2]-bounds[0])/columns,dy=(bounds[3]-bounds[1])/rows
    return {bounds:[bounds[0]+x*dx,bounds[1]+y*dy,x===columns-1?bounds[2]:bounds[0]+(x+1)*dx,y===rows-1?bounds[3]:bounds[1]+(y+1)*dy] as Bounds,
      width:Math.max(minImagePixels,Math.min(maxImagePixels,Math.ceil(width/columns/crimeRoutingDefaults.pixelMeters))),
      height:Math.max(minImagePixels,Math.min(maxImagePixels,Math.ceil(height/rows/crimeRoutingDefaults.pixelMeters)))}
  })
}

export function crimeMask(rgba: ArrayLike<number>, width: number, height: number) {
  if (rgba.length!==width*height*4) throw new Error('invalid_crime_image')
  const mask=new Uint8Array(width*height)
  for(let i=0;i<mask.length;i++) mask[i]=rgba[i*4+3]>=32 ? 1 : 0
  return mask
}

export class CrimeSurface {
  private cache=new Map<string,{markedMeters:number;unknownMeters:number}>()
  tiles: CrimeRaster[]
  constructor(input: CrimeRoutingInput) { this.tiles=input.tiles }
  value(point: Point): boolean | undefined {
    const tile=this.tiles.find(t=>point[0]>=t.bounds[0]&&point[0]<=t.bounds[2]&&point[1]>=t.bounds[1]&&point[1]<=t.bounds[3])
    if(!tile) return undefined
    const [w,s,e,n]=tile.bounds,x=Math.min(tile.width-1,Math.floor((point[0]-w)/(e-w)*tile.width)),y=Math.min(tile.height-1,Math.floor((n-point[1])/(n-s)*tile.height))
    const [mx]=offset([w,point[1]],[e,point[1]]),[,my]=offset([w,s],[w,n])
    const dx=mx/tile.width,dy=my/tile.height,r=crimeRoutingDefaults.matchMeters
    for(let oy=-Math.ceil(r/dy);oy<=Math.ceil(r/dy);oy++)for(let ox=-Math.ceil(r/dx);ox<=Math.ceil(r/dx);ox++) {
      if((ox||oy)&&Math.hypot(ox*dx,oy*dy)>r)continue
      const cx=x+ox,cy=y+oy
      if(cx>=0&&cx<tile.width&&cy>=0&&cy<tile.height&&tile.mask[cy*tile.width+cx])return true
    }
    return false
  }
  segment(a: Point,b: Point) {
    const key=a.join(',')<b.join(',')?`${a}|${b}`:`${b}|${a}`,cached=this.cache.get(key)
    if(cached)return cached
    const length=distance(a,b),count=Math.max(1,Math.ceil(length/crimeRoutingDefaults.sampleMeters))
    let markedMeters=0,unknownMeters=0
    for(let i=0;i<count;i++) {
      const t=(i+.5)/count,value=this.value([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t])
      if(value===undefined)unknownMeters+=length/count
      else if(value)markedMeters+=length/count
    }
    const result={markedMeters,unknownMeters};this.cache.set(key,result);return result
  }
  measure(line: readonly Point[]) {
    let markedMeters=0,unknownMeters=0
    for(let i=1;i<line.length;i++){const value=this.segment(line[i-1],line[i]);markedMeters+=value.markedMeters;unknownMeters+=value.unknownMeters}
    return {markedMeters,unknownMeters}
  }
}
