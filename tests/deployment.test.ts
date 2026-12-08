import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { openCommunityStore } from '../server/storage.mjs'
import { fromOffset } from '../src/lib/gis.ts'
import pg from 'pg'

test('only the Render private endpoint uses its self-signed TLS certificate; public endpoints retain certificate verification',async t=>{
  let options:any
  t.mock.method(pg,'Pool',function(input:any){
    options=input
    return {on(){},query:async()=>{throw new Error('configuration inspection only')},end:async()=>{}}
  })
  for(const [host,render,verify] of [
    ['dpg-example-a',true,false],
    ['dpg-example-a',false,true],
    ['dpg-example-a.singapore-postgres.render.com',true,true],
    ['example.neon.tech',true,true]
  ] as const){
    await assert.rejects(openCommunityStore({databaseUrl:`postgresql://user:password@${host}/db?sslmode=no-verify`,render}),/Community database unavailable/)
    assert.equal(options.ssl.rejectUnauthorized,verify,`${host}, Render=${render}`)
    assert.equal(new URL(options.connectionString).searchParams.has('sslmode'),false)
  }
})

test('Render refuses ephemeral SQLite when no external database is configured',async()=>{
  await assert.rejects(openCommunityStore({filename:'not-created.sqlite',render:true}),/DATABASE_URL/)
})

test('actual API process supports health, Pages CORS, two clients and persistent data across restart',async()=>{
  const root=resolve(tmpdir()),folder=mkdtempSync(join(root,'wansan-deploy-'))
  const data=join(folder,'public','data'),server=resolve('server/community.mjs'),checker=resolve('scripts/community-check.mjs')
  const origin:[number,number]=[127.1358,35.8078]
  mkdirSync(data,{recursive:true})
  writeFileSync(join(data,'wansan-walking.json'),JSON.stringify({nodes:[origin,fromOffset(origin,100,0)],edges:[[0,1,0]]}),'utf8')
  writeFileSync(join(data,'wansan-places.json'),'[]','utf8')
  async function start(allowedOrigin='https://yg23191.github.io'){
    const child=spawn(process.execPath,[server],{cwd:folder,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,PORT:'0',HOST:'0.0.0.0',DATABASE_URL:'',RENDER:'',SAFEMAP_SERVICE_KEY:'',COMMUNITY_DB_FILE:join(folder,'reports.sqlite'),COMMUNITY_ALLOWED_ORIGIN:allowedOrigin,OFFICER_PASSWORD:'test-password-for-deployment',OFFICER_PASSWORD_SCRYPT:''}})
    const address=await new Promise<string>((accept,reject)=>{
      const timer=setTimeout(()=>{child.kill();reject(new Error('API did not start'))},15000)
      child.once('error',error=>{clearTimeout(timer);reject(error)})
      child.once('exit',()=>{clearTimeout(timer);reject(new Error('API exited before startup'))})
      child.stdout.on('data',chunk=>{const match=String(chunk).match(/listening on port (\d+)/);if(match){clearTimeout(timer);accept('http://127.0.0.1:'+match[1])}})
      child.stderr.resume()
    })
    return{address,stop:async()=>{if(child.exitCode!==null||child.signalCode!==null)return;const stopped=once(child,'exit');child.kill();await stopped}}
  }
  let active:Awaited<ReturnType<typeof start>>|undefined
  try{
    active=await start()
    const request=(path:string,options:RequestInit={})=>fetch(active!.address+'/api/community/'+path,options)
    assert.deepEqual(await(await request('health')).json(),{status:'ok'})
    const cors=await request('settings',{headers:{Origin:'https://yg23191.github.io'}})
    assert.equal(cors.headers.get('access-control-allow-origin'),'https://yg23191.github.io')
    assert.equal((await request('health',{headers:{Origin:'https://unapproved.example'}})).status,403)
    for(const [id,client,start,end] of [['11111111-1111-4111-8111-111111111111','a',0,30],['22222222-2222-4222-8222-222222222222','b',20,50]] as const){
      const response=await request('segments',{method:'POST',headers:{'Content-Type':'application/json','X-Report-Client':client.repeat(64)},body:JSON.stringify({id,networkVersion:'wansan-walking-v1',reason:'dark',parts:[{edgeId:'e0-1',start,end}]})})
      assert.equal(response.status,200)
    }
    const before=await(await request('rankings')).json()
    assert.equal(before.rows.find((row:any)=>row.start===20).count,2)
    await active.stop();active=await start()
    const after=await(await request('rankings')).json()
    assert.deepEqual(after.rows,before.rows,'two-browser aggregation survives process restart')
    const result=JSON.parse(execFileSync(process.execPath,[checker,active.address],{encoding:'utf8',env:{...process.env,COMMUNITY_CHECK_ORIGIN:'https://yg23191.github.io'}}))
    assert.equal(result.result,'passed');assert.equal(result.mutations,0)
    await active.stop();active=await start('')
    assert.equal((await request('health',{headers:{Origin:'https://yg23191.github.io'}})).status,403,'no repository-specific origin is implicitly allowed')
    const sameOrigin=await request('health',{headers:{Origin:active.address}})
    assert.equal(sameOrigin.status,200,'same-origin hosting works without an external allowlist')
    assert.equal(sameOrigin.headers.get('access-control-allow-origin'),active.address)
    await active.stop();active=await start(' https://first.example, https://second.example ')
    for(const origin of ['https://first.example','https://second.example']) {
      const response=await request('health',{headers:{Origin:origin}})
      assert.equal(response.status,200);assert.equal(response.headers.get('access-control-allow-origin'),origin)
    }
  }finally{
    await active?.stop()
    if(dirname(folder)!==root||!basename(folder).startsWith('wansan-deploy-'))throw new Error('Unexpected temporary cleanup target')
    rmSync(folder,{recursive:true,force:true})
  }
})
