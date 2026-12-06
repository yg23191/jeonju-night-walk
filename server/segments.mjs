import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { RoadGraph, NETWORK_VERSION } from '../src/lib/roadGraph.ts'
import { aggregateReports, validateParts, validateQuery, recentQuery, rankingCsv, rankingGeoJson, reviewStates, actionTypes } from '../src/lib/segmentReports.ts'
import { distance } from '../src/lib/gis.ts'

const digest = value => createHash('sha256').update(value).digest('hex')
const same = (a, b) => timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)))
export function createSegmentService({ db, network, places = [], username = process.env.OFFICER_USERNAME || 'reviewer', password = process.env.OFFICER_PASSWORD,
  passwordHash = process.env.OFFICER_PASSWORD_SCRYPT, now = () => new Date().toISOString() }) {
  const graph = new RoadGraph(network)
  const sessions = new Map(), attempts = new Map()
  db.exec(`CREATE TABLE IF NOT EXISTS segment_reports (
    id TEXT PRIMARY KEY, client TEXT NOT NULL, reason TEXT NOT NULL, parts TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX IF NOT EXISTS segment_report_period ON segment_reports(created_at);
  CREATE TABLE IF NOT EXISTS segment_reviews (unit_id TEXT PRIMARY KEY, content TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS segment_audit (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, target TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, content TEXT NOT NULL) STRICT;`)
  const allReports = () => db.prepare('SELECT * FROM segment_reports').all().map(row => ({ id: row.id, client: row.client, reason: row.reason, parts: JSON.parse(row.parts), createdAt: row.created_at, updatedAt: row.updated_at, deleted: Boolean(row.deleted) }))
  const audit = (kind, target, actor, content) => db.prepare('INSERT INTO segment_audit(kind,target,actor,at,content) VALUES(?,?,?,?,?)').run(kind,target,actor,now(),JSON.stringify(content))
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
    const defaults = recentQuery(30, now())
    return validateQuery({ from: url.searchParams.get('from') || defaults.from, to: url.searchParams.get('to') || defaults.to, binMeters: Number(url.searchParams.get('binMeters') || 10) })
  }
  function snapshot(query) {
    const reviews = new Map(db.prepare('SELECT * FROM segment_reviews').all().map(row => [row.unit_id, JSON.parse(row.content)]))
    const rows = aggregateReports(graph, allReports(), query).map(row => {
      const center = [(row.line[0][0]+row.line[1][0])/2,(row.line[0][1]+row.line[1][1])/2]
      let label = '', gap = Infinity
      for (const [name, category, point] of places) {
        if (!/school|government|community|police|library|park|hospital|religio|college|public|post_office|education/.test(category)) continue
        const d = distance(center, point)
        if (d < gap) { gap = d; label = `${name} 인근${d>100?` (약 ${Math.round(d)} m)`:''}` }
      }
      return { ...row, name: label || `보행로 ${row.edgeId}`, review: reviews.get(row.unitId) }
    })
    return { rows, query, generatedAt: now(), networkVersion: NETWORK_VERSION, rule: '동일 브라우저·한국 날짜·도로상 실제 겹침 구간당 1회', pointReportsIncluded: false }
  }
  return {
    graph, snapshot,
    settings: { segmentReports: true, networkVersion: NETWORK_VERSION, officerLogin: Boolean(passwordHash || (password && password.length >= 16)), defaultBinMeters: 10 },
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
          audit('login','session',username,{})
          reply(res,200,{token,username,expiresAt:new Date(until).toISOString()}); return true
        }
        if (req.method === 'POST' && path === 'officer/logout') {
          const token = req.headers.authorization?.slice(7)
          if (token) sessions.delete(digest(token))
          reply(res,200,{ok:true}); return true
        }
        if (req.method === 'GET' && path === 'rankings') { reply(res,200,snapshot(queryOf(url))); return true }
        if (req.method === 'GET' && path === 'reviews') {
          reply(res,200,db.prepare('SELECT content FROM segment_reviews').all().map(row=>JSON.parse(row.content))); return true
        }
        if (req.method === 'GET' && (path === 'rankings.csv' || path === 'rankings.geojson')) {
          const { rows, query, generatedAt } = snapshot(queryOf(url))
          res.writeHead(200,{'Content-Type':path.endsWith('.csv')?'text/csv; charset=utf-8':'application/geo+json; charset=utf-8','Cache-Control':'no-store','Content-Disposition':`attachment; filename="wansan-${query.from}-${query.to}.${path.endsWith('.csv')?'csv':'geojson'}"`})
          res.end(path.endsWith('.csv')?rankingCsv(rows,query,generatedAt):JSON.stringify(rankingGeoJson(rows,query,generatedAt))); return true
        }
        if (req.method === 'GET' && path === 'segments/mine') {
          const owner = client(req)
          if (!owner) { reply(res,401,{code:'client_required'}); return true }
          reply(res,200,allReports().filter(report => report.client === owner && !report.deleted).map(({client,...report})=>report)); return true
        }
        if (req.method === 'GET' && path === 'officer/audit') {
          if (!officer(req)) { reply(res,401,{code:'officer_required'}); return true }
          reply(res,200,db.prepare('SELECT * FROM segment_audit ORDER BY id DESC LIMIT 200').all()); return true
        }
        if (path === 'segments' || /^segments\/[0-9a-f-]{36}$/i.test(path)) {
          if (!['POST','PATCH','DELETE'].includes(req.method)) { reply(res,405,{code:'method_not_allowed'}); return true }
          const owner = client(req)
          if (!owner) { reply(res,401,{code:'client_required'}); return true }
          const body = req.method === 'DELETE' ? {} : await readJson(req)
          const id = path === 'segments' ? body?.id : path.split('/')[1]
          if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('invalid_report')
          const old = db.prepare('SELECT * FROM segment_reports WHERE id=?').get(id)
          if (old && old.client !== owner) { reply(res,403,{code:'report_owner_required'}); return true }
          if (req.method === 'POST' && old) {
            // Idempotency includes the full payload; a conflicting reuse is an error.
            const parts = validateParts(graph,body.parts)
            if (old.deleted || old.reason !== body.reason || old.parts !== JSON.stringify(parts)) { reply(res,409,{code:'id_conflict'}); return true }
            reply(res,200,{id,createdAt:old.created_at,duplicate:true}); return true
          }
          if (req.method !== 'POST' && (!old || old.deleted)) { reply(res,404,{code:'not_found'}); return true }
          db.exec('BEGIN IMMEDIATE')
          try {
            if (req.method === 'DELETE') {
              db.prepare('UPDATE segment_reports SET deleted=1,updated_at=? WHERE id=?').run(now(),id); audit('delete',id,owner,{previous:old})
            } else {
              if (body.networkVersion !== NETWORK_VERSION || !['dark','uneasy','both'].includes(body.reason)) throw new Error('invalid_report')
              const parts = validateParts(graph,body.parts)
              if (req.method === 'POST') db.prepare('INSERT INTO segment_reports(id,client,reason,parts,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id,owner,body.reason,JSON.stringify(parts),now(),now())
              else db.prepare('UPDATE segment_reports SET reason=?,parts=?,updated_at=? WHERE id=?').run(body.reason,JSON.stringify(parts),now(),id)
              audit(req.method === 'POST'?'create':'edit',id,owner,{reason:body.reason,parts,previous:old})
            }
            db.exec('COMMIT')
          } catch(error) { db.exec('ROLLBACK'); throw error }
          reply(res,200,{id,createdAt:old?.created_at || now(),ok:true}); return true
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
          const previous = db.prepare('SELECT content FROM segment_reviews WHERE unit_id=?').get(body.unitId)
          const version = previous ? JSON.parse(previous.content).version : 0
          if (body.expectedVersion !== version) { reply(res,409,{code:'review_conflict'}); return true }
          const review = { unitId:body.unitId,status:body.status,action:body.action,note:body.note,officer:actor,updatedAt:now(),version:version+1,
            lux:body.lux,measuredAt:body.lux === null?'':new Date(body.measuredAt).toISOString(),lightStatus:body.lightStatus,confirmedAt:body.lightStatus==='unknown'?'':new Date(body.confirmedAt).toISOString() }
          db.exec('BEGIN IMMEDIATE')
          try {
            db.prepare('INSERT INTO segment_reviews VALUES(?,?) ON CONFLICT(unit_id) DO UPDATE SET content=excluded.content').run(body.unitId,JSON.stringify(review))
            audit('review',body.unitId,actor,{review,previous:previous && JSON.parse(previous.content)}); db.exec('COMMIT')
          } catch(error) { db.exec('ROLLBACK'); throw error }
          reply(res,200,review); return true
        }
        reply(res,404,{code:'not_found'}); return true
      } catch(error) { if (/^invalid_/.test(error.message)) { reply(res,400,{code:error.message}); return true } throw error }
    }
  }
}
