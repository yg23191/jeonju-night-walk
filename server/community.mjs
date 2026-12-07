import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync, readFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { reportCell, reportCellKey } from '../src/lib/reportLocations.ts'
import { configuredLampSources, officialLampPositions } from './jeonju-lamps.mjs'
import { safemapTile } from './safemap.mjs'
import { createSegmentService } from './segments.mjs'
import { openCommunityStore } from './storage.mjs'

for (const file of ['.env.local', '.env']) {
  if (existsSync(file)) process.loadEnvFile(file)
}

const allowedOrigins = new Set((process.env.COMMUNITY_ALLOWED_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean))
const port = Number(process.env.PORT || 8787)
const dist = resolve('dist')
const filename = resolve(process.env.COMMUNITY_DB_FILE || '.community/reports.sqlite')
const store = await openCommunityStore({databaseUrl:process.env.DATABASE_URL,filename,render:process.env.RENDER==='true'})
const segments = createSegmentService({ store,
  network: JSON.parse(readFileSync('public/data/wansan-walking.json', 'utf8')),
  places: JSON.parse(readFileSync('public/data/wansan-places.json', 'utf8')) })
const safeMapKey = process.env.SAFEMAP_SERVICE_KEY?.trim()
const reportLimits = new Map()
const maxBody = 32768

function reply(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readJson(req) {
  const parts = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > maxBody) return undefined
    parts.push(part)
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { return undefined }
}

function withinSubmitLimit(req) {
  const now = Date.now()
  for (const [address, entry] of reportLimits) {
    if (entry.until <= now) reportLimits.delete(address)
  }
  const address = req.socket.remoteAddress
  const previous = reportLimits.get(address)
  if (previous && previous.count >= 15) return false
  if (!previous) reportLimits.set(address, { count: 1, until: now + 60_000 })
  else previous.count++
  return true
}

async function sendSafemap(url, res) {
  const result = await safemapTile(url.searchParams, safeMapKey)
  if (!result.data) return reply(res, result.status, { code: result.code })
  res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=180' })
  res.end(result.data)
}

const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8'
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname.startsWith('/api/')) {
    const origin = req.headers.origin
    const sameHost = origin === 'http://' + req.headers.host || origin === 'https://' + req.headers.host
    if (origin && !allowedOrigins.has(origin) && !sameHost) return reply(res, 403, { code: 'origin_denied' })
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Report-Client' })
      return res.end()
    }
    if (req.method === 'GET' && url.pathname === '/api/community/health') {
      await store.health()
      return reply(res, 200, { status: 'ok' })
    }
    if (req.method === 'GET' && url.pathname === '/api/community/settings') {
      return reply(res, 200, { safemap: Boolean(safeMapKey), lamps: configuredLampSources(), ...segments.settings })
    }
    if (req.method === 'GET' && url.pathname === '/api/community/jeonju-lamps') {
      return reply(res, 200, await officialLampPositions())
    }
    if (req.method === 'GET' && url.pathname === '/api/community/reports') {
      return reply(res, 200, await store.points())
    }
    if (req.method === 'POST' && url.pathname === '/api/community/reports') {
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return reply(res, 415, { code: 'json_required' })
      if (!withinSubmitLimit(req)) return reply(res, 429, { code: 'too_many_reports' })
      const body = await readJson(req)
      const point = reportCell(body?.point)
      const id = body?.id
      if (!point || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
        return reply(res, 400, { code: 'invalid_report' })
      }
      const cell = reportCellKey(point)
      await store.addPoint(id, cell, point)
      if ((await store.point(id))?.cell !== cell) return reply(res, 409, { code: 'invalid_report' })
      return reply(res, 200, { point, count: await store.pointCount(cell) })
    }
    if (req.method === 'GET' && url.pathname === '/api/community/crime-map') return sendSafemap(url, res)
    if (!['GET','HEAD'].includes(req.method) && !/^application\/json\b/.test(req.headers['content-type'] || '') && req.method !== 'DELETE') return reply(res,415,{code:'json_required'})
    if (!['GET','HEAD'].includes(req.method) && !withinSubmitLimit(req)) return reply(res,429,{code:'too_many_reports'})
    if (await segments.handle(req,res,url,readJson,reply)) return
    return reply(res, 404, { code: 'not_found' })
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, { code: 'method_not_allowed' })
  const name = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)
  const file = resolve(dist, '.' + name)
  if (!file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
    return reply(res, 404, { code: 'not_found' })
  }
  res.writeHead(200, { 'Content-Type': contentTypes[extname(file)] || 'application/octet-stream' })
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).pipe(res)
}

const server = createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) reply(res, 500, { code: 'server_error' })
    else res.destroy()
  })
})
server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Community API listening on port ${server.address().port}`))
let closing = false
function shutdown() {
  if (closing) return
  closing = true
  server.close(() => {store.close().catch(()=>{process.exitCode=1})})
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
