import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const folder=resolve('test-results/layout')
mkdirSync(folder,{recursive:true})
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE_PATH?{executablePath:process.env.BROWSER_EXECUTABLE_PATH}:process.platform==='win32'?{channel:'msedge'}:{})})
try {
  const page=await browser.newPage(),errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto(process.env.E2E_BASE_URL||'http://127.0.0.1:5173')
  await page.getByRole('button',{name:'귀갓길 찾기',exact:true}).click()
  await page.locator('.night-overlay').waitFor({timeout:30000})
  // Keep the layout check independent of live WMS routing; crime-routing has its own check.
  const official=page.getByRole('checkbox',{name:/공식 범죄주의구간/})
  if(await official.isEnabled())await official.uncheck()
  const userSwitch=page.getByRole('switch',{name:'공공 사용자 모드',exact:true})
  for(const width of [320,375,390,768,1024,1440]) {
    await page.setViewportSize({width,height:900})
    for(const officer of [false,true]) {
      await userSwitch.setChecked(officer)
      const panelToggle=page.locator('.night-sidebar-toggle')
      if(await panelToggle.isVisible()&&await panelToggle.getAttribute('aria-expanded')!=='true')await panelToggle.click()
      await page.getByRole('button',{name:'예시 경로',exact:true}).click()
      await page.locator('.route-option').first().waitFor({timeout:120000})
      if(await panelToggle.isVisible())await panelToggle.click()
      await page.evaluate(()=>scrollTo(0,0))
      const issues=await page.evaluate(()=>{
        const failures=[]
        const box=selector=>document.querySelector(selector).getBoundingClientRect()
        const overlaps=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1
        const toolbar=box('.night-map-toolbar'),surface=box('.night-map-surface'),note=box('.night-map-footnote'),frame=box('.night-map'),layers=box('.night-map-layerbar'),canvas=box('.night-map-canvas')
        if(frame.left!==0||Math.abs(frame.width-innerWidth)>1||Math.abs(frame.bottom-innerHeight)>1)failures.push('map does not fill workspace viewport')
        if(layers.top<canvas.bottom-1||Math.abs(layers.bottom-surface.bottom)>1)failures.push('layer bar overlaps map canvas')
        if(document.documentElement.scrollWidth>innerWidth)failures.push('horizontal page overflow')
        if(overlaps(box('.night-map-caption'),box('.night-full-area')))failures.push('map caption overlaps area button')
        if(toolbar.bottom>surface.top+1||surface.bottom>note.top+1)failures.push('map toolbar or note covers the map')
        if(overlaps(box('.walk-header > b'),box('.nw-role-control')))failures.push('brand overlaps user switch')
        for(const button of document.querySelectorAll('button.nw-chip-button')) {
          if(!button.getClientRects().length)continue
          if(button.scrollWidth>button.clientWidth+1||button.scrollHeight>button.clientHeight+1)failures.push('clipped button: '+button.textContent.trim())
        }
        return failures
      })
      assert.deepEqual(issues,[],`${width}px ${officer?'public':'civil'}`)
      const chosen=page.locator('.route-option[aria-pressed=true]')
      assert.equal(await chosen.evaluate(el=>{
        const probe=document.createElement('span');probe.style.backgroundColor=el.closest('[data-design]')?'var(--color-paper-2)':'var(--night-accent-soft)';el.append(probe)
        const expected=getComputedStyle(probe).backgroundColor,actual=getComputedStyle(el).backgroundColor;probe.remove();return actual===expected
      }),true,'selected route uses the current palette')
      const fullArea=page.getByRole('button',{name:'완산구 전체 보기',exact:true})
      assert.equal(await fullArea.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}),true,'area button is not covered')
      await fullArea.click()
      await page.getByRole('button',{name:'지도 확대',exact:true}).click()
      await page.getByRole('button',{name:'지도 축소',exact:true}).click()
      await page.screenshot({path:resolve(folder,`${officer?'public':'civil'}-${width}.png`),fullPage:true})
    }
  }
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({result:'passed',checks:['320–1440px in both roles','map tools, captions and notes do not overlap','no clipped button content','no horizontal overflow','selected palette matches existing accent','map tools remain clickable','no page errors'],artifacts:folder},null,2))
} finally {await browser.close()}
