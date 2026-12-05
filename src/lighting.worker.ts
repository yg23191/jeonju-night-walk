import { IlluminationModel } from './illumination.ts'
import type { LightingInput } from './illumination.ts'
import type { Point } from './gis.ts'
let model: IlluminationModel | undefined
self.onmessage = (event: MessageEvent<{ id: number; type: string; input?: LightingInput; from?: Point; to?: Point; threshold?: number; points?: Point[] }>) => {
  const message=event.data
  try {
    if(message.type==='init') { model=new IlluminationModel(message.input!); self.postMessage({id:message.id,type:'ready'}); return }
    if(!model) throw new Error('model_not_ready')
    if(message.type==='route') self.postMessage({id:message.id,type:'route',result:model.compare(message.from!,message.to!,message.threshold!)})
    if(message.type==='heat') self.postMessage({id:message.id,type:'heat',values:message.points!.map(point=>model!.value(point,model!.graph.nearest(point,3)?.edge).lux)})
  } catch(error) { self.postMessage({id:message.id,type:'error',message:error instanceof Error?error.message:'계산 실패'}) }
}
