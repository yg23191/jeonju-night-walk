import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { randomBytes, randomUUID } from 'node:crypto'
import { RoadGraph, edgePoint, projectEdge, forwardAlley, NETWORK_VERSION } from '../src/lib/roadGraph.ts'
import { offset, distance } from '../src/lib/gis.ts'
import { inWansan } from '../src/lib/wansan.ts'
import { dayInKorea } from '../src/lib/segmentReports.ts'

const base=process.env.E2E_BASE_URL||'http://127.0.0.1:5173',folder=resolve('test-results/night-browser')
mkdirSync(folder,{recursive:true})
const network=JSON.parse(readFileSync('public/data/wansan-walking.json','utf8')),graph=new RoadGraph(network)
const candidates=graph.edges.filter(e=>e.meters>60&&inWansan(e.line[0])&&inWansan(e.line[1])).sort((a,b)=>distance(a.line[0],[127.1358,35.8078])-distance(b.line[0],[127.1358,35.8078]))
let fixture,parallel
for(const edge of candidates){
 const middle=edgePoint(edge,25),[x,y]=offset(...edge.line),heading=(Math.atan2(x,y)*180/Math.PI+360)%360
 if(!forwardAlley(graph,middle,heading))continue
 const other=graph.edges.find(e=>e.id!==edge.id&&![edge.a,edge.b].includes(e.a)&&![edge.a,edge.b].includes(e.b)&&e.meters>35&&projectEdge(middle,e).gap<15&&(()=>{const[a,b]=offset(...e.line);return Math.abs((a*x+b*y)/(Math.hypot(a,b)*Math.hypot(x,y)))>.94})())
 if(other){fixture=edge;parallel=other;break}
}
assert.ok(fixture&&parallel,'actual network fixtures')
const lampPoints=JSON.parse(readFileSync('public/data/wansan-jeonju-security-lights.json','utf8')).points
const surveyLights=JSON.parse(readFileSync('src/data/yongmeori-survey.json','utf8')).lights
let lampFixture
for(const [index,point] of lampPoints.entries()){
 const snap=graph.nearest(point,4)
 if(snap&&snap.at>12&&snap.at<snap.edge.meters-12&&!surveyLights.some(l=>distance(l.point,point)<4)&&lampPoints.filter(p=>distance(p,point)<2).length===1){lampFixture={snap,id:`security-${index}`};break}
}
assert.ok(lampFixture,'actual on-route facility fixture')
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r))
const password=randomBytes(24).toString('hex'),child=spawn(process.execPath,['server/community.mjs'],{stdio:['ignore','pipe','pipe'],env:{...process.env,PORT:String(port),COMMUNITY_DB_FILE:resolve(folder,`reports-${randomUUID()}.sqlite`),COMMUNITY_ALLOWED_ORIGIN:new URL(base).origin,OFFICER_USERNAME:'browser-test',OFFICER_PASSWORD:password,OFFICER_PASSWORD_SCRYPT:''}})
const apiOrigin=`http://127.0.0.1:${port}`
let browser
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('test API startup timeout')),15000);child.stdout.on('data',value=>{if(value.toString().includes('Community API listening')){clearTimeout(timer);resolve()}});child.once('exit',()=>{clearTimeout(timer);reject(new Error('test API exited'))})})
 browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE_PATH?{executablePath:process.env.BROWSER_EXECUTABLE_PATH}:process.platform==='win32'?{channel:'msedge'}:{})})
 const contexts=await Promise.all([browser.newContext({viewport:{width:1440,height:1050},permissions:['geolocation'],geolocation:{longitude:edgePoint(fixture,25)[0],latitude:edgePoint(fixture,25)[1],accuracy:2}}),browser.newContext({viewport:{width:1440,height:1050}})])
 const errors=[]
 for(const context of contexts){
  await context.route('**/api/community/**',async route=>{
   // Forward to a real isolated SQLite server, never mock the API or Kakao SDK.
   const url=new URL(route.request().url()),response=await route.fetch({url:apiOrigin+url.pathname+url.search})
   await route.fulfill({response})
  })
 }
 const [a,b]=await Promise.all(contexts.map(c=>c.newPage()))
 for(const page of[a,b])page.on('pageerror',error=>errors.push(error.message))
 await a.goto(base,{waitUntil:'networkidle'});await a.getByRole('button',{name:/귀갓길 찾기/}).click()
 await a.locator('.night-overlay').waitFor({timeout:25000})
 const crimeLayer=a.getByRole('checkbox',{name:/공식 범죄주의구간/})
 if(await crimeLayer.isEnabled())await crimeLayer.uncheck()
 assert.equal(await a.getByRole('checkbox',{name:'경로 밖 조명도 표시',exact:true}).count(),0,'civil viewers cannot enable surrounding facilities')
 assert.equal(await a.locator('.route-lamp, .night-light-glow').count(),0,'civil viewers see lighting only after choosing a route')
 const roleSwitch=a.getByRole('switch',{name:'공공 사용자 모드',exact:true})
 await roleSwitch.check()
 await a.locator('.route-lamp').first().waitFor({timeout:30000})
 assert.equal(await a.locator('.night-light-glow').count(),0,'public facility coordinates do not imply route illumination')
 const lampsLayer=a.getByRole('checkbox',{name:'가로등·보안등 위치',exact:true})
 await lampsLayer.uncheck()
 assert.equal(await a.locator('.route-lamp').count(),0)
 await lampsLayer.check()
 await a.locator('.route-lamp').first().waitFor()
 await roleSwitch.uncheck()
 assert.equal(await a.locator('.route-lamp, .night-light-glow').count(),0)
 assert.equal(await lampsLayer.isEnabled(),true)
 assert.equal(await a.locator('.report-card').count(),0)
 await a.getByRole('button',{name:'어두운 길 제보 열기',exact:true}).click()
 await a.getByRole('button',{name:'앞쪽 길이 어두워요',exact:true}).click()
 assert.match(await a.locator('.report-card').innerText(),/시작점을 선택/)
 await a.getByRole('button',{name:'내 위치·방향 사용',exact:true}).click()
 await a.locator('.night-overlay g').filter({has:a.locator('title').filter({hasText:/현재 위치/})}).waitFor({timeout:20000})
 // Real geolocation API permission flow, with a controlled sensor location.
 await a.waitForFunction(()=>Array.from(document.querySelectorAll('.night-overlay g')).some(g=>g.querySelector('title')?.textContent.startsWith('현재 위치')))
 const loc=await a.evaluate(()=>{
  const g=[...document.querySelectorAll('.night-overlay g')].find(g=>g.querySelector('title')?.textContent.startsWith('현재 위치'))
  return g.getAttribute('transform').match(/translate\(([-\d.]+) ([-\d.]+)\)/).slice(1).map(Number)
 })
 const [dx,dy]=offset(...fixture.line),magnitude=Math.hypot(dx,dy),map=a.locator('.night-basemap')
 await map.click({position:{x:loc[0],y:loc[1]}})
 await map.click({position:{x:loc[0]+dx/magnitude*35,y:loc[1]-dy/magnitude*35}})
 await a.locator('.draft-editor').waitFor()
 await a.getByRole('button',{name:'구간 제보 등록',exact:true}).click()
 await a.getByText('공유 지도에 등록했습니다.',{exact:false}).waitFor()
 await a.locator('.report-card details summary').click();await a.locator('.own-report').getByRole('button',{name:'삭제',exact:true}).click()
 await a.getByText('제보를 삭제하고 집계를 갱신했습니다.',{exact:true}).waitFor()
 const heading=(Math.atan2(dx,dy)*180/Math.PI+360)%360
 await a.evaluate(heading=>window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute',{absolute:true,alpha:360-heading})),heading)
 await a.locator('.device-heading').waitFor()
 await a.getByRole('button',{name:'앞쪽 길이 어두워요',exact:true}).click()
 await a.locator('.draft-editor').waitFor()
 await a.getByRole('button',{name:'취소',exact:true}).click()
 await a.getByRole('button',{name:'어두운 길 제보 닫기',exact:true}).click()
 const browserApi=async(page,path,method='GET',body)=>page.evaluate(async({path,method,body})=>{
  const credential=localStorage.getItem('wansan-report-client-v2')
  const response=await fetch('/api/community/'+path,{method,headers:{'Content-Type':'application/json','X-Report-Client':credential},...(body?{body:JSON.stringify(body)}:{})})
  return{status:response.status,body:await response.json()}
 },{path,method,body})
 await b.goto(base,{waitUntil:'networkidle'});await b.getByRole('button',{name:/우선 검토 지도/}).click()
 await b.waitForFunction(el=>!el.disabled,await b.getByRole('button',{name:'CSV 내보내기',exact:true}).elementHandle())
 const report=(id,start,end,edge=fixture)=>({id,networkVersion:NETWORK_VERSION,reason:'dark',parts:[{edgeId:edge.id,start,end}]})
 const idA=randomUUID(),idB=randomUUID(),idSame=randomUUID(),idParallel=randomUUID()
 assert.equal((await browserApi(a,'segments','POST',report(idA,0,30))).status,200)
 assert.equal((await browserApi(a,'segments','POST',report(idA,0,30))).status,200)
 assert.equal((await browserApi(a,'segments','POST',report(idSame,0,30))).status,200)
 assert.equal((await browserApi(b,'segments','POST',report(idB,20,50))).status,200)
 assert.equal((await browserApi(b,'segments','POST',report(idParallel,0,30,parallel))).status,200)
 await b.getByRole('button',{name:'새로고침',exact:true}).click()
 await b.waitForFunction(()=>document.querySelector('.ranking-scroll tbody tr td:nth-child(3)')?.textContent==='2회')
 const ranking=(await browserApi(b,'rankings')).body
 const overlap=ranking.rows.find(r=>r.edgeId===fixture.id&&r.start<=25&&r.end>25)
 assert.equal(overlap.count,2);assert.equal(overlap.days,1)
 assert.ok(ranking.rows.filter(r=>r.edgeId===parallel.id).every(r=>r.count===1))
 const periods=[]
 for(const value of['7','90','30']){const response=b.waitForResponse(r=>r.url().includes('/rankings?')&&r.status()===200);await b.getByRole('combobox',{name:'조회 기간',exact:true}).selectOption(value);await response;periods.push(value)}
 await b.getByLabel('담당자 계정',{exact:true}).fill('browser-test');await b.getByLabel('비밀번호',{exact:true}).fill(password);await b.getByRole('button',{name:'담당자 로그인',exact:true}).click()
 await b.getByText('담당자로 로그인했습니다.',{exact:false}).waitFor()
 await b.locator('.ranking-scroll tbody tr').first().getByRole('button').click()
 await b.screenshot({path:resolve(folder,'officer-before-review.png'),fullPage:true})
 await b.getByLabel('검토 상태',{exact:true}).selectOption('현장 확인 예정');await b.getByLabel('조치 구분',{exact:true}).selectOption('재측정');await b.getByLabel('조치 내용',{exact:true}).fill('브라우저 합산·내보내기 검증')
 await b.getByRole('button',{name:'검토·조치 저장',exact:true}).click();await b.getByText('담당자 검토 기록을 저장했습니다.',{exact:true}).waitFor()
 const csvDownload=b.waitForEvent('download');await b.getByRole('button',{name:'CSV 내보내기',exact:true}).click();const csv=await csvDownload;await csv.saveAs(resolve(folder,'ranking.csv'))
 const geoDownload=b.waitForEvent('download');await b.getByRole('button',{name:'GeoJSON 내보내기',exact:true}).click();const geo=await geoDownload;await geo.saveAs(resolve(folder,'ranking.geojson'))
 const exported=JSON.parse(readFileSync(resolve(folder,'ranking.geojson'),'utf8')),csvText=readFileSync(resolve(folder,'ranking.csv'),'utf8')
 const current=(await browserApi(b,'rankings')).body
 assert.equal(exported.features.length,current.rows.length);assert.equal(await b.locator('.ranking-scroll tbody tr').count(),current.rows.length)
 for(const row of current.rows){assert.ok(csvText.includes(row.id));const feature=exported.features.find(f=>f.id===row.id);assert.equal(feature.properties.count,row.count);assert.equal(feature.properties.rank,row.rank)}
 assert.equal(exported.metadata.to,dayInKorea(new Date()))
 await b.screenshot({path:resolve(folder,'officer-desktop.png'),fullPage:true})
 await a.getByRole('button',{name:'예시 경로',exact:true}).click();await a.locator('.route-option').first().waitFor({timeout:120000})
 await a.getByRole('checkbox',{name:'가로등·보안등 위치',exact:true}).check()
 const routeLampCount=await a.locator('.route-lamp').count()
 if(await a.locator('.route-lamp[fill="#ffe09c"]').count())await a.locator('.night-light-glow').waitFor({timeout:60000})
 else assert.equal(await a.locator('.night-light-glow').count(),0)
 const before=await a.locator('.low-lux-point').count()
 await a.getByRole('slider',{name:'조도 임계값 lx'}).fill('0.5')
 await a.locator('.route-option[aria-pressed="true"]').filter({hasText:'밝기 우선'}).waitFor({timeout:60000})
 assert.equal(await a.locator('.active-night-route').count(),1)
 assert.equal(await a.locator('.alternate-route').count(),1)
 await a.locator('.route-option').first().click()
 assert.equal(await a.locator('.route-option').first().getAttribute('aria-pressed'),'true','manual shortest-route selection remains available')
 await a.getByRole('button',{name:'밝기 우선로 전환',exact:true}).press('Enter')
 assert.equal(await a.locator('.route-option').nth(1).getAttribute('aria-pressed'),'true','map can switch back to the brighter route')
 if(await a.locator('.route-lamp[fill="#ffe09c"]').count())await a.locator('.night-light-glow').waitFor({timeout:60000})
 else assert.equal(await a.locator('.night-light-glow').count(),0)
 await a.screenshot({path:resolve(folder,'civil-desktop.png'),fullPage:true})
 await a.getByRole('slider',{name:'조도 임계값 lx'}).fill('5')
 await a.getByText('유효한 밝기 우선 대체 경로가 없습니다.',{exact:false}).waitFor({timeout:60000})
 await a.locator('.route-option[aria-pressed="true"]').filter({hasText:'최단 경로'}).waitFor()
 assert.equal(await a.locator('.active-night-route').count(),1,'shortest route is shown when the new threshold has no useful alternative')
 assert.equal(await a.locator('.alternate-route').count(),0)
 await a.getByRole('slider',{name:'조도 임계값 lx'}).fill('0.5')
 await a.locator('.route-option[aria-pressed="true"]').filter({hasText:'밝기 우선'}).waitFor({timeout:60000})
 // Select a short real road containing a known facility, using the existing GPS
 // permission and real map click flow. The earlier city-hall route has no lamps
 // within the strict route-membership tolerance, so both cases are checked.
 await a.getByRole('button',{name:'경로 초기화',exact:true}).click()
 for(const [i,at] of [lampFixture.snap.at-10,lampFixture.snap.at+10].entries()){
  const point=edgePoint(lampFixture.snap.edge,at)
  await contexts[0].setGeolocation({longitude:point[0],latitude:point[1],accuracy:2})
  await a.waitForTimeout(300)
  await a.waitForFunction(()=>{const g=[...document.querySelectorAll('.night-overlay g')].find(g=>g.querySelector('title')?.textContent.startsWith('현재 위치'));if(!g)return false;const p=g.getAttribute('transform').match(/translate\(([-\d.]+) ([-\d.]+)\)/).slice(1).map(Number),map=document.querySelector('.night-basemap');return Math.abs(p[0]-map.clientWidth/2)<8&&Math.abs(p[1]-map.clientHeight/2)<8})
  await a.locator('.endpoint-choice').nth(i).click()
  const position=await a.evaluate(()=>{const g=[...document.querySelectorAll('.night-overlay g')].find(g=>g.querySelector('title')?.textContent.startsWith('현재 위치'));return g.getAttribute('transform').match(/translate\(([-\d.]+) ([-\d.]+)\)/).slice(1).map(Number)})
  await a.locator('.night-basemap').click({position:{x:position[0],y:position[1]}})
  if(i===0)assert.equal(await a.locator('.route-lamp, .night-light-glow').count(),0)
 }
 await a.locator(`.route-lamp[data-lamp-id="${lampFixture.id}"]`).waitFor({timeout:60000})
 await a.locator('.night-light-glow').waitFor({timeout:60000})
 const positiveRouteLampCount=await a.locator('.route-lamp').count()
 for(const page of[a,b]){
  await page.setViewportSize({width:390,height:844})
  if(page===a){await a.locator('.night-light-glow').waitFor({timeout:60000});const lampBox=await a.locator(`.route-lamp[data-lamp-id="${lampFixture.id}"]`).boundingBox(),mapBox=await a.locator('.night-basemap').boundingBox();assert.ok(lampBox.x>=mapBox.x&&lampBox.x+lampBox.width<=mapBox.x+mapBox.width&&lampBox.y>=mapBox.y&&lampBox.y+lampBox.height<=mapBox.y+mapBox.height,'selected facility stays inside the resized map')}
  await page.screenshot({path:resolve(folder,page===a?'civil-mobile.png':'officer-mobile.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 }
 await a.getByRole('button',{name:'경로 초기화',exact:true}).click()
 assert.equal(await a.locator('.route-lamp, .night-light-glow').count(),0)
 assert.equal(await lampsLayer.isEnabled(),true)
 await a.locator('.night-basemap').click({position:{x:80,y:100}})
 assert.equal(await a.locator('.route-lamp, .night-light-glow').count(),0,'one endpoint must not reveal lighting')
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({result:'passed',checks:['only public viewers see surrounding facilities before route selection','civil viewers see only route facilities','glow requires a selected route','known on-route facility and glow appear after selection','siren opens shared report panel','manual fallback and segment submit/delete','simulated GPS and absolute heading selection','two independent browsers share overlap counts','parallel road separation','request-id and browser-day deduplication','7/30/90 day queries','authenticated officer review','ranking/CSV/GeoJSON equality','actual-network brighter route changes with 0.5/5 lx','desktop/mobile overflow'],routeLampCount,positiveRouteLampCount,overlapCount:overlap.count,rankedIntervals:current.rows.length,periods,redPointsAt5Lux:before,artifacts:folder},null,2))
}finally{if(browser)await browser.close();child.kill()}
