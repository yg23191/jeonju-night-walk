import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { createSegmentService } from '../server/segments.mjs'
import { createSqliteStore, createPostgresStore } from '../server/storage.mjs'
import { PGlite } from '@electric-sql/pglite'
import { fromOffset } from '../src/lib/gis.ts'
import { NETWORK_VERSION } from '../src/lib/roadGraph.ts'

for(const driver of ['sqlite','postgres'])test(driver+': shared HTTP service combines clients, handles edits/deletes and enforces authenticated review with audit and matching exports',async()=>{
  let store
  if(driver==='sqlite')store=createSqliteStore(new DatabaseSync(':memory:'))
  else {
    const engine=new PGlite();let available=Promise.resolve()
    const acquire=async()=>{let release!:()=>void;const before=available;available=new Promise<void>(resolve=>{release=resolve});await before;return release}
    const execute=(sql:string,values?:unknown[])=>sql.includes(';')?engine.exec(sql):engine.query(sql,values)
    store=await createPostgresStore({
      query:async(sql:string,values?:unknown[])=>{const release=await acquire();try{return await execute(sql,values)}finally{release()}},
      connect:async()=>{const release=await acquire();return{query:execute,release}},end:()=>engine.close()
    })
  }
  const origin=[127.1358,35.8078] as const
  const network={nodes:[origin,fromOffset(origin,100,0),fromOffset(origin,0,5),fromOffset(origin,100,5)],edges:[[0,1,0],[2,3,0]]}
  let clock='2026-12-05T03:00:00.000Z'
  const password='test-only-password-123456',service=createSegmentService({store,network,password,username:'tester',now:()=>clock})
  const server=createServer(async(req,res)=>{
    const reply=(res:any,code:number,body:unknown)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(body))}
    const readJson=async(req:any)=>{const chunks=[];for await(const part of req)chunks.push(part);return JSON.parse(Buffer.concat(chunks).toString())}
    try{if(!await service.handle(req,res,new URL(req.url!,'http://localhost'),readJson,reply))reply(res,404,{})}catch{reply(res,500,{})}
  })
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const port=(server.address() as {port:number}).port,url=`http://127.0.0.1:${port}/api/community/`
  const clientA='a'.repeat(64),clientB='b'.repeat(64)
  const request=async(path:string,method='GET',body?:unknown,client=clientA,token?:string)=>fetch(url+path,{method,headers:{'Content-Type':'application/json','X-Report-Client':client,...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})})
  const body=(id:string,start:number,end:number,edgeId='e0-1')=>({id,networkVersion:NETWORK_VERSION,reason:'dark',parts:[{edgeId,start,end}]})
  const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',c='33333333-3333-4333-8333-333333333333'
  try {
    const repeated=await Promise.all(Array.from({length:3},()=>request('segments','POST',body(a,0,30))))
    assert.ok(repeated.every(response=>response.status===200),'concurrent submissions of one ID remain idempotent')
    assert.equal((await request('segments','POST',body(a,0,40))).status,409)
    assert.equal((await request('segments','POST',body(b,20,50),clientB)).status,200)
    assert.equal((await request('segments','POST',body(c,0,30,'e2-3'),clientB)).status,200)
    let result=await(await request('rankings')).json()
    assert.equal(result.rows.find((r:any)=>r.edgeId==='e0-1'&&r.start===20).count,2)
    assert.ok(result.rows.filter((r:any)=>r.edgeId==='e2-3').every((r:any)=>r.count===1))
    assert.equal((await request('segments/'+a,'PATCH',body(a,40,60),clientB)).status,403)
    assert.equal((await request('segments/'+a,'PATCH',body(a,40,60))).status,200)
    result=await(await request('rankings')).json()
    assert.equal(result.rows.find((r:any)=>r.edgeId==='e0-1'&&r.start===20).count,1)
    assert.equal((await request('segments/'+a,'DELETE')).status,200)
    assert.equal((await request('segments/mine')).status,200)
    assert.deepEqual(await(await request('segments/mine')).json(),[])
    const target=result.rows.find((r:any)=>r.edgeId==='e0-1'&&r.start===20)
    const review={unitId:target.unitId,status:'현장 확인 예정',action:'재측정',note:'조도 재확인',lux:2,measuredAt:clock,lightStatus:'off',confirmedAt:clock,expectedVersion:0}
    assert.equal((await request('reviews','PUT',review)).status,401)
    assert.equal((await request('officer/login','POST',{username:'tester',password:'wrong'})).status,401)
    const session=await(await request('officer/login','POST',{username:'tester',password})).json()
    assert.ok(session.token)
    assert.equal((await request('reviews','PUT',review,clientA,session.token)).status,200)
    assert.equal((await request('reviews','PUT',review,clientA,session.token)).status,409)
    const parallel=await Promise.all([request('reviews','PUT',{...review,expectedVersion:1},clientA,session.token),request('reviews','PUT',{...review,expectedVersion:1},clientA,session.token)])
    assert.deepEqual(parallel.map(response=>response.status).sort(),[200,409],'one concurrent review wins; stale version is rejected')
    const ranked=await(await request('rankings')).json(),csv=await(await request('rankings.csv')).text(),geo=await(await request('rankings.geojson')).json()
    assert.equal(geo.features.length,ranked.rows.length)
    assert.ok(csv.includes(ranked.rows[0].id))
    assert.ok(csv.includes('현장 확인 예정'))
    assert.equal(geo.metadata.from,ranked.query.from)
    assert.deepEqual(geo.features.map((f:any)=>f.properties.count),ranked.rows.map((r:any)=>r.count))
    const audits=await(await request('officer/audit','GET',undefined,clientA,session.token)).json()
    assert.ok(audits.some((row:any)=>row.kind==='delete'));assert.ok(audits.some((row:any)=>row.kind==='edit'));assert.ok(audits.some((row:any)=>row.kind==='review'))
    clock='2026-12-15T03:00:00.000Z'
    assert.equal((await(await request('rankings?from=2026-12-09&to=2026-12-15')).json()).rows.length,0)
    assert.ok((await(await request('rankings?from=2026-11-15&to=2026-12-15')).json()).rows.length>0)
    assert.equal((await request('reviews','PUT',review,clientA,session.token)).status,401,'expired session cannot mutate')
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));await store.close()}
})
