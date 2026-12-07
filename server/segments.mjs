import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { RoadGraph, NETWORK_VERSION } from '../src/lib/roadGraph.ts'
import { aggregateReports, validateParts, validateQuery, recentQuery, rankingCsv, rankingGeoJson, reviewStates, actionTypes } from '../src/lib/segmentReports.ts'
import { distance } from '../src/lib/gis.ts'
import { createSqliteStore } from './storage.mjs'
import { reportSettings } from '../src/lib/settings.ts'

const digest = value => createHash('sha256').update(value).digest('hex')
const same = (a, b) => timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)))
export function createSegmentService({ db, store = createSqliteStore(db), network, places = [], username = process.env.OFFICER_USERNAME || 'reviewer', password = process.env.OFFICER_PASSWORD,
  passwordHash = process.env.OFFICER_PASSWORD_SCRYPT, now = () => new Date().toISOString() }) {
  const graph = new RoadGraph(network)
  const publicPlaces=places.filter(([,category])=>/school|government|community|police|library|park|hospital|religio|college|public|post_office|education/.test(category))
  const sessions = new Map(), attempts = new Map()
  const reportValue = row => ({ id: row.id, client: row.client, reason: row.reason, parts: JSON.parse(row.parts), createdAt: row.created_at, updatedAt: row.updated_at, deleted: Boolean(row.deleted) })
  const allReports = async () => (await store.reports()).map(reportValue)
  const audit = (kind, target, actor, content) => store.audit(kind,target,actor,now(),content)
  function client(req) {
    const value = req.headers['x-report-client']
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? digest(value) : undefined
  }
  function officer(req) {
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
    const session = token && sessions.get(digest(token))
    return session && session.until > Date.parse(now()) ? session.username : undefined
  }
  function queryOf(url) {
    const defaults = recentQuery(reportSettings.defaultDays, now())
    return validateQuery({ from: url.searchParams.get('from') || defaults.from, to: url.searchParams.get('to') || defaults.to, binMeters: Number(url.searchParams.get('binMeters') || defaults.binMeters) })
  }
  async function snapshot(query) {
    const [reviewRows,reports]=await Promise.all([store.reviews(),allReports()])
    const reviews = new Map(reviewRows.map(row => [row.unit_id, JSON.parse(row.content)]))
    const rows = aggregateReports(graph, reports, query).map(row => {
      const center = [(row.line[0][0]+row.line[1][0])/2,(row.line[0][1]+row.line[1][1])/2]
      let label = '', gap = Infinity
      for (const [name, , point] of publicPlaces) {
        const d = distance(center, point)
        if (d < gap) { gap = d; label = `${name} 인근${d>100?` (약 ${Math.round(d)} m)`:''}` }
      }
      return { ...row, name: label || `보행로 ${row.edgeId}`, review: reviews.get(row.unitId) }
    })
    return { rows, query, generatedAt: now(), networkVersion: NETWORK_VERSION, rule: '동일 브라우저·한국 날짜·도로상 실제 겹침 구간당 1회', pointReportsIncluded: false }
  }
  return {
    graph, snapshot,
    settings: { segmentReports: true, networkVersion: NETWORK_VERSION, officerLogin: Boolean(passwordHash || (password && password.length >= 16)), defaultBinMeters: reportSettings.defaultBinMeters },
    async handle(req, res, url, readJson, reply) {
      const path = url.pathname.replace('/api/community/', '')
      if (!/^(segments|rankings|officer|reviews)(\/|\.|$)/.test(path)) return false
      try {
        if (req.method === 'POST' && path === 'officer/login') {
          const address = req.socket.remoteAddress, time = Date.parse(now()), limit = attempts.get(address)
          if (limit?.until > time && limit.count >= 8) { reply(res,429,{code:'login_rate_limited'}); return true }
          const entry = limit?.until > time ? limit : { count: 0, until: time + 15 * 60000 }; entry.count++; attempts.set(address,entry)
          const body = await readJson(req)
          let valid = false
          if (typeof body?.password === 'string' && body.password.length <= 256 && body.username === username) {
            if (passwordHash) {
              const [salt, hash] = passwordHash.split(':')
              if (/^[a-f0-9]{32}$/.test(salt || '') && /^[a-f0-9]{128}$/.test(hash || '')) valid = same(scryptSync(body.password,salt,64).toString('hex'),hash)
            } else if (password?.length >= 16) valid = same(body.password,password)
          }
          if (!valid) { reply(res,401,{code:'login_failed'}); return true }
          attempts.delete(address)
          const token = randomBytes(32).toString('hex'), until = time + 8 * 3600000
          sessions.set(digest(token),{username,until})
          await audit('login','session',username,{})
          reply(res,200,{token,username,expiresAt:new Date(until).toISOString()}); return true
        }
        if (req.method === 'POST' && path === 'officer/logout') {
          const token = req.headers.authorization?.slice(7)
          if (token) sessions.delete(digest(token))
          reply(res,200,{ok:true}); return true
        }
        if (req.method === 'GET' && path === 'rankings') { reply(res,200,await snapshot(queryOf(url))); return true }
        if (req.method === 'GET' && path === 'reviews') {
          reply(res,200,(await store.reviews()).map(row=>JSON.parse(row.content))); return true
        }
        if (req.method === 'GET' && (path === 'rankings.csv' || path === 'rankings.geojson')) {
          const { rows, query, generatedAt } = await snapshot(queryOf(url))
          res.writeHead(200,{'Content-Type':path.endsWith('.csv')?'text/csv; charset=utf-8':'application/geo+json; charset=utf-8','Cache-Control':'no-store','Content-Disposition':`attachment; filename="wansan-${query.from}-${query.to}.${path.endsWith('.csv')?'csv':'geojson'}"`})
          res.end(path.endsWith('.csv')?rankingCsv(rows,query,generatedAt):JSON.stringify(rankingGeoJson(rows,query,generatedAt))); return true
        }
        if (req.method === 'GET' && path === 'segments/mine') {
          const owner = client(req)
          if (!owner) { reply(res,401,{code:'client_required'}); return true }
          reply(res,200,(await store.ownedReports(owner)).map(reportValue).map(({client,...report})=>report)); return true
        }
        if (req.method === 'GET' && path === 'officer/audit') {
          if (!officer(req)) { reply(res,401,{code:'officer_required'}); return true }
          reply(res,200,await store.audits()); return true
        }
        if (path === 'segments' || /^segments\/[0-9a-f-]{36}$/i.test(path)) {
          if (!['POST','PATCH','DELETE'].includes(req.method)) { reply(res,405,{code:'method_not_allowed'}); return true }
          const owner = client(req)
          if (!owner) { reply(res,401,{code:'client_required'}); return true }
          const body = req.method === 'DELETE' ? {} : await readJson(req)
          const id = path === 'segments' ? body?.id : path.split('/')[1]
          if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('invalid_report')
          const result=await store.transaction(async tx=>{
            await tx.lock('report:'+id)
            const old=await tx.report(id)
            if(old&&old.client!==owner)return{status:403,body:{code:'report_owner_required'}}
            if(req.method==='POST'&&old){
              const parts=validateParts(graph,body.parts)
              if(old.deleted||old.reason!==body.reason||old.parts!==JSON.stringify(parts)||body.networkVersion!==NETWORK_VERSION)return{status:409,body:{code:'id_conflict'}}
              return{status:200,body:{id,createdAt:old.created_at,duplicate:true}}
            }
            if(req.method!=='POST'&&(!old||old.deleted))return{status:404,body:{code:'not_found'}}
            const at=now()
            if(req.method==='DELETE'){
              await tx.deleteReport(id,at)
              await tx.audit('delete',id,owner,at,{previous:old})
            }else{
              if(body.networkVersion!==NETWORK_VERSION||!['dark','uneasy','both'].includes(body.reason))throw new Error('invalid_report')
              const parts=validateParts(graph,body.parts)
              if(req.method==='POST')await tx.insertReport(id,owner,body.reason,parts,at)
              else await tx.updateReport(id,body.reason,parts,at)
              await tx.audit(req.method==='POST'?'create':'edit',id,owner,at,{reason:body.reason,parts,previous:old})
            }
            return{status:200,body:{id,createdAt:old?.created_at||at,ok:true}}
          })
          reply(res,result.status,result.body);return true
        }
        if (req.method === 'PUT' && path === 'reviews') {
          const actor = officer(req)
          if (!actor) { reply(res,401,{code:'officer_required'}); return true }
          const body = await readJson(req), match = typeof body?.unitId==='string' ? body.unitId.match(/^(e\d+-\d+):(\d+(?:\.\d+)?):(\d+)$/) : undefined
          const edge = match && graph.byId.get(match[1]), bin = Number(match?.[2]), bucket = Number(match?.[3])
          if (!edge || bin < 2 || bin > 50 || bucket * bin >= edge.meters || !reviewStates.includes(body.status) ||
            !['',...actionTypes].includes(body.action) || typeof body.note !== 'string' || body.note.length > 2000 ||
            !['unknown','on','off','broken'].includes(body.lightStatus) ||
            (body.lux !== null && (!Number.isFinite(body.lux) || body.lux < 0 || body.lux > 200000))) throw new Error('invalid_review')
          const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && Date.parse(value) <= Date.parse(now()) + 300000
          if ((body.lux !== null && !validDate(body.measuredAt)) || (body.lightStatus !== 'unknown' && !validDate(body.confirmedAt))) throw new Error('invalid_review')
          const result=await store.transaction(async tx=>{
            await tx.lock('review:'+body.unitId)
            const previous=await tx.review(body.unitId)
            const version=previous?JSON.parse(previous.content).version:0
            if(body.expectedVersion!==version)return{status:409,body:{code:'review_conflict'}}
            const review={unitId:body.unitId,status:body.status,action:body.action,note:body.note,officer:actor,updatedAt:now(),version:version+1,
              lux:body.lux,measuredAt:body.lux===null?'':new Date(body.measuredAt).toISOString(),lightStatus:body.lightStatus,confirmedAt:body.lightStatus==='unknown'?'':new Date(body.confirmedAt).toISOString()}
            await tx.saveReview(body.unitId,review)
            await tx.audit('review',body.unitId,actor,now(),{review,previous:previous&&JSON.parse(previous.content)})
            return{status:200,body:review}
          })
          reply(res,result.status,result.body);return true
        }
        reply(res,404,{code:'not_found'}); return true
      } catch(error) { if (/^invalid_/.test(error.message)) { reply(res,400,{code:error.message}); return true } throw error }
    }
  }
}
