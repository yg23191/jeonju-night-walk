import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const folder=resolve('test-results/ui')
mkdirSync(folder,{recursive:true})
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE_PATH?{executablePath:process.env.BROWSER_EXECUTABLE_PATH}:process.platform==='win32'?{channel:'msedge'}:{})})
try {
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const url=new URL(process.env.E2E_BASE_URL||'http://127.0.0.1:5173/');url.search='screen=map'
  await page.goto(url.href)
  await page.locator('.night-overlay').waitFor({timeout:30000})
  assert.equal(await page.locator('.design-dock, .gallery-options, .model-panel, .connection, .report-card').count(),0)
  for(const text of ['어디로 걸어갈까요?','오늘 밤, 조금 더 밝은 길로','두 지점을 고르면 거리와 밝기를 함께 비교해요.'])assert.ok(!(await page.locator('.night-shell').innerText()).includes(text))
  assert.equal(await page.locator('.route-lamp, .night-light-glow').count(),0)
  assert.equal(await page.getByRole('checkbox',{name:'경로 밖 조명도 표시',exact:true}).count(),0)
  const userSwitch=page.getByRole('switch',{name:'공공 사용자 모드',exact:true}),map=await page.locator('.night-basemap').elementHandle()
  await userSwitch.check()
  await page.locator('.route-lamp').first().waitFor({timeout:30000})
  assert.equal(await page.locator('.night-light-glow').count(),0)
  await userSwitch.uncheck()
  assert.equal(await page.locator('.route-lamp, .night-light-glow').count(),0)
  await page.locator('.night-search input').fill('전주시청')
  const place=page.locator('.place-results button').first()
  await place.waitFor();const name=await place.innerText();await place.click()
  assert.ok((await page.locator('.endpoint-choice').first().innerText()).includes(name))
  assert.equal(await page.locator('.route-lamp, .night-light-glow').count(),0)
  const official=page.getByRole('checkbox',{name:/공식 범죄주의구간/})
  if(await official.isEnabled())await official.uncheck()
  await page.getByRole('button',{name:'예시 경로',exact:true}).click()
  await page.locator('.endpoint-panel > .route-comparison .route-option').first().waitFor({timeout:120000})
  const slider=page.getByRole('slider',{name:'조도 임계값 lx'})
  await slider.fill('0.5')
  await page.locator('.route-option[aria-pressed=true]').filter({hasText:'밝기 우선'}).waitFor({timeout:60000})
  await slider.fill('5')
  await page.locator('.route-option[aria-pressed=true]').filter({hasText:'최단 경로'}).waitFor({timeout:60000})
  for(const width of [320,390,600,720,721,1024,1440]) {
    await page.setViewportSize({width,height:1000})
    for(const officer of [false,true]) {
      await userSwitch.setChecked(officer)
      await page.locator(officer?'.night-officer':'.night-civil').waitFor()
      assert.equal(await map.evaluate(el=>el===document.querySelector('.night-basemap')),true)
      assert.equal(await slider.inputValue(),'5')
      const issues=await page.evaluate(()=>{
        const result=[],box=s=>document.querySelector(s).getBoundingClientRect()
        const overlap=(a,b)=>Math.min(a.right,b.right)>Math.max(a.left,b.left)+1&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1
        if(document.documentElement.scrollWidth>innerWidth)result.push('horizontal overflow')
        const frame=box('.night-map'),sidebar=box('.night-map-sidebar'),surface=box('.night-map-surface'),lux=box('.threshold-panel')
        if(overlap(sidebar,surface))result.push('sidebar obscures map')
        for(const c of [sidebar,lux])if(c.left<frame.left||c.right>frame.right||c.top<frame.top||c.bottom>frame.bottom)result.push('control outside map')
        if(Math.abs(lux.right-surface.right)>25||Math.abs(lux.top-surface.top)>20)result.push('lux not upper right')
        if(overlap(lux,box('.night-zoom'))||overlap(lux,box('.night-report-trigger'))||overlap(box('.night-report-trigger'),box('.night-zoom')))result.push('overlapping map buttons')
        if(box('.night-map-toolbar').bottom>surface.top+1||surface.bottom>box('.night-map-footnote').top+1)result.push('map caption or note overlaps')
        for(const b of document.querySelectorAll('button.nw-chip-button'))if(b.scrollWidth>b.clientWidth+1||b.scrollHeight>b.clientHeight+1)result.push('clipped button '+b.textContent)
        return result
      })
      assert.deepEqual(issues,[],`${width}px ${officer?'public':'civil'}`)
      if(width===390||width===1440)await page.locator('.night-map').screenshot({path:resolve(folder,`${officer?'public':'civil'}-${width}.png`)})
    }
  }
  await page.getByRole('button',{name:'어두운 길 제보 열기',exact:true}).click()
  assert.equal(await page.locator('.report-card').count(),1)
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'walk-report-title')
  await page.getByRole('button',{name:'지도에서 구간 직접 선택',exact:true}).click()
  assert.ok((await page.locator('.report-card').innerText()).includes('시작점을 선택'))
  await page.getByRole('button',{name:'어두운 길 제보 닫기',exact:true}).press('Escape')
  assert.equal(await page.locator('.report-card').count(),0)
  assert.equal(await page.getByRole('button',{name:'어두운 길 제보 열기',exact:true}).evaluate(el=>el===document.activeElement),true)
  assert.equal(await page.locator('.endpoint-choice').filter({hasText:'전주시청'}).count(),1)
  await userSwitch.uncheck()
  await page.getByRole('button',{name:'경로 초기화',exact:true}).click()
  assert.equal(await page.locator('.route-lamp, .night-light-glow, .route-option').count(),0)
  await userSwitch.check()
  await page.locator('.route-lamp').first().waitFor()
  await userSwitch.uncheck()
  assert.equal(await page.locator('.route-lamp').count(),0)
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({result:'passed',checks:['public-only surrounding facilities and civil route-only facilities','role switching preserves map, endpoints and threshold','place search and inline route comparison','0.5/5 lx rerouting','14 responsive role/viewport combinations','siren panel, manual selection, Escape and keyboard focus','route reset and no page errors'],artifacts:folder},null,2))
} finally {await browser.close()}
