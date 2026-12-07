// Read-only verification for a deployed API; does not submit or delete resident reports.
import assert from 'node:assert/strict'

const value=process.argv[2]||process.env.COMMUNITY_CHECK_URL
if(!value)throw new Error('Usage: npm run check:community -- https://YOUR-SERVICE.onrender.com')
const base=new URL(value)
assert.ok(!base.username&&!base.password&&!base.search&&!base.hash&&base.pathname==='/', 'Use the API origin only, without credentials, path, query or fragment')
assert.ok(base.protocol==='https:'||(base.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(base.hostname)), 'Use HTTPS for public APIs')
const origin=process.env.COMMUNITY_CHECK_ORIGIN||'https://yg23191.github.io'
async function request(path,options={}) {
  const response=await fetch(new URL('/api/community/'+path,base),{signal:AbortSignal.timeout(30000),...options})
  assert.equal(response.status,200,`${path}: HTTP ${response.status}`)
  return response
}
const health=await request('health')
assert.equal((await health.json()).status,'ok')
const response=await request('settings',{headers:{Origin:origin}})
assert.equal(response.headers.get('access-control-allow-origin'),origin,'GitHub Pages CORS origin must be allowed')
const settings=await response.json()
assert.equal(settings.segmentReports,true)
assert.equal(settings.networkVersion,'wansan-walking-v1')
const preflight=await fetch(new URL('/api/community/segments',base),{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type,x-report-client'},signal:AbortSignal.timeout(30000)})
assert.equal(preflight.status,204)
assert.equal(preflight.headers.get('access-control-allow-origin'),origin)
assert.ok(preflight.headers.get('access-control-allow-headers')?.toLowerCase().includes('x-report-client'))
const ranking=await(await request('rankings')).json()
const query=new URLSearchParams({from:ranking.query.from,to:ranking.query.to,binMeters:String(ranking.query.binMeters)})
const geo=await(await request('rankings.geojson?'+query)).json()
assert.deepEqual(geo.features.map(feature=>[feature.properties.id,feature.properties.count]),ranking.rows.map(row=>[row.id,row.count]),'ranking and GeoJSON must match')
console.log(JSON.stringify({result:'passed',origin:base.origin,checks:['health and database connection','GitHub Pages CORS and report preflight','segment API and network version','ranking and GeoJSON consistency'],safemap:settings.safemap,officerLogin:settings.officerLogin,mutations:0},null,2))
