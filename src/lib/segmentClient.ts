import { communityApi } from './communityClient.ts'
import type { AggregateQuery, SegmentAggregate, SegmentReport, ReviewRecord } from './segmentReports.ts'
export interface RankingSnapshot { rows: SegmentAggregate[]; query: AggregateQuery; generatedAt: string; rule: string; networkVersion: string }
const key='wansan-report-client-v2'
export function browserCredential() {
  let value=localStorage.getItem(key)
  if(!value || !/^[a-f0-9]{64}$/.test(value)) {
    value=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');localStorage.setItem(key,value)
  }
  return value
}
export async function segmentRequest<T>(path: string, method='GET', body?: unknown, token?: string):Promise<T> {
  const response=await fetch(communityApi(path),{method,headers:{'Content-Type':'application/json','X-Report-Client':browserCredential(),...(token?{Authorization:`Bearer ${token}`}:{})},
    ...(body!==undefined?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(15000)})
  const result=await response.json()
  if(!response.ok) throw new Error(result.code||'공유 서버 요청 실패')
  return result
}
export const rankingQuery=(q:AggregateQuery)=>new URLSearchParams({from:q.from,to:q.to,binMeters:String(q.binMeters)}).toString()
export const getRankings=(q:AggregateQuery)=>segmentRequest<RankingSnapshot>('rankings?'+rankingQuery(q))
export const getMine=()=>segmentRequest<Omit<SegmentReport,'client'>[]>('segments/mine')
export const getReviews=()=>segmentRequest<ReviewRecord[]>('reviews')
